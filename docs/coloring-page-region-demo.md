# Coloring Page Region Test (Demo)

This is a **demo / test harness**, not a final coloring-book product UI.
It exercises the engine's runtime primitives — region maps
(`docs/region-maps.md`), raster mask assets (`docs/constraints.md`),
and bucket fill (`docs/fill-operations.md`) — against an arbitrary
black-and-white coloring-page image so the "no white halo, no modified
line art" behavior can be validated visually.

> **Important**: the uploaded line art is never modified. The visible
> black outline image is rendered unchanged on top of the engine
> canvas. The hidden fill mask is dilated under the outline so paint
> tucks slightly beneath the line — that is what eliminates the white
> halo, not any change to the line art image.

---

## Pipeline

```
uploaded line-art image
        ↓
  alpha + luminance threshold
        ↓
  union-find connected-component labeling
        ↓
  ColoringPageRegionData
   ├─ regionMapData: Uint16Array (0 = line, 1..N = colorable)
   ├─ regionBounds
   └─ lineMask
        ↓
  engine.registerRegionMap({ kind: 'uint16-region-map', ... })
        ↓
  on user tap:
    region = engine.getRegionIdAtPoint({ regionMapId, point })
       OR  findNearestRegion(...) if tap landed on a line
    expanded = buildExpandedRegionMask({ regionData, regionId, dilationRadius: 2 })
    engine.registerRasterMask({ kind: 'binary-mask', data: expanded })
    engine.fillAtPoint({ point, paint, constraint: { kind: 'mask-ref', ... } })
        ↓
  unmodified line art rendered on top
```

The "coloring book" concept lives entirely in the demo. The engine's
public API only knows about region maps, region ids, mask assets, and
raster constraints.

---

## Files

| File | Purpose |
| ---- | ------- |
| `apps/demo/src/coloring-page/coloring-page-region-detection.ts` | Pure RGBA → region map (CCL via union-find) |
| `apps/demo/src/coloring-page/coloring-page-region-preprocessor.ts` | Browser-side image decode + sample-page generator |
| `apps/demo/src/coloring-page/coloring-page-mask.ts` | Boundary-aware dilation, nearest-region search, representative pixel |
| `apps/demo/src/coloring-page/coloring-page-cache.ts` | Bounded LRU cache for expanded masks |
| `apps/demo/src/ui/coloring-page-region-test.ts` | Panel wiring (isolated engine, tap-to-fill, debug overlays) |
| `apps/demo/src/ui/coloring-page-region-test.css` | Panel layout styles |
| `apps/demo/src/coloring-page/*.test.ts` | Vitest tests |

---

## Drawtopia-derived defaults

```ts
export const COLORING_PAGE_REGION_DEFAULTS = {
  alphaThreshold: 80,        // pixel counts as "line" if alpha >= this
  darkThreshold: 180,        // …and luminance <= this (Rec. 709 mix)
  maskDilationRadius: 2,     // hidden fill mask grows under the line by 2 px
  nearestRegionMaxRadius: 20, // taps on black lines resolve to nearest region within 20 px
  maxCachedMasks: 8,         // expanded-mask LRU cache capacity
  imageSmoothingEnabled: false, // no smoothing on read or scale paths
  connectivity: 'eight-way', // CCL keeps tight diagonal corners as one region
} as const
```

---

## How the dilation stays boundary-aware

`buildExpandedRegionMask` is two passes plus a gate:

1. **Base mask** — `1` where `regionMapData[i] === regionId`, else `0`.
2. **Separable Chebyshev dilation** — horizontal max-filter, then
   vertical max-filter, both with the same radius. This produces a
   square dilation kernel without paying the `O(radius²)` cost of a
   naive 2D walk.
3. **Boundary-aware gate** — for every pixel that survived dilation,
   keep it only if the underlying region map cell is `0` (line) or
   `regionId` (same region). A pixel sitting on a *different* positive
   region is rejected.

The gate is what stops paint from leaking into a neighboring region
even when the line between them is thinner than the dilation radius.
Line pixels themselves are allowed to receive paint — that is the
behavior we want. The visible black outline on the overlay is drawn
on top of those pixels, so the user sees black, not paint.

---

## How the line art stays unchanged (and lets paint show through)

The panel layers three canvases at the same dimensions inside a single
stacking context:

```
+----------------------------------+
|  coloring-page-line-art          |  ← alpha-keyed view of the upload:
|  (pointer-events: none, on top)  |    dark outline opaque, white →
|                                  |    transparent so paint shows through
+----------------------------------+
|  coloring-page-debug             |  ← optional region/mask overlays
|  (pointer-events: none)          |
+----------------------------------+
|  coloring-page-stage             |  ← the engine canvas — paint goes here
|  (pointer events go here)        |
+----------------------------------+
```

