# PaintSource strokes

> For the canonical paint operation model, see
> [Paint Application Pipeline](./paint-application-pipeline.md). This
> doc is the stroke-specific surface.

> **Migration from `color` to `PaintSource`.** The legacy
> `StrokeInvocation.color` field has been removed. Hosts that
> previously called `engine.beginStroke({ color, ... })` now call
> `engine.beginStroke({ paint: { kind: 'solid', color }, ... })`.
> There is no compatibility crutch — UIs may keep their "color
> picker" surface, but the host must wrap the selected color into a
> solid `PaintSource` before invoking the engine. See *Migration
> notes* at the bottom of this file.

`PaintSource` is the canonical model for **all** visible paint that
the engine applies. Every paint operation — strokes, fills, region
fills, bucket — takes a `PaintSource` for its color content. A plain
picked color is just the simplest case: `paint: { kind: 'solid', color }`.

The full operation model is:

```
Paint Operation = Coverage × PaintSource × Constraint × Composite × History
```

For strokes specifically:

```
BrushCoverageMask × PaintSource × Constraint × Composite
```

* **BrushCoverageMask** — *where* and *how strongly* the brush touched
  the canvas. Coverage carries no color. Brush textures, custom tip
  masks, and procedural grain all live here.
* **PaintSource** — *what* color, gradient, pattern, or image appears
  through that coverage. Solid is just `{ kind: 'solid', color }`.
* **Constraint** — *where* the result is allowed to land (raster
  mask, region map, etc.). See `docs/constraints.md`.
* **Composite** — how the masked source is previewed and committed.

The same colored tile data is shown in preview and committed at
finalize, so what the user sees mid-stroke is byte-for-byte what
lands in the layer at pen-up.

## API shape

```ts
type StrokeInvocation = {
  brushId: BrushId
  toolMode: 'draw' | 'erase'
  layerId: LayerId
  paint?: PaintSource                          // required for draw, omitted for erase
  paintSamplingSpace?: PaintSourceStrokeSamplingSpace
  constraint?: RasterConstraint
}
```

Rules enforced at lock time:

* `toolMode: 'draw'` **requires** `paint`. Missing → `invalid_argument`.
* `toolMode: 'erase'` **rejects** `paint` (and `paintSamplingSpace`).
  Erase strokes are coverage-only by definition.

```ts
// Solid red brush.
engine.beginStroke({
  brushId, toolMode: 'draw', layerId,
  paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
}, beginEvent)

// Image-pattern stroke.
engine.beginStroke({
  brushId, toolMode: 'draw', layerId,
  paint: { kind: 'image-pattern', imageId: '...' },
  paintSamplingSpace: 'document',
}, beginEvent)

// Eraser — no paint.
engine.beginStroke({
  brushId, toolMode: 'erase', layerId,
}, beginEvent)
```

## Solid color is just the simplest PaintSource

A plain picked color is `{ kind: 'solid', color }`. Hosts may still
expose a "color picker" UI element — that's fine — but the host
must wrap the selected color into a solid `PaintSource` before
calling the engine.

```ts
// Host code wrapping the palette into a PaintSource.
paint: { kind: 'solid', color: palette.getColor() }
```

## Renderer paths

Internally the engine routes the work to the cheapest path that gives
byte-identical preview and final pixels. Routing is driven by the
brush's coverage shape and the paint kind:

* **Optimized stamp path.** Solid `PaintSource` on a brush that uses
  only the analytic shape primitives (no custom-tip mask, no brush
  texture) takes the existing GPU stamp shader. The single stamp
  color is derived from `paint.color`.
* **Masked-source CPU path.** Anything else — gradient / pattern /
  image paint, custom-tip masks, brush textures (procedural grain /
  weave / dots, or a custom asset) — rasterizes coverage on the
  CPU and colors each pixel through the resolved PaintSource. The
  colored tiles are pushed to the renderer via
  `previewPaintSourceStrokeTiles` and committed verbatim at finalize.

The path choice is an internal optimization. The public input is
always a `PaintSource`.

### Brush coverage forces the masked-source path

A brush's coverage features (custom-tip shape, procedural /
custom texture) are part of the stroke's coverage shape in the
canonical model. The engine never silently drops them — even at
performance-degraded tiers — because doing so would downgrade the
visible result without the host being able to see or veto it.
Concretely:

| Stroke shape                                    | Path           |
| ----------------------------------------------- | -------------- |
| solid paint + plain analytic brush              | optimized stamp |
| solid paint + brush texture                     | masked-source  |
| solid paint + custom-tip shape                  | masked-source  |
| non-solid paint (gradient/pattern/image), any brush | masked-source  |
| erase (no paint), any brush                     | erase / stamp path; texture is renderer-only and may be tier-stripped |

