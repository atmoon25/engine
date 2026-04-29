# Raster Constraint System

> For the canonical paint operation model, see
> [Paint Application Pipeline](./paint-application-pipeline.md).
> Constraints are the **"where is this operation allowed"** stage of
> that model — not coverage (which is the operation's touch) and not
> PaintSource (which is the visible content).

The drawing engine ships a renderer-native raster constraint system that any
write-side operation can opt into: brush strokes, bucket fill, and (future
work) selections, alpha lock, stencil/clipping, and coloring-page region
maps. Hosts plug constraints in by passing a `RasterConstraint` value to the
operation; the engine handles validation, copy/ownership, and the actual
clipping at composite or traversal time.

## Why this is engine-native, not a host callback

A previous host (Drawtopia) shipped "draw within the lines" as a per-stroke
canvas-callback hook: every commit point asked the host for a mask buffer
and the host wired up its own clipping. That works for one app. For a
reusable engine it falls short:

- Every host re-implements clipping. Different bug shapes per host.
- Mask data lives in host memory, with no validation or ownership rules.
- Bucket fill, future selections, and stencil ops can't share semantics.
- Per-stroke callbacks can't be cached, can't be referenced, and can't be
  validated against the document at registration time.

Drawtopia's experience is useful product evidence — the feature matters —
but the reusable engine needs a formal version. The constraint system here
is that version.

## Concepts

### `RasterConstraint`

The rule attached to a single operation. Three variants are live in v1:

- `kind: 'none'` — no constraint. Identity / fast path.
- `kind: 'mask-inline'` — constraint backed by a `RasterMaskSource` the host
  supplies inline. Engine validates, converts, and copies the source. After
  the copy, host mutation of the original buffer cannot affect the in-flight
  operation.
- `kind: 'mask-ref'` — constraint backed by an asset previously registered
  via `engine.registerRasterMask(...)`. The engine looks up the asset, takes
  a copy, and proceeds. Preferred when the same mask is reused across many
  operations (coloring-page region maps, repeated fills).

`kind: 'alpha-lock'` is reserved. v1 returns `unsupported_feature` at
resolve time; the type stays in place so the API doesn't break when the
feature lands. See "Future work" below.

Every mask variant accepts a `mode`:

- `'inside'` (default): operation may touch only mask-allowed pixels.
- `'outside'`: operation may touch only pixels the mask blocks.

### `MaskAsset` and `MaskAssetRegistry`

Engine-owned registry of resolved binary masks. Hosts upload a mask once and
reference it by id from many operations:

```ts
const reg = engine.registerRasterMask({
  source: { kind: 'binary-mask', width: docW, height: docH, data },
  name: 'coloring-region-map',
})
if (reg.ok) {
  engine.fillAtPoint({
    point: { x: 100, y: 100 },
    paint: { kind: 'solid', color },
    constraint: { kind: 'mask-ref', maskId: reg.value.maskId },
  })
}
```

Validation happens at `register` time, not at every reference. The engine
copies the source data and owns the copy.

### Constraint application stage

- Strokes: applied at composite/write time. Stroke path generation is
  unchanged — input points are processed normally and stamps render into the
  active stroke surface. The mask clips the final pixels written into the
  target layer at finalize. Skipping individual input points based on mask
  membership would produce broken strokes; we don't do that.
- Fill: applied during traversal. The flood-fill algorithm checks each
  candidate pixel against the resolved constraint before adding it to the
  visited set, so the fill never spreads into disallowed pixels in the first
  place. Edge-expand and speckle-cleanup polish passes also honour the
  constraint.
- Future shapes / selections: applied at rasterise/write time using the
  same evaluator.

## API surface

### Engine methods

```ts
engine.registerRasterMask(input): EngineResult<{ maskId }>
engine.releaseRasterMask(maskId): EngineResult<void>
engine.getRasterMask(maskId): RasterMaskAsset | null
engine.getRasterMaskInfo(maskId): RasterMaskInfo | null
```

### Stroke invocation

```ts
type StrokeInvocation = {
  brushId: string
  toolMode: 'draw' | 'erase'
  layerId: LayerId
  paint?: PaintSource          // required for draw, omitted for erase
  paintSamplingSpace?: PaintSourceStrokeSamplingSpace
  constraint?: RasterConstraint
}
```

Solid color is just `paint: { kind: 'solid', color }`. See
`docs/paint-source-strokes.md` for the full canonical paint model.

If `beginStroke` receives an inside-mode mask and the first input point is
outside the mask, it returns `blocked` and never creates a session.
`appendInput` / `finalizeStroke` are not called, no history entry is
recorded, and there is no live stroke to clean up.

### Fill input

`fillAtPoint` accepts the same `RasterConstraint` shape, and in addition the
legacy `{ kind: 'alpha-mask' | 'binary-mask' }` shapes that PR 42 added.
Internally those legacy values are normalised to `mask-inline` and routed
through the same resolver, so there is exactly one mask semantics path.

## Defaults

| Constant | Default | Notes |
|---|---|---|
| `DEFAULT_CONSTRAINT_MODE` | `'inside'` | Allowed pixels are the ones inside the source mask. |
| `DEFAULT_MASK_CHANNEL` | `'alpha'` | RGBA mask sources read the alpha channel by default. |
| `DEFAULT_RASTER_MASK_THRESHOLD` | `128` | Threshold applied to alpha / RGBA channels. |
| `DEFAULT_COLORING_PAGE_ALPHA_MASK_THRESHOLD` | `160` | Stricter — coloring-page printed line art benefits from snapping AA edges to "blocked". |
| `DEFAULT_ALPHA_LOCK_THRESHOLD` | `1` | Reserved (alpha-lock is unsupported in v1). |

## Dimension matching

Mask dimensions must exactly match the document's. v1 does not silently
scale, crop, or guess — wrong-size masks return `invalid_argument`. Hosts
that resize the document must release and re-register their mask assets.

## Copy / lock behaviour

The engine never holds long-lived references into host buffers. Every
constraint resolution allocates and copies:

- `mask-inline` resolver allocates a fresh binary buffer from the source.
- `mask-ref` resolver looks up the registry's owned buffer and copies it
  into the operation's locked snapshot. Releasing or re-registering the
  asset after resolve does not disturb the in-flight operation.
- The legacy fill shape (`alpha-mask` / `binary-mask`) is normalised to
  `mask-inline` and follows the same path.

Within a stroke, the locked constraint travels with `LockedStrokeConfig`.
By the time the renderer runs the masked composite, the source buffer
could have been zeroed, re-registered, or thrown away — the stroke does
not care.

## Wet / watercolor strokes

The wet pipeline writes pigment into per-layer float textures, not into
the layer's RGBA8. The engine's post-finalize tile read-modify-write
backstop only covers the RGBA8 path, so it cannot enforce a constraint
on wet strokes by itself. Behaviour:

- The bundled WebGL renderer multiplies the mask into pigment mass
  inside the `WET_DEPOSIT_FRAG` fragment shader. Pigment never lands
  outside the mask, which keeps `wetMap` zero outside too — diffusion
  / capillary therefore have no source to spread across the boundary
  on subsequent ticks. The renderer reports
  `supportsConstrainedWetStrokes: true` from `getCapabilities()`.
- `engine.beginStroke` checks the renderer capability before locking a
  watercolor brush + watercolor layer combo with a `mask` constraint.
  When the renderer doesn't advertise support, the call returns
  `unsupported_feature` rather than silently leaking pigment outside
  the mask. Hosts that need watercolor + masks must use a renderer
  that advertises support.

## No-op detection at finalize

A constrained stroke whose entire dirty region lands outside the mask
finalizes correctly but never produces an "undo does nothing" history
entry. After the post-composite mask runs, the engine compares
BEFORE / AFTER tile bytes; equal payloads cause the entry to be dropped
while still discarding the active surface, finalizing the session, and
emitting `stroke_finalized`.

## Performance posture

- Unconstrained strokes (`constraint: undefined` or `kind: 'none'`) hit the
  exact same composite path as before. No mask read, no extra tile
  read-back. Zero overhead.
- Constrained strokes pay one read-modify-write over the affected tiles at
  finalize. Tile range is bounded by the dirty rect the brush already
  tracks, so a tiny stamp clipped by a tiny mask costs a tiny bit.
- Constrained fills check the mask byte once per traversal candidate. The
  evaluator is a single inline branch on `kind` + a byte compare.

## Mask asset lifecycle

Mask assets are runtime-only and bound to the document they were
registered against. The engine treats them as document-scoped state:

- `engine.registerRasterMask` requires an open document and validates
  the source against the document's current `width × height`.
- The engine clears every mask asset whenever the active document
  changes — `createDocument`, `closeDocument`, and `importRich` all
  flow through the same internal hook. After a swap, every previously
  registered `MaskAssetId` returns `null` from `getRasterMask` /
  `getRasterMaskInfo` and `missing_target` from `mask-ref` resolution.
- An in-flight operation that already locked a constraint is
  unaffected — the resolver snapshots the binary buffer at op start,
  so releasing or clearing the asset mid-stroke / mid-fill cannot
  reach the running op.

This is intentional. Stale ids from a previous document silently
resolving against a new one would be a real footgun. Hosts must
re-register their masks after each document open / replace.

A future `resizeDocument` operation must clear (or revalidate) mask
assets too — a registered mask is invalid the moment the document
size changes.

## Runtime-only mask assets

In v1, registered mask assets live for the lifetime of the engine
instance + the active document only. They are NOT included in
`exportRich` / `importRich` document manifests, and are NOT persisted
to the asset registry. Hosts that ship coloring-page region maps must
re-register on document load.

This is a deliberate trade-off — getting the runtime semantics right
first. The persistence design lives under "Future work".

## Future work

- Persistent mask assets — round-trip masks through the rich document
  manifest so coloring books / region maps survive save/reload. This
  needs document-format support and shouldn't be bolted onto the
  runtime registry.
- Real `alpha-lock` — derived from a source layer's alpha channel,
  refreshed on each operation. v1 stubs the type and rejects at resolve
  time; the implementation is its own follow-up.
- Feathered masks — soft per-pixel weights instead of binary cutoffs,
  for natural-edge clipping.
- Vector masks — Bezier / region representations rasterised lazily into
  the binary mask buffer.
- Region maps — multi-region masks (one byte = one region id) with the
  constraint pinned to a single id, suitable for "color the bear's
  shoes" workflows.
- Selection tools — selection rectangles / lassos lower into the same
  resolved-constraint shape so every write-side op honours selections
  with no special casing.
- Preview-stage masking — the active stroke surface is unmasked in v1
  preview rendering (final committed pixels are always masked). When the
  renderer grows a stencil-aware composite, preview will catch up.
