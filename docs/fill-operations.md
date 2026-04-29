# Fill Operations

> For the canonical paint operation model, see
> [Paint Application Pipeline](./paint-application-pipeline.md). Fills
> are one operation flow inside that pipeline:
> `fill coverage × PaintSource × constraint × composite`. Solid color
> fill is `PaintSource.kind = 'solid'`.

Bucket fill is a first-class **engine primitive** — not a brush, not a UI hack
in the demo, not a coloring-book-only feature in a host app. It produces
exactly one undoable history entry, runs on the same renderer contracts as
strokes, and ships with a deterministic, recursion-free algorithm.

Fills follow the canonical engine-wide paint model:

```
Coverage × PaintSource × Constraint × Composite × History
```

The fill algorithm contributes the **Coverage** (the set of selected
pixels). The caller supplies the **PaintSource** — solid, gradient,
pattern, or image. A plain "fill with this picked color" is just
`paint: { kind: 'solid', color }`. There is no parallel `color`
input; PaintSource is the only paint shape the engine accepts.

## Why an engine operation, not a brush

A bucket fill is conceptually distinct from a stroke:

- It produces a single, area-shaped delta — not a sequence of stamps along a path.
- It does not need a brush definition, dynamics, smoothing, or spacing.
- Its history payload is a tile delta, not a stroke commit.
- It must work without a stylus / pointer pipeline (e.g. invoked by a script,
  visual test, or coloring-page mask).

Faking it as a giant brush stroke would distort all four of those properties.
Instead, the engine exposes:

```ts
engine.fillAtPoint(input: FillAtPointInput): EngineResult<FillOperationResult>
```

## Use a named preset

The recommended way to invoke `fillAtPoint` is to spread one of the vetted
presets and add the call-site specifics (target layer, point, paint):

```ts
import {
  FILL_PRESET_GENERAL,
  FILL_PRESET_SKETCHY_LINE,
  FILL_PRESET_AGGRESSIVE_GAP_CLOSE,
  FILL_PRESET_COLORING_PAGE,
  FILL_PRESET_STRICT,
  COLORING_PAGE_ALPHA_MASK_THRESHOLD,
} from '@drawtopia/engine-core'

engine.fillAtPoint({
  ...FILL_PRESET_SKETCHY_LINE,
  point, paint,
})
```

| Preset | Safety | Visual quality | Use for |
|---|---|---|---|
| `FILL_PRESET_STRICT` | highest | leaves halos and gaps | precise pixel artwork, deterministic output |
| `FILL_PRESET_GENERAL` | low leak risk | absorbs immediate AA halo | clean digital / vector-style line work |
| `FILL_PRESET_SKETCHY_LINE` | moderate | flush, no halo, no specks for typical pencil strokes | hand-drawn artwork; default visible bucket mode |
| `FILL_PRESET_AGGRESSIVE_GAP_CLOSE` | lowest — WILL eat tiny details (1-px ornaments, stipple, letterforms) | best gap-free finish on rough / sketchy line work; closes gaps up to ~3 px wide | dev / opt-in "magic" bucket. Not recommended as a user default |
| `FILL_PRESET_COLORING_PAGE` | very high | snug fill inside printed line art | coloring-page hosts |

Aggressiveness spectrum (passes / tolerances at a glance):

| | Closure passes | Closure threshold | Closure /8 | Edge passes | Edge tol | Speckle passes | Speckle tol | Speckle /8 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| STRICT | 0 | – | – | 0 | – | 0 | – | – |
| GENERAL | 0 | – | – | 1 | 96 | 0 | – | – |
| SKETCHY | 2 | 176 | 4 | 2 | 112 | 2 | 176 | 5 |
| AGGRESSIVE | 4 | 224 | 2 | 4 | 160 | 6 | 240 | 2 |
| COLORING | 0 | – | – | 1 | 80 | 0 | – | – |

Each preset is a frozen `FillTuning` object; hosts override individual
fields after the spread when they need to.

## Public API