Performance-tier gating may strip `brush.texture` for the erase
path (the renderer's GPU stamp shader is the only consumer there)
but never for draw strokes whose brush carries a coverage-affecting
texture or custom-tip shape. If a host needs an explicit
performance fallback for textured brushes, it must opt into one
via host-side preset switching, not via an invisible engine
downgrade.

## Sampling spaces

`paintSamplingSpace` decides where each pixel reads from. Default is
`'document'`.

* `'document'` — sample the resolved PaintSource at the document-space
  pixel position. Two strokes that overlap on the canvas see the same
  underlying field. Same mental model as a fill that the brush
  coverage mask reveals.
* `'stroke'`   — sample at stroke-local U,V. U is the cumulative
  path distance up to the nearest-stamp's tangent projection; V is
  the perpendicular projection. Tangents are segment-approximate in
  v1. Pattern phase is reset at the start of every stroke.
* `'stamp'`    — sample at stamp-local x,y. Pattern repeats centered
  on every dab.

Invalid values are rejected with `invalid_argument`.

> **Don't confuse `paintSamplingSpace` with `texture.mapping`.**
> `paintSamplingSpace` controls **color**: where the PaintSource is
> sampled. `texture.mapping` controls **coverage**: where the brush
> texture's alpha mask is sampled. They live in different layers of
> the `BrushCoverageMask × PaintSource × Composite` model and can be
> set independently. A common combination is
> `paintSamplingSpace: 'document'` (color anchored to canvas) +
> `texture.mapping: 'document'` (texture anchored to canvas) for a
> chalky-paper feel where both color and grain stay aligned across
> strokes.

## Dynamic PaintSource brushes

Dynamic PaintSource brushes are ordinary PaintSource strokes whose
**resolved paint changes with sample coordinates**. The "magic" comes
from picking a paint that varies in a useful coordinate system —
along stroke distance, across the brush footprint, or around the
stamp center — and combining it with the matching `paintSamplingSpace`.

This is canonical PaintSource. It is not brush texture, not a live
material, not fluid simulation, and not a renderer hack:

* `PaintSource` controls **visible color/content**.
* `BrushTexture` controls **coverage/alpha** only.
* The two channels are evaluated independently per pixel —
  `coverage = … × textureAlpha` and `color = sample(PaintSource, …)`.

### Sampling spaces, recapped

| `paintSamplingSpace` | What sample point is fed to the PaintSource | Use it for |
| -------------------- | -------------------------------------------- | ---------- |
| `'document'`         | the document-space pixel position            | static gradients / patterns fixed to canvas |
| `'stroke'`           | `(cumulativeDistance + tangentProj, perp)`   | trails — color flows along the path |
| `'stamp'`            | `(pixel - stampCenter)`                       | brush-local multi-color faces, edge highlights |

`paintSamplingSpace` is independent from `brush.texture.mapping`. They
can be combined freely (e.g. rainbow trail PaintSource × document
brush texture for a chalky rainbow on canvas).

### Built-in dynamic PaintSource presets

The engine ships a small library of dynamic PaintSource presets in
`packages/core/src/paint/dynamic-paint-source-presets.ts`. Each
preset is a builder function that returns a regular `PaintSource`:

| Preset                   | Builder                          | Recommended sampling space | Built on |
| ------------------------ | -------------------------------- | -------------------------- | -------- |
| Rainbow Trail            | `createRainbowTrailPaint`        | `'stroke'`                 | `rainbow-gradient` |
| Fire Trail               | `createFireTrailPaint`           | `'stroke'`                 | `linear-gradient` (yellow→red, mirror) |
| Ocean Trail              | `createOceanTrailPaint`          | `'stroke'`                 | `linear-gradient` (foam→navy, mirror) |
| Sunset Trail             | `createSunsetTrailPaint`         | `'stroke'`                 | `linear-gradient` (gold→indigo, mirror) |
| Two-Tone Marker          | `createTwoToneMarkerPaint`       | `'stamp'`                  | `linear-gradient` (hard mid-stop, document-axis x split) |
| Directional Two-Tone     | `createDirectionalTwoTonePaint`  | `'stroke'`                 | `linear-gradient` (hard mid-stop, V-axis split — split rotates with path) |
| Tri-Color Crayon         | `createTriColorCrayonPaint`      | `'stamp'`                  | `linear-gradient` (three flat bands) |
| Candy Stripe             | `createCandyStripePaint`         | `'stroke'` *or* `'stamp'`  | `linear-gradient` (repeating bands) |
| Edge Highlight           | `createEdgeHighlightPaint`       | `'stamp'`                  | `radial-gradient` (center → rim) |

Each builder returns the canonical PaintSource type — no new kinds —
so all existing validation, fast paths, and constraints apply
unchanged. Hosts that prefer the procedural-pattern path for two-color
stripes can use `createTwoColorStripeProceduralPaint` instead.

```ts
import {
  createRainbowTrailPaint, createTwoToneMarkerPaint,
} from '@drawtopia/engine-core'

// Rainbow Trail = rainbow PaintSource + stroke sampling.
engine.beginStroke({
  brushId, toolMode: 'draw', layerId,
  paint: createRainbowTrailPaint({ period: 320 }),
  paintSamplingSpace: 'stroke',
}, beginEvent)

// Two-Tone Marker = left/right gradient PaintSource + stamp sampling.
// (Document-axis split — colorA always on document-left of brush
// center, colorB always on document-right, regardless of stroke
// direction.)
engine.beginStroke({
  brushId, toolMode: 'draw', layerId,
  paint: createTwoToneMarkerPaint(red, blue, { halfExtent: 16 }),
  paintSamplingSpace: 'stamp',
}, beginEvent)

// Directional Two-Tone ("snake") = V-axis gradient + stroke sampling.
// colorA stays on the LEFT of the stroke direction, colorB on the
// RIGHT. The split rotates with the path — drawing in a curve, the
// two colors stay anchored to "left of motion" and "right of motion".
engine.beginStroke({
  brushId, toolMode: 'draw', layerId,
  paint: createDirectionalTwoTonePaint(red, blue, { halfWidth: 16 }),
  paintSamplingSpace: 'stroke',
}, beginEvent)
```

The full registry is exposed as
`builtInDynamicPaintSourcePresets` (with an `id`, `name`,
`description`, `recommendedSamplingSpace`, and `tags`) so hosts can
build a picker UI without re-deriving the list. Presets are deliberately
*not* brush presets — they only describe **PaintSource behavior**.
A product-facing preset like "Chalky Rainbow" is the host's
combination of one of these dynamic PaintSource presets + a brush
preset (shape / texture / spacing / smoothing).

### Authoring guidance

* **Stroke sampling for trails.** Anything that should "flow" with
  the stroke wants `paintSamplingSpace: 'stroke'`. The `period`
  builder option is in cumulative-stroke-distance pixels — pick a
  value larger than the brush stamp size so the cycle reads as a
  trail, not a per-pixel noise pattern.
* **Stamp sampling for brush-local faces.** Anything that should
  "live on the brush" wants `paintSamplingSpace: 'stamp'`. Match the
  preset's `halfExtent` / `radius` to the brush stamp size so the
  pattern fills the footprint instead of clipping at the edges.
* **Document sampling for canvas-fixed paint.** Useful when the
  PaintSource should anchor to the document — e.g. a radial gradient
  centered on the canvas, sampled through the brush coverage.
* **Determinism.** Sampling is closed-form (no `Math.random`, no
  time-based state). The same stroke replayed against the same
  preset produces byte-identical pixels.
* **Preview = final.** Dynamic PaintSource presets are ordinary
  PaintSource strokes — the engine routes them through the masked-
  source CPU coverage path, so what you see mid-stroke is what
  commits at finalize.
* **Soft band edges.** Two-Tone Marker, Directional Two-Tone, and
  Tri-Color Crayon all carry a `transitionFraction` option
  (default 0.5 for two-tone, 0.3 for tri-color) that widens the
  stop pair on either side of each band edge so the engine's
  gradient sampler linearly blends across the soft zone. The
  fraction is interpreted as a percentage of the **brush
  footprint** (two-tone) or of **each band's width** (tri-color),
  so the transition scales with brush size automatically.
  Set `transitionFraction: 0` to recover a razor-sharp aliased
  step, or `transitionFraction: 1` for an end-to-end smooth
  gradient with no flat-color halves. There is also an absolute
  `transitionPixels` override for callers that want a specific
  physical AA width regardless of brush size.

### Sampling-space limitations to know about

Two engine-design rules surface when dynamic presets meet jittery
brushes or self-intersecting strokes. Both are by design — the docs
list them so hosts can pick brushes / present UX hints accordingly.

#### Stamp sampling reads cleanest on smooth, low-jitter brushes

Stamp sampling reads at `(pixel - stamp.center)`. Each stamp's
contribution is source-over'd into the cache, so the LAST stamp
to touch a pixel sits on top. On a smooth brush like Marker —
zero position jitter, hard tip, opacity 1 — adjacent stamps share
the same stroke axis, every stamp's footprint covers the pixel
with full coverage, and Two-Tone / Tri-Color / Edge Highlight
render as a clean A/B (or A/B/C) split centered on the trailing
edge of the stroke.

On a brush with `dynamics.jitter.position` (Pencil's
`jitter.position: 0.25`, Crayon, etc.), adjacent stamps land at
slightly different jittered centers. Each stamp's contribution
samples in its OWN jittered frame, and source-over blends those
contributions together — the visible split looks softer / more
stippled than on Marker because no single stamp's frame
dominates.

The stamp's frame is intrinsic to "stamp sampling". Pick a
low-jitter brush for stamp-sampled presets, or use a stroke-
sampled preset (Rainbow / Fire / Ocean / Candy Stripe) instead —
those sample in stroke-local coordinates so position jitter
doesn't perturb the U axis.

#### Stamps source-over within the stroke

Each stamp samples the resolved PaintSource in its own frame and
**source-overs** its premultiplied contribution into the cache
pixel. Drawing back over your own active stroke therefore stacks
newer stamps on top of older ones — the natural brush UX.

Preview = final still holds. The cache pixels are the single
source of truth: the renderer's preview API receives these exact
bytes and finalize commits them verbatim onto the layer. Pixels
that later stamps don't touch keep their bytes unchanged, so a
preview tile snapshot taken mid-stroke still matches the
post-finalize layer for those pixels (the existing parity tests
exercise exactly this property).

Implementation note: this replaces an earlier "highest coverage
wins per-pixel ownership" rule. Both rules preserve preview /
final parity, but source-over is the one that lines up with how
real-world brushes feel.

## Sparse tile storage

Coverage and colored preview are sparse. Allocation tracks the brush
footprint, not the document size — a tiny stamp on a 4096×4096
document allocates one 128×128 tile, never a full-document buffer.

* `addStamps()` rasterizes new stamps and reports touched tiles.
* `drainDirty()` returns the list of tiles changed since the last
  drain so the engine can recolor + push only those tiles to the
  renderer's preview API.
* `clear()` drops every tile when the stroke is cancelled.

## Tile-local finalize

`finalizeStroke` commits using the same colored tiles the user
previewed:

1. For each touched tile, read BEFORE pixels from the layer.
2. Source-over the colored preview pixels onto BEFORE.
3. Write AFTER tiles back to the layer.
4. Compare AFTER vs BEFORE byte-for-byte; record one history entry
   only if any tile changed.

No full-document layer read. No second compute pass that could
diverge from preview.

## Preview and final share the colored tiles

The renderer's optional `previewPaintSourceStrokeTiles(strokeId,
tiles)` receives RGBA8 tiles tile-grid-aligned to the engine's
history tile size (128×128). The renderer overlays them above the
document. They are cleared by `discardActiveStroke` (called at
finalize and cancel).

The engine sends the *same* colored bytes to:
* the renderer for preview (live overlay), and
* `writeLayerTile` for finalize (committed result).

There is no "approximate per-stamp color preview" for PaintSource
strokes. There is no separate shader. There is no second compute path.

## Supported brush settings

* position, size, opacity, rotation, aspect ratio
* hardness (falloff curve)
* per-stamp dynamics that bake into stamp.size / stamp.opacity /
  position via the existing stamp generator
* spacing
* smoothing
* stroke opacity (via `brush.composite.strokeOpacity`)
* pressure-driven size/opacity (via existing dynamics curves)
* jitter / scatter (already baked into stamp positions)
* raster constraints (`mask-inline`, `mask-ref`, `region-ref`,
  `inside`/`outside` mode)
* **custom shape / tip alpha** via `shape.kind: 'custom'` +
  `shape.assetRef` — see "Brush texture / custom tip alpha" below.
* **brush texture / grain alpha** via `texture.kind` and
  `texture.assetRef` — see "Brush texture / custom tip alpha" below.

## Brush texture / custom tip alpha

PaintSource and brush texture are intentionally separate concerns.
PaintSource controls **what color, gradient, pattern, or image
appears**. Brush texture controls **coverage only** — roughness,
holes, grain, weave, or custom tip alpha. A PaintSource stroke is:

```
BrushCoverageMask × PaintSource × Composite
```

The brush features that shape *where* and *how strongly* the brush
touches the canvas (custom shape/tip alpha and brush texture alpha)
fold into the per-pixel coverage byte before the PaintSource is
sampled, so the same colored tile data flows to the preview API and
the layer at finalize. Brush texture/tip alpha never recolors
anything; PaintSource is the only color source.

> Host applications may combine PaintSource and brush texture into
> product-facing presets like "Chalky Rainbow", "Galaxy Sponge", or
> "Crayon Stripes." The engine keeps the two concerns separate so
> hosts can build either simple presets or fine-grained controls.

The full coverage formula evaluated per pixel is:

```
coverage = geometricCoverage   // hardness × aspect × rotation
         × shapeAlpha          // custom tip / shape mask, if any
         × textureAlpha        // brush grain / texture, if any
         × stampOpacity
         × strokeOpacity
