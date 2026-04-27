# Fill Operations

Bucket fill is a first-class **engine primitive** — not a brush, not a UI hack
in the demo, not a coloring-book-only feature in a host app. It produces
exactly one undoable history entry, runs on the same renderer contracts as
strokes, and ships with a deterministic, recursion-free algorithm.

This document covers v1: solid bucket fill with optional region constraints.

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
  paint: PaintSource          // v1: { kind: 'solid', color: ColorRGBA }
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

`PaintSource` is a discriminated union so future `gradient`, `pattern`, or
`rainbow` sources fit without rewriting the API.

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

## Known v1 limitations

- Solid color only (gradient / pattern / rainbow are designed-in but not
  implemented).
- No region-map object / magic-wand-style selection UI.
- No automatic line-art detection.
- Mask dimensions must exactly match the document dimensions.
- Eight-way is opt-in, not the default.
- Targets raster-editable layers (`paint_raster` and `material_raster`).
  Group and `live_fx` layers are rejected.
- On wet `material_raster` (watercolor) layers, fill writes to the RGBA8
  substrate. While the wet-sim's display texture is overlaid, the fill is
  not visible until the wet stroke dry-bakes back into the substrate.