```ts
type FillAtPointInput = FillTuning & {
  layerId?: LayerId           // defaults to active layer
  point: DocumentPoint        // floored to integer pixel coordinates
  paint: PaintSource          // required — solid, gradient, pattern, or image
  constraint?: FillConstraint // default { kind: 'none' }
  label?: string              // history label; default 'Bucket fill'
}

type FillTuning = {
  tolerance?: number                    // 0..255, default 24
  connectivity?: 'four-way' | 'eight-way'  // default 'four-way'
  maxPixels?: number                    // default 4096 * 4096
  gapClosing?: FillGapClosing           // pre-pass; off by default
  edgeExpansion?: FillEdgeExpansion     // post-pass; off by default
  speckleCleanup?: FillSpeckleCleanup   // post-pass; off by default
}

type FillGapClosing = {
  passes?: number          // [0, MAX_LINE_GAP_CLOSE_PASSES = 4]
  darkThreshold?: number   // brightness < threshold = "line", default 128
  darkNeighbors?: number   // /8, default 4
}

type FillEdgeExpansion = {
  passes?: number          // [0, MAX_EDGE_EXPAND_PASSES = 4]
  tolerance?: number       // forgiving secondary tol, default 96
}

type FillSpeckleCleanup = {
  passes?: number          // [0, MAX_SPECKLE_FILL_PASSES = 6]
  tolerance?: number       // default 160
  filledNeighbors?: number // /8, default 5
}

type FillOperationResult = {
  changedPixelCount: number
  bounds: Rect | null
  skippedReason?:
    | 'outside_bounds'
    | 'blocked_by_constraint'
    | 'replacement_matches_target'
    | 'no_matching_pixels'
    | 'max_pixels_exceeded'
}
```