The stage canvas is owned by an isolated `DrawingEngine` instance with
a single `paint_raster` layer; tap-to-fill and brush strokes write
into that layer. The line-art overlay does **not** draw the raw
uploaded image — that would render the white background opaque and
hide everything you painted. Instead, on load we call
`buildAlphaKeyedLineArtFromImage` to build a derived RGBA buffer
where:

- pure black (`luminance = 0`) → fully opaque black,
- pure white (`luminance = 255`) → fully transparent,
- anti-aliased grey edges → semi-transparent dark (preserves smooth
  edges without halos),
- any input alpha less than 255 is multiplied through (no
  double-keying for already-keyed PNGs).

The original RGB is preserved, so a coloring page printed in sepia or
dark grey keeps its color — only the white background becomes
see-through. The uploaded image data is never modified; this is a
fresh derived buffer drawn into the overlay with `putImageData` and
`imageSmoothingEnabled = false` so outline pixels stay crisp at any
zoom.

---

## How tap-to-fill works

1. Pointer event in the stage → document space using the canvas's
   `getBoundingClientRect`.
2. `engine.getRegionIdAtPoint({ regionMapId, point })`. If the result
   is `0`, fall back to `findNearestRegion` (default radius 20 px).
3. Build (or reuse from the LRU cache) an expanded binary mask for
   the resolved region id.
4. Register the mask with the engine via `registerRasterMask` and
   release any previously registered expanded-mask asset.
5. Find a representative pixel inside the strict region (the user's
   tap may have been on a black line, so we substitute the centroid
   of the region's bounding rect, snapped to a pixel that actually
   belongs to the region).
6. Call `engine.fillAtPoint` with that representative seed and
   `constraint: { kind: 'mask-ref', maskId }`. The flood fill is
   confined to the expanded mask, so it covers the region pixels plus
   the dilated boundary that tucks under the line.

---

## How brush-inside-region works

The same expanded mask is used as a `mask-ref` constraint on stroke
ops. Selecting a region (tap) registers / refreshes the mask asset;
subsequent strokes attach the constraint and are clipped to the
expanded region. Pointer streaming through the demo's web input
adapter is *not* hooked up to the panel's isolated engine — see
"Known limitations" below.

---

## Region IDs

Engine convention: region id `0` is `REGION_NONE`. Generated
colorable regions are numbered `1..N` in scan order. We use
`Uint16RegionMapSource` rather than `Uint8RegionMapSource` so complex
pages with more than 255 regions don't immediately hit the format
ceiling.

---

## Performance guardrails

- Connected-component labeling is iterative union-find with path
  compression. No recursion, no per-pixel object allocation.
- Region maps are stored as a single `Uint16Array`; bounds are
  computed in a single pass over the labeled buffer.
- Expanded masks are generated on demand and cached in a bounded LRU
  (capacity 8). Cache keys include the region map's monotonic
  `version` stamp so a fresh preprocess invalidates stale masks.
- Image smoothing is disabled on the read pass (so anti-aliased
  fringes don't confuse the line/colorable threshold) and on the
  line-art overlay paint (so the visible image stays pixel-perfect).
- The expanded-mask asset registered with the engine is replaced
  (release + register) when the selected region or dilation radius
  changes, so the registry never holds more than one demo-side
  mask at a time.

---

## Tests

`apps/demo/src/coloring-page/coloring-page-region-detection.test.ts`
and `coloring-page-mask.test.ts` cover:

- connected regions are detected, line pixels remain region 0
- generated region ids start at 1 (engine convention)
- 8-way connectivity merges diagonal-only neighbors that 4-way splits
- per-region bounding rects
- monotonic `version` stamp per preprocess call
- defaults match Drawtopia's tuning
- dilation enters line pixels but never crosses into another positive region
- `findNearestRegion` returns 0 outside `maxRadius`, returns adjacent
  region when tapping a line, ignores NaN coordinates
- representative-pixel fallback returns a pixel actually inside the
  region
- LRU cache respects capacity and reorders on `get`
- cache keys include the region-map version stamp

Run them with:

```
pnpm --filter @drawtopia/engine-demo run test
```

---

## Known limitations

- Preprocessing runs on the main thread. Marked as future work for a
  Web Worker move; the function surfaces are designed so the worker
  hop only has to package typed-array buffers. Hosts should still
  show a loading state for very large images.
- Brush mode currently selects a region on tap; full pointer
  streaming through the demo's web input adapter is not wired into
  the panel's isolated engine. This keeps the panel scoped to the
  primitive validation use case.
- Region maps are runtime-only (matches engine v1). No persistent
  export/import yet.
- No automatic cleanup or merge UI for "bad" regions produced by
  noisy line art. Hosts can post-process `regionMapData` themselves
  if they want to merge tiny regions before registering.
- Complex pages can still produce many tiny regions if the line art
  has speckle. This is expected; the test harness exposes the alpha
  and dark thresholds so the user can re-preprocess with stricter
  values.
- This is not the final coloring-book UX. Selection state, color
  palette, and color memory are intentionally minimal — just enough
  to validate that the engine primitives produce the expected visual
  behavior.
