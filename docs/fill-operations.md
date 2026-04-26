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

## Public API

```ts
type FillAtPointInput = {
  layerId?: LayerId            // defaults to active layer
  point: DocumentPoint         // floored to integer pixel coordinates
  paint: PaintSource           // v1: { kind: 'solid', color: ColorRGBA }
  tolerance?: number           // 0..255 byte tolerance, default 24
  connectivity?: 'four-way' | 'eight-way'  // default 'four-way'
  constraint?: FillConstraint  // default { kind: 'none' }
  maxPixels?: number           // default 4096 * 4096
  label?: string               // history label, default 'Bucket fill'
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

`PaintSource` is intentionally a discriminated union so `gradient`, `pattern`,
or `rainbow` sources can be added without rewriting the API.

## Defaults

| Setting | Default | Why |
|---|---:|---|
| `tolerance` | `24` | Conservative-ish balance — won't leak through normal AA line art, forgiving enough for ordinary canvas/WebGL edge pixels. |
| `connectivity` | `'four-way'` | Safer for coloring-book boundaries. Eight-way can leak diagonally. |
| Alpha-mask threshold | `128` | Pixels at ≥50% mask opacity are fillable. |
| `maxPixels` | `4096 × 4096` | Safety guard against accidental browser lockups. |
| Coordinate rounding | `Math.floor` | Predictable canvas pixel addressing. |
| Color match | Max-channel byte distance | Easy to reason about, deterministic, fast. |

The constants are exported from `@drawtopia/engine-core` as
`DEFAULT_FILL_TOLERANCE`, `DEFAULT_FILL_CONNECTIVITY`,
`DEFAULT_ALPHA_MASK_THRESHOLD`, `DEFAULT_MAX_FILL_PIXELS`,
`DEFAULT_FILL_LABEL`.

### Recommended host-side preset for coloring pages

```ts
const COLORING_PAGE_FILL = {
  tolerance: 18,         // stricter, won't leak through AA black ink
  connectivity: 'four-way' as const,
  // alpha-mask threshold raised to 160 in the FillConstraint
}
```

These values keep fill snug inside printed line art. Hosts in coloring-book
mode should pass them on every `fillAtPoint` call.

### Recommended general-drawing preset

```ts
const GENERAL_FILL = {
  tolerance: 24,
  connectivity: 'four-way' as const,
  // alpha-mask threshold 128 (engine default) when a mask is supplied
}
```

### Future "magic / forgiving" preset (NOT v1)

```ts
const FORGIVING_FILL = {
  tolerance: 40,
  connectivity: 'eight-way' as const,
  // alpha-mask threshold 96
}
```

Reserved for a future toddler / magic-fill mode. Not the v1 default because
eight-way and high tolerance leak through tight regions.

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

Strict rules in v1:

- Mask dimensions **must exactly match** the document/layer dimensions.
  Mismatched masks produce `invalid_argument` — the engine never silently
  scales, crops, or guesses.
- The seed pixel itself must pass the constraint. If it does not, fill returns
  a `blocked_by_constraint` no-op.
- Mask data uses one byte per pixel laid out in row-major order
  (`alpha[y * width + x]`).

## Line-gap closure (sketchy / pencil strokes)

A sketchy or pencil brush leaves bright dots inside its strokes — the
brush spacing pattern produces 1–2 px gaps where pixels are bright
instead of dark. To strict tolerance these look like fillable interior,
so fill leaks straight through and floods the whole layer.

The optional `lineGapClose` pre-pass identifies bright pixels that are
mostly surrounded by dark neighbors and locks them off so fill treats
them as line, not as fillable area:

```ts
engine.fillAtPoint({
  point, paint,
  lineGapClose: 1,                 // 0 default; 1 closes 1-px gaps; 2+ chains
  lineGapDarkThreshold: 128,       // pixel < this on every channel = "line"
})
```

Heuristic: a pixel is "dark" when every RGB channel is below
`lineGapDarkThreshold` (default 128 ≈ 50% gray). A bright pixel is
locked when at least 4 of its 8 cardinal+diagonal neighbors are dark
(or already-locked from a prior pass). The threshold of 4/8 catches
single bright dots and short 1–2 px streaks inside a line without
locking AA-halo pixels at the boundary (those typically only have 2–3
dark neighbors).

`passes >= 2` chains the heuristic through already-locked pixels, which
closes wider 2-pixel-thick gaps in the same line.

The demo passes `lineGapClose: 1` so pencil strokes don't leak. Pure
ink artwork (no spacing gaps) doesn't need it.

## Speckle-fill (recovering trapped specks)

Even with `lineGapClose` and `edgeExpand` running, a few stray bright
specks can survive — typically pixels at inside corners of the line
where `lineGapClose` happens to count ≥4 dark neighbors and locks the
pixel even though it ends up sitting fully inside the filled region.
Edge-expand respects the lock, so it can't recover them.

The optional `speckleFill` post-pass handles exactly that case:

```ts
engine.fillAtPoint({
  point, paint,
  speckleFill: 1,                   // 0 default; 1 catches almost everything
  speckleFillTolerance: 160,        // default; wider than edge-expand
  speckleFillNeighbors: 5,          // default; out of 8
})
```

The pass walks the dirty bounds and absorbs any unfilled pixel with at
least `speckleFillNeighbors` filled neighbors **and** a color within
`speckleFillTolerance` of the target. It deliberately **ignores**
`lockedPixels` — being surrounded by fill is independent proof that
the line-gap lock was a false positive. The user's `constraint` and
the color tolerance still apply, so the line itself can't be eaten
even if it happens to sit between filled regions.

The demo passes `speckleFill: 1`. Pure ink artwork without the
sketchy-line specks problem doesn't need it.

## Edge expansion (anti-aliased halo)

Strict tolerance against an anti-aliased boundary leaves a 1–3 px halo of
unfilled pixels whose color sits between the interior and the line. Two
ways to deal with it:

1. Raise the primary tolerance (`tolerance: 40` for forgiving fills) — eats
   the halo but risks leaking through thin lines.
2. Use the optional `edgeExpand` post-pass — runs N additional 1-px
   dilation passes after the strict fill, absorbing adjacent pixels whose
   color matches the original target under a *forgiving secondary*
   tolerance. Primary tolerance stays strict so thin lines are still safe.

```ts
engine.fillAtPoint({
  point, paint,
  edgeExpand: 1,                // 0 (default), or 1–2 for AA artwork
  edgeExpandTolerance: 96,      // default; higher = eats more halo
})
```

Defaults: `edgeExpand=0` (preserves spec semantics — strict tolerance
only). The exported constant `DEFAULT_EDGE_EXPAND_TOLERANCE` is `96`,
wide enough to absorb a typical AA gradient (pixels brighter than ~38%
gray when filling against pure white) but far enough from dark line
colors that ink stays untouched. Each pass only dilates pixels adjacent
to the existing fill, and the algorithm stops early when a pass collects
no new boundary matches. The `constraint` mask is honored during
expansion just like during the main fill, and `maxPixels` clamps
gracefully (further expansion stops, no failure) rather than aborting.

The demo passes `edgeExpand: 1` so taps look clean against anti-aliased
ink.

## Tolerance

Tolerance is a per-channel byte-distance check. A pixel matches the target
when **every one** of (R, G, B, A) is within `tolerance` of the target. This
is intentionally simpler than Euclidean distance:

- Faster (no multiply / sqrt).
- Deterministic across platforms.
- Avoids the case where one channel changes drastically while Euclidean
  distance still passes (e.g. a thin red line on a green field).

## Algorithm

Iterative scanline flood fill backed by typed arrays:

1. Floor the seed point and bounds-check it.
2. Match the seed pixel against the target color (the seed pixel itself).
3. For each seed in the queue, expand left/right across the row while
   pixels match the target *and* pass the constraint. Fill that horizontal
   run.
4. Scan the row above and below the run; push every previously-unvisited
   matching pixel as a new seed.
5. (Eight-way only) push the four diagonal corners of the run.
6. Continue until the queue is empty or `maxPixels` is exceeded.

Memory is managed via:

- `Uint8Array` document-sized pixel buffer (RGBA8, in-place mutated).
- `Uint8Array` visited buffer (one byte per pixel).
- `Int32Array` queue of flat pixel indexes (`y * width + x`), grown in
  8 KB chunks rather than reallocated per push.

The algorithm never recurses, so call-stack overflow is impossible
regardless of fill region size.

## Undo / redo

A fill produces exactly one `paint_raster_tile_delta` history entry covering
the affected `TILE_SIZE × TILE_SIZE` tiles within the dirty bounds. Undo
restores the captured BEFORE pixels for those tiles; redo restores the AFTER
pixels. The fill never:

- snapshots the entire document,
- touches tiles outside the dirty bounds,
- creates more than one history entry per call,
- partially commits on failure (the algorithm runs on a working copy and is
  only written through to the renderer if the operation succeeds).

## Blocking rules

`fillAtPoint` returns a structured failure when:

- No document is open.
- The target layer is missing.
- The target layer is locked.
- The target layer is not `paint_raster` or `material_raster`. (Group and
  live_fx layers are rejected.) On a `material_raster` watercolor layer
  fill writes to the RGBA8 substrate; if a wet stroke is currently
  composited via the wet-sim's display texture, the fill becomes visible
  again only once that wet activity is dry-baked into the substrate.
- A stroke session is currently active.
- The seed coordinates are NaN / non-finite or outside the document.
- The mask dimensions do not match the document.
- The paint source is not `solid` (v1 limitation).
- `maxPixels` would be exceeded.

Replacement-matches-target, no-matching-pixels, and blocked-by-constraint
return success with `changedPixelCount: 0` and a `skippedReason`. They do
not record history.

## Renderer contract

The fill uses the existing tile-based renderer methods:

- `readLayerTile(layerId, tileX, tileY, tileSize)` — capture BEFORE pixels.
- `writeLayerTile(layerId, tileX, tileY, tileSize, pixels)` — commit AFTER
  pixels.

No new renderer surface is required. Engines that swap in alternative
renderers (canvas2d, software) only need to satisfy these existing methods.

## Demo

The demo exposes a "⬢ Bucket" button next to Draw / Erase. Selecting it
intercepts the next pointerdown on the stage canvas, converts to document
space, and calls `engine.fillAtPoint` with the active palette color and
engine defaults. Selecting Draw or Erase exits bucket mode.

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