sampledColor = sample(PaintSource, samplePoint)
finalPreviewPixel = sampledColor × coverage
```

### Supported shape kinds

| `shape.kind`   | CPU coverage source                            |
| -------------- | ---------------------------------------------- |
| `circle`       | analytic disk + hardness falloff               |
| `soft-circle`  | analytic disk + hardness falloff               |
| `ring`         | analytic disk + hardness falloff               |
| `rectangle`    | analytic disk + hardness falloff               |
| `custom`       | sampled from `shape.assetRef` registered as `kind: 'rgba'` |

Custom shape sampling:

* the shape asset's alpha channel is sampled in stamp-local UV
  (after rotation/aspect), nearest-neighbor;
* RGB channels are ignored — color always comes from the PaintSource;
* out-of-range UV is clamped to the texture edge.

### Brush texture library

Brush texture modifies coverage only. It does not supply color. The
canonical mental model is:

```
PaintSource    = what visible color / gradient / pattern / image appears
brush.texture  = coverage / alpha breakup only
```

The library ships a focused set of deterministic procedural kinds
plus the `custom` slot for externally supplied RGBA alpha bitmaps.
Every procedural kind is closed-form and platform-independent; the
sampler lives in `sampleProceduralTextureAlpha`
(`packages/core/src/engine/operations/brush-coverage-assets.ts`).

| `texture.kind` | Visual character                                              | Best mapping        |
| -------------- | ------------------------------------------------------------- | ------------------- |
| `none`         | texture disabled (alpha multiplier is 1)                      | —                   |
| `grain`        | fine organic lattice noise; bristly speckle                   | per-stamp / document |
| `paper-grain`  | denser, finer fractal noise; cold-press paper tooth           | document            |
| `chalk`        | broken chunky dropouts with powdery edges                     | per-stamp / document |
| `crayon`       | directional wax-streak striation along U                      | per-stamp           |
| `weave`        | woven horizontal/vertical thread structure with over/under    | document            |
| `canvas`       | finer regular cross-fiber tooth                               | document            |
| `dots`         | repeated soft-disc lattice                                    | per-stamp / document |
| `speckle`      | sparse hash-driven pinprick dropouts                          | document            |
| `sponge`       | large irregular organic cells                                 | per-stroke          |
| `hatch`        | parallel diagonal line breakup                                | document            |
| `crosshatch`   | two crossed hatch layers — denser than hatch                  | document            |
| `custom`       | sampled from `texture.assetRef` registered as `kind: 'rgba'`  | any                 |

Procedural rules every kind shares:

* alpha output is in `[0, 1]` and applied as a coverage multiplier;
* sampling is allocation-free — no `Math.random`, no time-based or
  platform-dependent state, no per-pixel array allocations;
* output is byte-stable for the same `(u, v, kind)` tuple across runs
  and machines.

A procedural kind that *also* names a CPU-decodable `assetRef` uses
the asset bytes instead (matching the renderer convention). RGB is
ignored; only alpha modulates coverage.

The renderer-side stamp shader continues to honor the original three
GPU procedural kinds (`grain`, `weave`, `dots`); new library kinds map
to the closest existing shader enum so the eraser path (which may
bypass the masked-source CPU rasterizer) still produces a textured
look. The CPU path is the canonical implementation — preview / final
parity is byte-exact on the CPU side regardless of new-kind GPU
fallback approximations.

#### Usage examples

```ts
// Solid color through chalk coverage:
paint: { kind: 'solid', color: red }
brush.texture: { kind: 'chalk', mapping: 'document', scale: 1.5 }