`PaintSource` is a discriminated union — solid color today, plus three
gradient variants. See [Gradient paint sources](#gradient-paint-sources)
below for the full shape.

## Engine defaults (no preset, no overrides)

| Setting | Default | Why |
|---|---:|---|
| `tolerance` | `24` | Conservative balance — won't leak through normal AA, forgiving enough for typical canvas/WebGL edge pixels. |
| `connectivity` | `'four-way'` | Safer for coloring-book boundaries. Eight-way can leak diagonally. |
| Alpha-mask threshold | `128` | Pixels at ≥50% mask opacity are fillable. |
| `maxPixels` | `4096 × 4096` | Safety guard against accidental browser lockups. |
| Coordinate rounding | `Math.floor` | Predictable canvas pixel addressing. |
| Color match | Max-channel byte distance | Easy to reason about, deterministic, fast. |

The constants are exported as `DEFAULT_FILL_TOLERANCE`,
`DEFAULT_FILL_CONNECTIVITY`, `DEFAULT_ALPHA_MASK_THRESHOLD`,
`DEFAULT_MAX_FILL_PIXELS`, `DEFAULT_FILL_LABEL`. The polish-pass
secondary defaults are exported as `DEFAULT_EDGE_EXPAND_TOLERANCE`,
`DEFAULT_LINE_GAP_DARK_THRESHOLD`, `DEFAULT_LINE_GAP_DARK_NEIGHBORS`,
`DEFAULT_SPECKLE_FILL_TOLERANCE`, `DEFAULT_SPECKLE_FILL_NEIGHBORS`.

## How the polish passes work

The strict tolerance fill is the foundation. The optional passes layer on
top of it in this order:

1. **Gap closing** (pre-pass). Identifies bright pixels mostly surrounded by
   dark neighbors and locks them off so the strict fill cannot leak through
   sub-pixel gaps in sketchy / pencil strokes. A pixel is "dark" when every
   RGB channel is below `darkThreshold`. Uses a per-pass snapshot of the
   lock state so freshly-locked pixels at low (x,y) don't cascade through
   bright regions in a single sweep.
2. **Strict fill.** Iterative scanline flood fill. Matches the seed pixel's
   color within `tolerance`. Honors `lockedPixels` from gap-closing.
3. **Edge expansion** (post-pass). Each pass dilates the existing fill by one
   pixel into adjacent pixels matching the original target under a forgiving
   secondary `tolerance`. Used to absorb the AA halo at line boundaries.
   Honors `lockedPixels`.
4. **Speckle cleanup** (post-pass). Absorbs unfilled pixels that have ≥
   `filledNeighbors` filled neighbors and a color within a forgiving
   `tolerance` of the target. Crucially **ignores** `lockedPixels` (being
   surrounded by fill is independent proof the lock was wrong) but still
   respects the user's `constraint` and the colour tolerance.

Each pass count is silently clamped to its `MAX_*_PASSES` cap so a
misbehaving host can't ask for `passes: 9999`.

## Mask behavior (`FillConstraint`)

```ts
type FillConstraint =
  | { kind: 'none' }
  | { kind: 'alpha-mask'; width; height; alpha: Uint8Array; threshold?: number }
  | { kind: 'binary-mask'; width; height; data: Uint8Array }
```

The constraint is the engine-side primitive that lets coloring-book hosts
implement "fill inside this region" without leaking host concepts into the
core. Other use cases include selection-aware paint and region-specific
recolor.

Strict rules:

- Mask dimensions **must exactly match** the document/layer dimensions.
  Mismatched masks produce `invalid_argument`.
- The seed pixel itself must pass the constraint. If it does not, fill
  returns a `blocked_by_constraint` no-op.
- Mask data is one byte per pixel laid out in row-major order
  (`alpha[y * width + x]`).

`speckleCleanup` ignores the line-gap lock but still respects the
user-supplied `constraint`.

## Tolerance

Per-channel byte-distance check. A pixel matches the target when **every
one** of (R, G, B, A) is within `tolerance` of the target. Faster than
Euclidean, deterministic across platforms, and avoids the case where one
channel changes drastically while Euclidean distance still passes.

## Algorithm internals

Iterative scanline flood fill backed by typed arrays:

- Document-sized `Uint8Array` pixel buffer (RGBA8, mutated in place).
- `Uint8Array` visited buffer (one byte per pixel).
- `Int32Array` queue of flat pixel indexes (`y * width + x`), grown in
  8 KB chunks rather than reallocated per push.
- Never recurses, so call-stack overflow is impossible regardless of fill
  region size.

## Budget behavior (no partial polish)

The strict fill runs on a working copy. If it would exceed `maxPixels`, the
algorithm returns `max_pixels_exceeded` and the engine wrapper maps that to
`budget_exceeded` — nothing is committed.

**Polish passes have the same contract.** If applying every collected
candidate in an edge-expansion or speckle-cleanup pass would push the
running total past `maxPixels`, the algorithm aborts with
`max_pixels_exceeded`. The previously-applied strict fill on the working
copy is discarded too — the engine never partially commits a polish pass.

If a host wants a polish-tolerant fill, the simplest move is to pass a
larger `maxPixels`.

## Undo / redo

A fill produces exactly one `paint_raster_tile_delta` history entry covering
the affected `TILE_SIZE × TILE_SIZE` tiles within the dirty bounds. Undo
restores the captured BEFORE pixels for those tiles; redo restores the AFTER
pixels.

## Renderer contract

The fill uses the existing tile-based renderer methods:

- `readLayerTile(layerId, tileX, tileY, tileSize)` — capture BEFORE pixels.
- `writeLayerTile(layerId, tileX, tileY, tileSize, pixels)` — commit AFTER
  pixels.

Tiles are returned in OpenGL FBO (y-up) order; the engine re-orients to
document space before running the algorithm and back to FBO order before
writing each affected tile.

No new renderer surface is required. Engines that swap in alternative
renderers (canvas2d, software) only need to satisfy these existing methods.

## Demo

The demo exposes a "⬢ Bucket" button next to Draw / Erase. Selecting it
intercepts the next pointerdown on the stage canvas, converts to document
space, and calls `engine.fillAtPoint` with the active palette color and
`FILL_PRESET_SKETCHY_LINE`. Selecting Draw or Erase exits bucket mode.

## Coloring-page hosts

Pair `FILL_PRESET_COLORING_PAGE` with an `alpha-mask` constraint at
`COLORING_PAGE_ALPHA_MASK_THRESHOLD`:

```ts
engine.fillAtPoint({
  ...FILL_PRESET_COLORING_PAGE,
  point, paint,
  constraint: {
    kind: 'alpha-mask',
    width, height,
    alpha,
    threshold: COLORING_PAGE_ALPHA_MASK_THRESHOLD,
  },
})
```

## Gradient paint sources

`PaintSource` accepts four kinds:

```ts
type PaintSource =
  | { kind: 'solid'; color: ColorRGBA }
  | { kind: 'linear-gradient';
      from: DocumentPoint; to: DocumentPoint;
      stops: readonly GradientStop[];
      colorSpace?: 'srgb' | 'linear-rgb';
      repeat?: 'clamp' | 'repeat' | 'mirror' }
  | { kind: 'radial-gradient';
      center: DocumentPoint; radius: number;
      stops: readonly GradientStop[];
      colorSpace?: 'srgb' | 'linear-rgb';
      repeat?: 'clamp' | 'repeat' | 'mirror' }
  | { kind: 'rainbow-gradient';
      from: DocumentPoint; to: DocumentPoint;
      alpha?: number;
      repeat?: 'clamp' | 'repeat' | 'mirror' }
```

Defaults: `colorSpace = 'srgb'`, `repeat = 'clamp'`, rainbow `alpha = 1`.

### Coordinate semantics

Gradient coordinates are **document-space**. A linear gradient from
`{ x: 0, y: 0 }` to `{ x: width, y: 0 }` covers the entire document;
filling a small region samples the same continuous gradient. Reusing
the same `PaintSource` across multiple `fillAtPoint` / `fillRegion`
calls gives you one continuous gradient across regions.

If you want a region-local look, derive `from` / `to` / `center` from
the region's bounding box before passing the source in. The demo's
"Coloring Page Region Test" panel does exactly this — it lives in the
demo, not the engine, because region-local convenience must not leak
into core fill semantics.

### Stop rules

- Linear and radial gradients require **at least 2 stops**.
- Stop offsets are clamped to `[0, 1]`.
- Stops are sorted ascending by offset (stable; equal offsets preserve
  insertion order).
- At an exact-offset duplicate, the **last** stop wins. (`offset: 0.5`
  duplicates: stops `[(0.5, RED), (0.5, BLUE)]` produce BLUE at exactly
  `t = 0.5`.)
- Color channels are clamped to `[0, 1]`.

### Repeat modes

- `clamp` (default): `t` is clamped to `[0, 1]`.
- `repeat`: `t = t - floor(t)` — saw-tooth wrap.
- `mirror`: ping-pong: `0 → 1 → 0 → 1 → …`.

### Color spaces

- `srgb` (default): straight-line interpolation in sRGB. Intuitive,
  fast, and matches what the eye sees on a screen for most palettes.
- `linear-rgb`: convert to linear RGB, interpolate, convert back. Avoids
  the muddy mid-tones you get when interpolating saturated colors in
  sRGB. Alpha always interpolates linearly (it represents coverage).

### Validation

The same validation applies to every variant via `resolvePaintSource`:

- Coordinates must be finite.
- Linear / rainbow `from` and `to` must not be identical (zero-length
  rejects with `invalid_argument`).
- Radial `radius` must be finite and `> 0`.
- Stops length `>= 2`; offsets and color channels must be finite.
- Unknown kinds reject with `invalid_argument`.

### Performance

Validation + stop sorting happens **once per fill operation**. Per-pixel
sampling reuses the resolved value — no re-sorting, no re-validation
inside the hot loop.

The fill algorithm takes an optional `paintSampler` callback. Solid
fills omit it and write a constant color; gradient fills install a
sampler that reads the resolved paint at the pixel's document-space
coordinate (centered on the pixel, `(x + 0.5, y + 0.5)`).

### Masks, constraints, history

Gradient fills behave **exactly like solid fills** with respect to:

- `FillConstraint` masks (mask-inline, mask-ref, alpha-lock, regions).
- Locked layers (rejected with `blocked`).
- Active stroke blocking (rejected with `blocked`).
- `maxPixels` budget enforcement (no partial commits).
- History — a single `paint_raster_tile_delta` entry per fill, with
  BEFORE/AFTER tiles. Undo and redo restore exactly the gradient pixels
  the original fill produced (sampling is deterministic).

### No-op suppression

Gradient fills do not use the cheap seed-color no-op short-circuit
(`replacement_matches_target`) that solid fills run before flooding,
because a seed sample cannot represent every pixel of a gradient.
Instead the engine suppresses no-op history *after* sampling:

- **`fillAtPoint`**: after the scanline fill mutates the working
  buffer, the engine compares each affected tile's BEFORE bytes to
  its AFTER bytes. If every affected tile is byte-identical, the
  renderer is **not written** and **no history entry is recorded** —
  the call returns `{ changedPixelCount: 0, bounds: null,
  skippedReason: 'replacement_matches_target' }`.
- **`fillRegion`**: the per-pixel write loop does a byte compare
  between the sampled gradient color and the existing pixel; if every
  region pixel already matches, `changedPixelCount` is `0`, the
  renderer is not written, and no history entry is recorded.

The post-fill tile equality check is gated on `paintSampler !==
undefined`, so solid fills keep their zero-overhead fast path.

### Runtime enum validation

`repeat` and `colorSpace` are validated at runtime, not just at the
type level. Plain JS / JSON callers that pass an unknown value
(`repeat: 'tile'`, `colorSpace: 'oklab'`) get an `invalid_argument`
result rather than a silent fallback to a default — silent fallback
would change interpolation semantics in ways the caller can't
notice.

### Coloring-page demo

The "Coloring Page Region Test" panel exposes:

- **Color A** / **Color B** pickers.
- **Fill Style**: Solid, Linear gradient, Radial gradient, Rainbow,
  Dots, Stripes, Checker, Stars, Paper grain, Image texture.
- **Direction** (linear / rainbow): vertical, horizontal, diagonal.
- **Scope**: Region bounds (default — gradient / pattern fits inside
  the tapped region's bounding box) or Whole document (continuous
  across all regions).
- **Pattern size / spacing / angle / opacity** (procedural patterns).
- **Texture image upload** (image-pattern): host-side decode → RGBA8
  → `engine.registerPaintImage`. The registered id is referenced
  from an `image-pattern` PaintSource on every subsequent fill.

This works in both fill modes:

- **Expanded mask / no-halo fill**: gradient or pattern extends under
  the black outline so paint tucks against the line — no white halo.
- **Strict region fill**: gradient or pattern is clamped to the exact
  region pixels; the outline is preserved.

Strokes inside the selected region can now also use the full
`PaintSource` library — gradients, dots, stripes, checker, stars,
paper grain, and uploaded image textures — through PR 50's
`StrokeInvocation.paint` field combined with the same expanded
no-halo region mask used for tap-fill. See
`docs/paint-source-strokes.md` *"Selected-region brush lock"* for
the full integration. The masks are identical; only the source of
coverage changes (fill algorithm vs. brush stamps).

## Pattern and image paint sources

Beyond solid + gradient, `PaintSource` accepts two more variants:

```ts
type PaintSource =
  | …
  | { kind: 'procedural-pattern';
      pattern: 'dots' | 'stripes' | 'checker' | 'stars' | 'paper-grain';
      foreground: ColorRGBA;
      background?: ColorRGBA;
      size?: number; spacing?: number; angle?: number;
      opacity?: number;
      transform?: PaintTransform;
      repeat?: 'repeat' | 'mirror' | 'clamp' }
  | { kind: 'image-pattern';
      imageId: PaintImageAssetId;
      opacity?: number;
      tint?: ColorRGBA;
      colorMode?: 'replace';
      transform?: PaintTransform;
      repeat?: 'repeat' | 'mirror' | 'clamp' }
```

`PaintTransform`:

```ts
type PaintTransform = {
  translateX?: number; translateY?: number;
  scaleX?: number; scaleY?: number;
  rotation?: number;  // radians
}
```

Defaults applied at resolve time:

- `repeat = 'repeat'` (gradients default to `'clamp'`; patterns
  naturally tile, so the default flips).
- `colorMode = 'replace'`.
- `opacity = 1`.
- `transform` = identity.
- `background = null` (transparent) for procedural patterns when
  omitted.
- Procedural `size` defaults differ by pattern (4 for dots / stars,
  8 for stripes / checker), `spacing = 16`, `angle = 0`.

### Paint image asset registry

Image-pattern sources do not carry pixel buffers inline. Instead the
engine exposes a small registry:

```ts
engine.registerPaintImage({ source: { kind: 'rgba8', width, height, data }, name? })
  → EngineResult<{ imageId }>
engine.releasePaintImage(imageId)
engine.getPaintImageInfo(imageId)
engine.listPaintImages()
engine.getPaintImage(imageId)  // defensive copy of `data`
```

Validation: `width` / `height` must be finite positive integers;
`data.length === width * height * 4`. The registry copies `data` on
register so caller mutation does not bleed through.

**Public access is defensive.** Both `engine.getPaintImage(id)` and
`PaintImageRegistry.get(id)` (when host code constructs a registry
directly) return a fresh `Uint8Array` copy of the pixels — mutating
the returned buffer cannot affect future fills. `getPaintImageInfo`
and `listPaintImages` only expose metadata (no pixel buffer).

**Engine-internal sampling is zero-copy.** The paint source resolver
uses an internal `PaintImageRegistry.getForSampling(id)` accessor
that returns the registry-owned `Uint8Array` directly so per-pixel
sampling does not pay a buffer copy on every fill. That accessor is
documented `@internal` and is intentionally NOT routed through the
`DrawingEngine` API. Host code should only ever call the defensive
public accessors above.

**Lifecycle**: paint images are runtime-only in v1. The registry is
cleared every time the active document changes (create / close /
importRich) and on `engine.dispose`. Hosts re-register on document
load. This mirrors the mask-asset and region-map lifecycles
documented in `docs/constraints.md` and `docs/region-maps.md`.

### Coordinate flow

Document point → inverse paint transform → pattern-local coordinate
→ wrap with `repeat` → sample pattern / image → apply opacity / tint.

The transform composition order is **scale → rotate → translate**;
the sampler inverts that on the way back. Rotation is in **radians**.

`scaleX`, `scaleY` cannot be zero (or near zero — there's a 1e-6
epsilon). Tiny / NaN values reject with `invalid_argument`.

### Repeat modes

- `repeat` (default): sawtooth wrap, `i mod size`.
- `mirror`: ping-pong over `2 * size`.
- `clamp`: hold the edge pixel for out-of-range inputs.

Procedural cells use the same wrapping for the local cell coordinate;
patterns therefore look continuous across tile boundaries with
`repeat`, mirrored with `mirror`, and snapped at the cell edge with
`clamp`.

### Procedural patterns

| Pattern        | `size` is …                    | `spacing` is …                   |
| -------------- | ------------------------------ | -------------------------------- |
| `dots`         | dot **radius** (px)            | tile period (px) — one dot/tile  |
| `stripes`      | filled stripe width (px)       | stripe period (px)               |
| `checker`      | square **edge** length (px)    | (ignored — uses `size`)          |
| `stars`        | star arm half-size (px)        | tile period (px) — one star/tile |
| `paper-grain`  | (ignored — per-pixel noise)    | (ignored)                        |

`paper-grain` uses a deterministic 2D hash of the floored local
coordinates; the same point always yields the same noise byte, so
the grain survives undo / redo / re-fill byte-identically.

### Image sampling

v1 samples textures with **nearest-neighbor** lookup. Pixel-art
textures stay crisp; antialiasing surprises don't appear at fill
boundaries; output is byte-identical across runs. Bilinear filtering
is intentionally deferred.

### Color mode + tint

`colorMode = 'replace'` (the only v1 mode):

- The sampled image color is used directly.
- If `tint` is set, the sampled RGBA is **multiplied** by the tint
  RGBA. This is sufficient for the common "tint a grayscale texture"
  use case.
- `colorMode = 'tint'` is reserved for a future PR and rejects with
  `invalid_argument` so callers don't silently get `replace`
  semantics.

### Opacity

`opacity` is a final alpha multiplier applied after color mode and
tint. Procedural patterns also clamp the result to `[0, 1]` so a
caller passing `foreground.a = 1` and `opacity = 0.5` reliably
produces half-alpha pixels.

For procedural patterns, an omitted `background` collapses to
**transparent black** (`{0, 0, 0, 0}`) so dots / stripes / checker
have see-through gaps. Pass an explicit `background` for an opaque
two-color pattern.

### Masks, constraints, history, budget — same as solid / gradient

Pattern and image-pattern fills behave **exactly like gradient fills**
with respect to:

- `FillConstraint` masks (mask-inline, mask-ref, alpha-lock, regions).
- Locked layers and active-stroke blocking (`blocked`).
- `maxPixels` budget enforcement (no partial commits — the working
  copy is discarded if the budget is exceeded).
- History — a single `paint_raster_tile_delta` entry per fill, with
  BEFORE/AFTER tiles. Sampling is deterministic, so undo / redo
  restores byte-identical pixels.
- No-op suppression: the post-fill tile-equality check (for
  `fillAtPoint`) and per-pixel identity-skip (for `fillRegion`)
  apply equally to pattern fills. Re-applying the same pattern
  produces no second history entry.

No blend modes are added in this PR — sampled colors are written
straight to RGBA8 via the existing `sampledColorToBytes` path.

### Runtime enum validation

Every enum (`pattern`, `repeat`, `colorMode`) is validated at
runtime, not just at the type level. Plain JS / JSON callers that
pass an unknown value get an `invalid_argument` result rather than
a silent fallback. Same rationale as the gradient enums above.

## Relationship to PaintSource strokes

Fills and strokes share one model:

```
area mask × PaintSource → pixels
```

* **Fills** generate the area mask from a fill algorithm
  (`fillAtPoint`, `fillRegion`) and write the masked PaintSource
  samples directly into the layer.
* **Strokes** generate the area mask from a brush coverage
  rasterizer (the brush touches the canvas, see
  [`docs/paint-source-strokes.md`](./paint-source-strokes.md)) and
  follow the same masked-source compositing rule.

Solid color is the simplest PaintSource, `{ kind: 'solid', color }`.
The same `PaintSource` types feed both APIs unchanged.

The existing solid-color **stroke** path (no `paint` field) keeps the
optimized stamp renderer it already had — full brush texture, custom
shape, watercolor wet-sim, blend modes, and shader effects. The
PaintSource stroke path is the new opt-in route for sources that
need deterministic per-pixel sampling through brush coverage. See
[`docs/paint-source-strokes.md`](./paint-source-strokes.md) for
details.

## Known v1 limitations

- No region-map object / magic-wand-style selection UI.
- No automatic line-art detection.
- Mask dimensions must exactly match the document dimensions.
- Eight-way is opt-in, not the default.
- Targets raster-editable layers (`paint_raster` and `material_raster`).
  Group and `live_fx` layers are rejected.
- On wet `material_raster` (watercolor) layers, fill writes to the RGBA8
  substrate. While the wet-sim's display texture is overlaid, the fill is
  not visible until the wet stroke dry-bakes back into the substrate.