// Rainbow gradient through canvas coverage:
paint: { kind: 'rainbow-gradient', from, to, alpha: 1 }
brush.texture: { kind: 'canvas', mapping: 'document', scale: 1 }

// Image pattern through hatch coverage:
paint: { kind: 'image-pattern', imageId, /* … */ }
brush.texture: { kind: 'hatch', mapping: 'document', scale: 1 }
```

A procedural kind that *also* names a CPU-decodable `assetRef` uses
the asset bytes (matching the renderer convention). RGB is ignored;
only alpha modulates coverage.

### Supported texture mappings

The brush texture's alpha is sampled in one of three coordinate
spaces. Each mode answers a different question about *where* the
texture lives:

| `texture.mapping` | Meaning                | Best for                                          |
| ----------------- | ---------------------- | ------------------------------------------------- |
| `document`        | canvas-fixed           | scratch-off, paper grain, canvas tooth            |
| `per-stroke`      | follows stroke path    | crayon streaks, hatch along stroke, continuous brush feel |
| `per-stamp`       | local to each dab      | sponge, stampy texture, dab effects               |
| `rolling`         | future / iceboxed      | true roller / brush-wheel behavior (not yet implemented) |

CPU coverage UV per mode:

| `texture.mapping` | CPU coverage UV                                    |
| ----------------- | -------------------------------------------------- |
| `document`        | doc-pixel-local — `(docX, docY)` ⇒ same texture cell regardless of stroke or stamp pose. Separate strokes line up to the same canvas grid. |
| `per-stroke`      | stroke-local — U is `cumulativeStrokeDistance + (pixel - stamp.position) · tangent`, V is perpendicular distance from the stamp center along that tangent. Phase resets per stroke; tangent-aligned U axis rotates with the path. |
| `per-stamp`       | stamp-local — one full texture revolution per stamp footprint; the pattern re-anchors on every dab. |
| `rolling`         | **iceboxed** for PaintSource strokes — `unsupported_feature` (rejection message lists the supported modes). |

#### Period semantics (texture scale)

All three CPU mappings share one period rule so `texture.scale = 1`
maps "one texel per doc pixel" — i.e. the texture reads at its
natural visual scale:

* asset textures use `texture.alpha.width` (the asset's pixel
  dimensions) as the natural period;
* procedural textures (`grain` / `weave` / `dots`) use
  `PROCEDURAL_TEXTURE_NATURAL_PERIOD = 64` doc pixels.

`texture.scale` multiplies this period: `scale = 2` makes the
pattern twice as large, `scale = 0.5` packs twice as many copies into
the same span.

> **Why this matters:** an earlier draft tied `per-stamp` and
> `per-stroke` periods to `stamp.size`, which collapsed to per-pixel
> noise on small brushes (a 6 px pencil with a 128 px texture saw
> ~21 texels per doc pixel — visually indistinguishable from any
> other mapping). With the natural-period rule, all three modes
> preserve the texture's structure and read as visibly different
> behaviors.

#### Document mapping (scratch-off feel)

`texture.mapping = 'document'` follows a "scratch-off" mental model:
**a texture/alpha field is fixed to the document, and the brush
reveals that fixed texture through its coverage.** Separate strokes
line up to the same underlying texture field.

Implementation note: this is a *semantic* model, not a physical
buffer. v1 does **not** precompute a full-document texture buffer or
cache. The engine samples lazily — for each stroke pixel:

```
textureAlpha = sampleBrushTexture(docX, docY, textureSettings)
coverage = geometricCoverage × shapeAlpha × textureAlpha × opacity
```

UV is computed at sample time as `(docX, docY) / period` (no
precompute, no allocation outside the touched coverage tiles). A
future implementation may add an on-demand tile cache or GPU
acceleration without changing visible behavior.

This coordinate space is independent of stamp pose and stroke
direction, so:

* the same doc pixel always reads the same texture cell, no matter
  which stroke or stamp painted it;
* turning the brush, drawing in reverse, or starting a fresh stroke
  do not move the texture pattern;
* `texture.rotation` pivots the UV around the document origin so
  rotation stays document-stable too.

This is the right mode for chalky / weave / paper-grain feels where
the user expects strokes to align to the underlying canvas.

`per-stroke` samples in **stroke-local UV** — the texture follows
the stroke path:

```
dx    = docX - stamp.position.x
dy    = docY - stamp.position.y
along = stamp.cumulativeStrokeDistance + (dx · tdx + dy · tdy)
perp  = -dx · tdy + dy · tdx
u     = along / period
v     = perp  / period
```

`stamp.tangent = (tdx, tdy)` is the stamp's own direction along
the stroke; `cumulativeStrokeDistance` resets to 0 each
`beginStroke`. The pattern flows continuously along the stroke
axis: turning the brush rotates the U axis, drawing in reverse
reverses U, and the path itself supplies the phase — there is no
seed offset. Two separate strokes traversing different paths see
different stroke-local U origins, so they do **not** line up to
a shared canvas-fixed pattern (that's what `document` is for).
Two strokes that follow the same path produce the same stroke-local
bytes, since the pattern is purely a function of the path
geometry.

`per-stamp` keeps its stamp-relative period (`tex.scale × stamp.size`
— one full texture revolution per dab), since the whole point of
that mode is "the texture re-anchors on every dab."

`'document'` brush texture mapping is *coverage-only* — completely
independent of `paintSamplingSpace = 'document'`, which controls
**color** sampling. They can be combined (PaintSource sampled in doc
space × brush texture also fixed to doc space) or used independently.

#### Rolling is iceboxed for PaintSource strokes

`rolling` mapping is **future work** for PaintSource strokes. It is
**not approximated** because rolling requires true
stroke-distance / roller semantics and the v1 PaintSource stroke
contract demands preview/final parity. PaintSource strokes reject
`rolling` with `unsupported_feature` and an error message that lists
`document`, `per-stroke`, and `per-stamp` as alternatives.

The renderer-side stamp shader continues to honor `rolling` for
non-PaintSource strokes (its existing enum 2 path samples in
document space, which today happens to look the same as the
PaintSource `'document'` mapping). When a future CPU rolling sampler
lands with proper roller semantics, the PaintSource path can lift
the rejection without reshuffling the existing renderer-side code.

The demo's brush-settings panel labels Rolling as
"`Rolling (PaintSource: unsupported)`"; if the user picks Rolling
while PaintSource Stroke is on, `onStrokeRejected` surfaces a clear
status-bar message rather than silently dropping the stroke.

### Supported asset payloads

The brush asset registry accepts three `BrushTextureSource` variants
for GPU upload. The CPU coverage path can only read one of them:

| Payload kind   | CPU coverage  | GPU renderer  |
| -------------- | ------------- | ------------- |
| `rgba`         | supported     | supported     |
| `image-bitmap` | `unsupported_feature` | supported |
| `image-data`   | `unsupported_feature` | supported |

Hosts that need a textured/custom-tip PaintSource stroke must
register the asset as `{ kind: 'rgba', width, height, pixels }`.
Image bitmaps and ImageData are renderer-only — the core package has
no DOM bindings to decode them deterministically.

### Unsupported brush settings (explicit rejection)

The engine rejects PaintSource strokes that combine `paint` with any
of these — silently approximating them as a soft circle would defeat
the "preview = final" contract:

* `composite.stampBlendMode` other than `'normal'` (`unsupported_feature`)
* `texture.mapping === 'rolling'` (`unsupported_feature`)
* `shape.kind === 'custom'` without `assetRef` (`invalid_argument`)
* `shape.kind === 'custom'` with `assetRef` not registered (`missing_target`)
* `shape.kind === 'custom'` with `image-bitmap` / `image-data` payload (`unsupported_feature`)
* `texture.kind === 'custom'` without `assetRef` (`invalid_argument`)
* `texture.kind === 'custom'` with `assetRef` not registered (`missing_target`)
* `texture.kind === 'custom'` with `image-bitmap` / `image-data` payload (`unsupported_feature`)

These constraints apply only to strokes the engine routes through
the masked-source CPU coverage path (gradient/pattern/image paint
on non-watercolor brushes, custom-tip masks, brush textures). Solid
`PaintSource` strokes on plain analytic brushes take the optimized
stamp path and retain full feature support.

**Watercolor brushes** are routed through their own pipeline (the
wet-simulation module + the renderer's K-M deposit / tick passes)
and never enter the masked-source CPU path. Every resolved
PaintSource kind — solid, linear / radial / rainbow gradient,
procedural / image pattern — feeds the wet pipeline as the initial
pigment deposit; per-stamp K is back-solved from the sampled color
via single-constant Kubelka–Munk when the paint is non-solid.

Phase 2 also lets brush texture / custom-tip modulate the wet
deposit. The watercolor pipeline now resolves
`brush.shape.assetRef` / `brush.texture.assetRef` at lock time
(same `ResolvedBrushCoverage` bundle the masked-source path sees)
and the wet-deposit shader multiplies that coverage alpha into mass
per pixel across the footprint. Coverage-only contract: the brush
only changes deposit mass, never RGB.

Phase 2B unlocks `paintSamplingSpace: 'stamp'` for non-solid
PaintSource by pre-rasterizing a per-stamp pigment footprint on the
CPU and sampling it per fragment in the wet-deposit shader (per-
pixel K via single-constant Kubelka–Munk). Two-tone, tri-color, and
rainbow pigment can now vary across one stamp footprint.

The watercolor-specific rejections are:

* `paintSamplingSpace: 'stamp'` with non-solid paint when the
  renderer does NOT advertise
  `supportsPerPixelWetPaintSourceDeposit` (`unsupported_feature`)
  — the per-stamp K would collapse to a constant pigment across
  the footprint, the silent fallback the spec forbids.
* watercolor brush + non-solid paint on a layer that is **not** a
  watercolor `material_raster` (`unsupported_feature`) — without
  the wet pipeline the non-solid PaintSource would silently
  collapse to a single-color stamp, which the engine refuses to
  do.
* watercolor brush with a coverage-affecting feature (procedural
  texture, custom tip, custom RGBA texture) when the renderer does
  not advertise `supportsTexturedWetSplatDeposit`
  (`unsupported_feature`) — silently dropping the texture would
  downgrade a watercolor brush into a flat soft-circle without the
  host being able to see or veto it.
* watercolor brush + `texture.mapping === 'rolling'`
  (`unsupported_feature`) — same icebox as the masked-source path.
* watercolor brush + `shape.kind === 'custom'` with a missing /
  non-CPU-decodable asset — same rejection rules as the masked-
  source path (`invalid_argument` for missing `assetRef`,
  `missing_target` for unregistered or unfulfilled assets).
* watercolor layer with a registered `paperId` and ANY of
  `paperGrainStrength` / `paperTooth` / `granulation` non-zero
  against a renderer that does not advertise
  `supportsWatercolorPaperTexture` (`unsupported_feature`) —
  silently dropping paper-driven deposit / spread / granulation
  would be the kind of hidden downgrade the spec forbids. Hosts
  opt out by setting `paperId: 'none'` (the `WATERCOLOR_PAPER_NONE`
  sentinel) or zeroing all three paper knobs together.

See *Watercolor as a Material* in
[`paint-application-pipeline.md`](./paint-application-pipeline.md)
for the deposit-time semantics, the per-stamp K derivation, the
Phase 2B per-pixel pigment footprint mechanism, the Phase 3
paper-texture model, and the Phase 4 visual polish wiring
(absorbency-aware seeding and dilution-aware drying — both built on
existing resolver fields, no new params).

## Brush-asset ownership and snapshot safety

`engine.registerBrushAsset({ ref, kind, source })` is an **upsert**.
Re-registering the same `ref` updates both the GPU side and the
engine-side asset registry, so the CPU PaintSource coverage path
never silently drifts away from the GPU upload.

For RGBA pixel buffers (`source.kind === 'rgba'`) the engine takes a
defensive copy at register time — host mutation of the original
`Uint8Array` after the call does not change what later strokes
sample.

Each PaintSource stroke is a **snapshot** of the asset registry at
`beginStroke`. `lockStrokeConfig` resolves `brush.shape.assetRef` /
`brush.texture.assetRef` once and stores the resulting
`ResolvedBrushCoverage` on the locked config. A re-register that
happens mid-stroke does not change the active stroke; the next
stroke gets the new bytes. Active strokes hold their resolved bytes
by reference, and `AssetRegistry.fulfill` swaps in a new
`Uint8Array` rather than mutating the existing one, so the prior
reference stays intact for the duration of the in-flight stroke.

## Image-pattern lifecycle

PaintSource strokes that reference an `image-pattern` source resolve
the asset against the engine's `PaintImageRegistry` once at
`beginStroke`. The resolved record holds a zero-copy reference to the
registry asset, so a host releasing the image while the stroke is
live never affects the in-flight stroke. A new stroke begun *after*
release returns `missing_target`.

`registerPaintImage` defensive-copies its input on the way in *and*
its output on the way out. Hosts can mutate either buffer freely
without affecting the registry.

## Validation rules

| Combination                              | Result                |
| ---------------------------------------- | --------------------- |
| `toolMode: 'draw'` without `paint`       | `invalid_argument`    |
| `paint` + `toolMode: 'erase'`            | `invalid_argument`    |
| `paintSamplingSpace` + `toolMode: 'erase'` | `invalid_argument`  |
| Non-solid `paint` + watercolor brush + non-watercolor layer  | `unsupported_feature` |
| Non-solid `paint` + watercolor brush + watercolor layer      | accepted (per-stamp K from sampled color) |
| Non-solid `paint` + watercolor brush + `paintSamplingSpace: 'stamp'` + `supportsPerPixelWetPaintSourceDeposit: false` | `unsupported_feature` |
| Non-solid `paint` + watercolor brush + `paintSamplingSpace: 'stamp'` + `supportsPerPixelWetPaintSourceDeposit: true` | accepted (Phase 2B — per-stamp pigment footprint, per-fragment K via single-constant K-M) |
| Watercolor brush + procedural / custom texture or custom tip + `supportsTexturedWetSplatDeposit: false` | `unsupported_feature` |
| Watercolor brush + procedural / custom texture or custom tip + `supportsTexturedWetSplatDeposit: true` | accepted (deposit mass modulated per pixel across the footprint) |
| Watercolor brush + `texture.mapping === 'rolling'` | `unsupported_feature` |
| Watercolor layer + registered `paperId` + ANY of `paperGrainStrength` / `paperTooth` / `granulation` > 0 + `supportsWatercolorPaperTexture: false` | `unsupported_feature` (Phase 3 — silently dropping paper-driven deposit / spread / granulation would downgrade visible behaviour) |
| Watercolor layer + registered `paperId` + ANY of `paperGrainStrength` / `paperTooth` / `granulation` > 0 + `supportsWatercolorPaperTexture: true` | accepted (paper modulates deposit / spread / granulation) |
| Watercolor layer + `paperId: 'none'` + any paper-knob values | accepted regardless of paper capability (sentinel disables paper sampling) |
| Watercolor layer + registered `paperId` + ALL of `paperGrainStrength` / `paperTooth` / `granulation` = 0 | accepted regardless of paper capability (paper-aware shaders are no-ops at strength 0) |
| Watercolor layer + unregistered `paperId` + any paper-knob values | accepted (no paper asset behind the id; shader binds null and short-circuits) |
| Non-solid `paint` + custom shape (no `assetRef`)   | `invalid_argument`    |
| Non-solid `paint` + custom shape (asset missing)   | `missing_target`      |
| Non-solid `paint` + custom shape (image-bitmap)    | `unsupported_feature` |
| Non-solid `paint` + custom shape (rgba asset)      | accepted              |
| Non-solid `paint` + any built-in procedural texture | accepted (procedural; library kinds: grain / paper-grain / chalk / crayon / weave / canvas / dots / speckle / sponge / hatch / crosshatch) |
| Non-solid `paint` + custom texture (rgba asset)    | accepted              |
| Non-solid `paint` + texture mapping `document`     | accepted              |
| Non-solid `paint` + texture mapping `per-stroke`   | accepted              |
| Non-solid `paint` + texture mapping `per-stamp`    | accepted              |
| Non-solid `paint` + texture mapping `rolling`      | `unsupported_feature` |
| Non-solid `paint` + non-`normal` stampBlendMode    | `unsupported_feature` |
| invalid `paintSamplingSpace`             | `invalid_argument`    |
| `image-pattern` with unknown imageId     | `missing_target`      |
| `image-pattern` after `releasePaintImage`| `missing_target` (begin only) |

Solid `paint` on a brush whose advanced features (custom tip,
texture, watercolor, etc.) are renderer-handled keeps the simpler
fast-path validations only. The stricter table above applies once
the engine routes the stroke through the masked-source CPU path.

## Selected-region brush lock (coloring-page integration)

The demo wires PaintSource strokes into the coloring-page workflow via
the existing raster constraint plumbing — no new core concepts. The
flow:

1. The user uploads or loads a black-and-white line-art coloring page.
2. The page is preprocessed into a `RegionMap` and an alpha-keyed
   line-art overlay; the line art sits on top of the paint layer as
   an HTML `<canvas>` overlay so the original pixels are never
   modified.
3. The user enables **Brush only inside selected region** in the
   demo toolbar.
4. On every pointerdown:
   - The press point is mapped from client → document space.
   - The region under the press is resolved (with `findNearestRegion`
     fallback when the press lands on a black line pixel).
   - An **expanded** binary mask is built for that region — the
     dilated, boundary-aware mask the coloring-page system already
     uses for fills, so paint tucks slightly under anti-aliased
     outlines and there is no white halo.
   - The mask is registered (or reused from the host's LRU cache)
     via `engine.registerRasterMask`, and the resulting `MaskAssetId`
     is wrapped in `{ kind: 'mask-ref' }`.
5. The web input adapter's `getStrokeConstraint()` returns this
   constraint. PR 50's PaintSource stroke path applies it through
   `LockedStrokeConfig.resolvedConstraint`, so:
   - Coverage stamps outside the mask never produce colored preview
     tiles → preview never shows paint outside the selected region.
   - The same colored tiles are committed at finalize → no pen-up
     pop, no paint outside the region.
6. The black line-art `<canvas>` overlay (z-index above the engine
   stage) renders on top of every committed stroke, so outlines
   stay visible — even where the expanded mask let paint tuck a
   pixel or two under the line.

The toggle is **brush-specific** — it gates only the engine's
`getStrokeConstraint()` callback. Bucket fills, region fills, and any
other tool that consumes the coloring-page constraint via the
mode's `getConstraint()` accessor stay region-locked while a
coloring page is loaded, regardless of the toggle. Without this
split, turning off a UI labeled "brush only…" would also free
bucket fills, and a single tap would flood the whole page (the line
art is an HTML overlay, not paint pixels — there are no opaque
pixels for an engine flood-fill to stop at).

When the toggle is **off**, the mode's `getStrokeConstraint()`
returns undefined for the coloring-page provider (other constraint
sources, e.g. the mask-demo toggle, can still take over). Strokes
paint freely on the paint layer, with the line-art overlay still on
top. Bucket fills continue to respect the press-point region.

When the toggle is **on** but the press lands far from any colorable
region, the coloring-page mode registers an all-zero mask. The
engine's `mask-ref` evaluation rejects every pixel, so both
`beginStroke` and `fillAtPoint` return `{ ok: false, code: 'blocked'
}` and the demo shows **Select a region first — operation blocked**
in the status bar. Silently painting / flooding unconstrained when
the user believes a coloring page is active is the explicit
anti-goal.

### Architecture

The decision tree is split between a pure helper and the
DOM/engine wiring so the host's LRU mask cache stays a host-side
concern:

* `apps/demo/src/coloring-page/region-brush-lock.ts` —
  `resolveRegionBrushLock({ regionData, point, lockEnabled })`
  returns one of `{ kind: 'paint', regionId } | { kind: 'block' }
  | { kind: 'free' }`. Pure on its inputs; unit-tested without DOM.
* `apps/demo/src/ui/coloring-page-mode.ts` — pointerdown CAPTURE
  listener calls the helper with `lockEnabled: true` (so the
  region is always resolved for fills), then registers / reuses
  the expanded mask asset via `engine.registerRasterMask`. The
  decision is cached in `currentConstraint` and exposed via two
  accessors:
  * `getConstraint()` — always returns the press-point region
    constraint while a coloring page is loaded; consumed by the
    bucket tool and any other non-stroke caller.
  * `getStrokeConstraint()` — returns the same constraint when
    the brush-lock toggle is on, undefined when off; consumed by
    the web input adapter's `getStrokeConstraint`.

### Layering

The demo's visual stack, from bottom to top, is:

```
bottom: paint_raster layer    (engine-managed, what brushes commit to)
        line-art overlay      (HTML canvas, z-index:6, alpha-keyed)
top:    cursor / FX overlays
```

Black outlines are never baked into the paint layer; the overlay
canvas is positioned over the engine's stage and uses
`pointer-events: none` so input flows through. Paint may extend
slightly under the outline (the expanded mask is dilated under the
line) so there is no white gap, but the outline pixels themselves
remain unchanged.

### Visual QA

To exercise the feature manually:

1. Open the demo, switch to the **Canvas** tab.
2. Click **Sample** in the *Coloring Page* toolbar group (or upload a
   PNG line drawing).
3. Toggle on **PaintSource Stroke** in the second toolbar row.
4. Confirm **Brush only inside selected region** is checked.
5. Pick a style (Rainbow, Dots, Image, Paper grain, …) and adjust
   sampling space / pattern controls.
6. Brush across a region's boundary.
7. Confirm:
   - Mid-stroke preview shows colored tiles only inside the region.
   - On pen-up there is no pop and no paint outside the region.
   - Black outlines remain visible above the paint.
8. Undo (⌘/Ctrl+Z) and redo (⌘/Ctrl+Shift+Z) — paint disappears /
   reappears cleanly.
9. Switch regions by tapping inside a different region; brush again.
10. Toggle the lock off and brush — paint now extends across the
    whole document; line art stays on top.

### Limitations

* Region selection is per-press: the press point determines the
  selected region. There is no separate "pick region" tool in this
  pass; this keeps the demo's pointer pipeline simple.
* No live region hover preview while moving the pointer with the
  button up.
* No manual region merge / split repair from the main toolbar; the
  *Coloring Page* tab still has the full preprocessing + cleanup UI.
* Line-art layer ordering is a host responsibility — the engine
  does not know about "the line art." Hosts that bake outlines into
  the paint layer will not get the under-line tuck behaviour.

## Migration notes

Before:

```ts
engine.beginStroke({ brushId, color: red, toolMode: 'draw', layerId }, beginEvent)
engine.fillAtPoint({ point, color: blue, layerId })
```

After:

```ts
engine.beginStroke({
  brushId, toolMode: 'draw', layerId,
  paint: { kind: 'solid', color: red },
}, beginEvent)
engine.fillAtPoint({
  point, layerId,
  paint: { kind: 'solid', color: blue },
})
```

* `StrokeInvocation.color` and `LockedStrokeConfig.resolvedColor` are
  gone.
* `StrokeInvocation.paint` is required for `toolMode: 'draw'` and
  rejected for `toolMode: 'erase'`.
* Fill operations (`fillAtPoint`, `fillRegion`, `fillRegionAtPoint`,
  bucket tool) take `paint: PaintSource` only.
* `FxStrokeEvent.color` is still emitted, derived from the resolved
  `PaintSource` (solid → its color; gradient → first stop;
  procedural → foreground; image → tint or white).

## Limitations

Acceptable in v1:
* Watercolor strokes consume PaintSource as the initial pigment
  deposit (Phase 1). Brush texture (Phase 2) and paper / document
  texture (Phase 3) do not yet modulate watercolor deposit. See
  *Watercolor as a Material* in
  [`paint-application-pipeline.md`](./paint-application-pipeline.md).
* No new blend modes.
* No pressure / speed / tilt-driven PaintSource transform animation
  (the resolved paint locks at `beginStroke`).
* `'stroke'` sampling tangent is segment-approximate.
* No full GPU PaintSource shader acceleration; coverage and coloring
  run on the CPU.
* Image-pattern sampling is nearest-neighbor.

Never acceptable, by design:
* Preview that differs from final.
* Texture/pattern/image strokes that pop on pen-up.
* Silently approximating unsupported brush settings.
* Silently downgrading a textured / custom-tip brush to a flat
  analytic brush at a performance-degraded tier.
* Full-document PaintSource stroke buffers.
* Full-document layer reads on finalize.

## Reference

* Public types: `StrokeInvocation.paint`,
  `StrokeInvocation.paintSamplingSpace`, and `PaintSourceStrokeSamplingSpace`
  in `packages/core/src/types/stroke.ts`.
* Coverage rasterizer: `packages/core/src/engine/operations/stroke-coverage.ts`.
* PaintSource sampling through coverage and tile-local finalize:
  `packages/core/src/engine/operations/paint-source-stroke.ts`.
* Brush coverage asset resolution + procedural texture samplers:
  `packages/core/src/engine/operations/brush-coverage-assets.ts`.
* Renderer preview API: `DrawingRenderer.previewPaintSourceStrokeTiles`
  in `packages/core/src/types/renderer.ts`.
* See also: `docs/fill-operations.md` for PaintSource fills, which
  share the same `area mask × PaintSource → pixels` model.
* QA / regression harness: `docs/paint-source-qa.md` —
  `window.__PAINT_SOURCE_QA__` exposes deterministic scenarios for
  preview / final parity, fringe detection, sampling-space
  distinctness, region-brush clipping, bucket-fill safety, and
  cancel behavior.
