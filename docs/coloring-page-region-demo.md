# Coloring Page Region Test (Demo)

The demo ships **two distinct coloring-page surfaces** on the same
engine primitives. Test the right one for what you're trying to
verify:

| Surface | Role | When to use |
| ------- | ---- | ----------- |
| **Coloring Page tab** — *standalone test harness* (isolated engine, file: `apps/demo/src/ui/coloring-page-region-test.ts`) | Debug / tuning harness. Owns its own engine, its own canvas, and exposes raw threshold / dilation / fill-mode knobs plus four debug overlays (region map, selected mask, expanded mask, line art). | Use this to **inspect the region pipeline**, dial in thresholds for an image, compare strict-region fills against expanded-mask fills, and visually verify the dilation isn't bleeding. |
| **Canvas tab** — *Coloring Page* toolbar group (host engine integration, file: `apps/demo/src/ui/coloring-page-mode.ts`) | Toolbar-integration test. Replaces the open document with one matched to the uploaded image, registers the region map with the **host** engine, and feeds the existing brush / eraser / bucket toolbar through region-aware constraints. | Use this to **actually paint** the image with the full toolset and verify that strokes / fills compose correctly with pan, zoom, undo/redo, history, and the rest of the host pipeline. |

If you're debugging "regions don't look right" or tuning thresholds,
go to the **Coloring Page tab**. If you're verifying that brushes and
bucket actually clip correctly under the live tools, go to the
**Canvas tab → Coloring Page** group.

Both surfaces share the pure preprocessing / mask / cache modules
under `apps/demo/src/coloring-page/`.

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
| `apps/demo/src/coloring-page/coloring-page-region-detection.ts` | Pure RGBA → region map (CCL via union-find), with optional progress/cancellation hooks |
| `apps/demo/src/coloring-page/coloring-page-region-preprocessor.ts` | Browser-side image decode + sample-page generator; routes detection through the worker by default |
| `apps/demo/src/coloring-page/coloring-page-region-worker.ts` | Web Worker entry point — runs detection off the main thread |
| `apps/demo/src/coloring-page/coloring-page-region-worker-client.ts` | Main-thread client that owns the worker, transfers buffers, and exposes a Promise-based API |
| `apps/demo/src/coloring-page/coloring-page-worker-protocol.ts` | Tagged-union message types shared by the worker and the client |
| `apps/demo/src/coloring-page/coloring-page-mask.ts` | Boundary-aware dilation, nearest-region search, representative pixel |
| `apps/demo/src/coloring-page/coloring-page-cache.ts` | Bounded LRU cache for expanded masks |
| `packages/core/src/regions/region-map-analysis.ts` | **Reusable** region-map stats: pixel counts, bounds, tiny / huge / edge flags |
| `packages/core/src/regions/region-map-cleanup.ts` | **Reusable** region-map cleanup primitives: tiny-region merge, renumber, line-noise / line-gap helpers, `cleanupRegionMap` orchestrator |
| `apps/demo/src/ui/coloring-page-region-test.ts` | Panel wiring (isolated engine, tap-to-fill, debug overlays, cleanup controls) |
| `apps/demo/src/ui/coloring-page-mode.ts` | Main-canvas integration: file picker, document swap, region-aware constraint provider |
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

## Strict region fill vs. expanded-mask fill

The standalone test panel exposes both paths through a **Fill mode**
toggle. They produce visibly different output, and which one you
want depends on whether you care about anti-alias halos:

| Fill mode | Engine call | Pixels written | Halo? |
| --------- | ----------- | -------------- | ----- |
| **Region fill (strict)** | `engine.fillRegion({ regionMapId, regionId, paint })` (or `fillRegionAtPoint`) | Only pixels where `regionMapData[i] === regionId`. Region 0 (line / no-region) and other positive regions are never written. Deterministic — no flood traversal, no tolerance, no seed. | Yes. Anti-aliased line edges typically classify as region 0, so the strict region stops one pixel short of the visible black, leaving a thin white halo against the outline. |
| **Expanded mask fill (no halo)** | `engine.fillAtPoint({ point, paint, constraint: { kind: 'mask-ref', maskId } })` against the dilated expanded mask | Strict region pixels **plus** the boundary pixels the dilation tucked under the line. Flood-fills inside the mask from a representative seed. | No (or far less). Paint tucks under the dark outline, so the visible black sits flush against the paint with no white seam. |

Why both exist:

- `fillRegion` is the deterministic engine primitive — it never
  touches a different region, never paints over the line, and is
  perfectly safe for "fill exactly this logical region." That's the
  right tool when you want guarantees.
- The expanded mask is a host-side composition: a binary mask asset
  built from the region map by boundary-aware dilation, then handed
  to `fillAtPoint` with `mask-ref`. The mask **does** include line
  pixels (region 0) inside the dilation radius — but only those near
  the target region, never inside a different positive region. That's
  the right tool when you want the visible "no halo" look.

Both paths leave the visible line-art image untouched. The line art
overlay is rendered on top with white pixels alpha-keyed to
transparent — outlines stay opaque, paint shows through everywhere
else. See "How the line art stays unchanged".

Brush strokes (and the toolbar bucket on the Canvas tab) always use
the expanded-mask path, because that's what users perceive as
"strokes that don't have a white border at the line."

## How tap-to-fill works

1. Pointer event in the stage → document space using the canvas's
   `getBoundingClientRect`.
2. `engine.getRegionIdAtPoint({ regionMapId, point })`. If the result
   is `0`, fall back to `findNearestRegion` (default radius 20 px).
3. Build the `PaintSource` from the panel's **Fill Style** controls
   (Color A / B, direction, scope) — see [Fill style](#fill-style)
   below.
4. Pick the path matching the panel's **Fill mode**:
   - **Region fill (strict)**: call `engine.fillRegion({ regionMapId,
     regionId, paint })`. No expanded mask; no flood traversal. Only
     strict region pixels change.
   - **Expanded mask fill (no halo)**: build / reuse the expanded
     binary mask, register it via `registerRasterMask`, find a
     representative pixel inside the strict region (the user's tap
     may have been on a black line, so we substitute the centroid of
     the region's bounding rect, snapped to a pixel that actually
     belongs to the region), and call `engine.fillAtPoint` with
     `constraint: { kind: 'mask-ref', maskId }`.

### Fill style

Both fill paths above accept any `PaintSource`. The panel exposes:

- **Solid** — uses Color A.
- **Linear gradient** — Color A → Color B along the chosen direction.
- **Radial gradient** — Color A at the center, Color B at the edge.
- **Rainbow gradient** — sweeps the hue spectrum along the direction.

The **Direction** select controls linear / rainbow gradients
(`vertical`, `horizontal`, `diagonal`). The **Scope** select picks
between **Region bounds** (gradient endpoints derived from the tapped
region's bounding box for a region-local look) and **Whole document**
(endpoints span the entire document so adjacent regions share one
continuous gradient).

The bound-derivation helper lives in `coloring-page-region-test.ts`,
not in core — engine fill behavior is identical regardless of where
the gradient endpoints come from. See `docs/fill-operations.md` for
the full `PaintSource` reference.

Gradient fills inherit every other fill behaviour: mask constraints,
region maps, locked layers, active-stroke blocking, `maxPixels`, and
deterministic undo/redo. The expanded-mask path keeps tucking paint
under the line, so gradients also avoid white halos.

---

## How brush-inside-region works

The panel translates `pointerdown` / `pointermove` / `pointerup`
directly into `engine.beginStroke` / `engine.appendInput` /
`engine.finalizeStroke` calls — the same path the main demo's web
input adapter uses, just without the multi-touch gesture / palm
rejection / smoothing pipeline (none of which are useful in a single-
pointer test harness).

On `pointerdown` in brush mode the panel:

1. resolves the region under the cursor (or via `findNearestRegion`
   if the press landed on a black line),
2. builds / reuses the expanded mask for that region,
3. registers it with the engine via `registerRasterMask` (releasing
   any previously-registered expanded mask),
4. calls `engine.beginStroke` with
   `constraint: { kind: 'mask-ref', maskId }` so every committed
   pixel is clipped to the expanded region,
5. captures the pointer so subsequent moves and ups arrive even when
   the cursor leaves the canvas.

`PointerEvent.getCoalescedEvents` is used to replay sub-frame samples
on browsers that batch input. Pen pressure is forwarded; mouse and
touch report `pressure = 0.5` so brush dynamics that scale on
pressure don't render zero-radius stamps.

The constraint is locked into the resolved stroke at `beginStroke`,
so even if the user subsequently selects a different region or
clears the page mid-stroke, the in-flight stroke keeps drawing into
the original region's expanded mask. Switching regions takes effect
on the next press.

---

## Main-canvas integration (`coloring-page-mode.ts`)

Click **Upload** or **Sample** in the **Coloring Page** toolbar group
on the Canvas tab to switch the host engine into coloring-page mode:

1. The current document is closed and a fresh one is opened sized to
   the loaded image.
2. A `paint_raster` layer is added and made active.
3. The region map is registered with the **host** engine (the same
   engine the toolbar's brushes / eraser / bucket already drive).
4. An alpha-keyed line-art `<canvas>` overlay is mounted next to the
   stage canvas, tracked through `viewport_changed` /
   `document_changed` events so it follows pan / zoom in lockstep.

A capture-phase `pointerdown` listener resolves the region under the
press point (or via `findNearestRegion` for taps on a black line),
ensures the expanded mask asset is registered, and caches the
resulting `{ kind: 'mask-ref', maskId }`. The existing tool wiring
reads this through a shared `resolveConstraint()` provider that
prefers coloring-page mode when active and falls back to the
mask-demo toggle otherwise.

Because the resolver runs in the **capture** phase, the next
`getStrokeConstraint()` call (made by the
`@drawtopia/engine-web` adapter in the bubble phase of the same
event) sees the freshly-resolved constraint. The same provider is
used by the bucket tool's `getConstraint()`. No tool needs to know
that coloring-page mode exists; they all keep using their existing
constraint hook.

If the press lands far from any region (no positive id within
`nearestRegionMaxRadius`), the resolver registers an all-zero binary
mask so the stroke is blocked outright — preventing accidental
strokes from painting over the line art.

Click **Exit** to leave coloring-page mode and restore a blank
default document.

## Region IDs

Engine convention: region id `0` is `REGION_NONE`. Generated
colorable regions are numbered `1..N` in scan order. We use
`Uint16RegionMapSource` rather than `Uint8RegionMapSource` so complex
pages with more than 255 regions don't immediately hit the format
ceiling.

---

## Workerized preprocessing

`preprocessColoringPageImage` is async. By default the connected-component
labeling step runs in a Web Worker so the main thread stays
responsive on large or complex coloring pages; the same call still
resolves to the same `ColoringPageRegionData` shape it always did.

```
main thread                                worker thread
-----------                                -------------
decode image → RGBA8 bytes  --transfer-->
                                            classify pixels
                                            union neighbors  → progress
                                            assign region ids
              <--transfer (regionMapData,
                            lineMask)---
register region map, build line-art overlay
```

What runs where in v1:

- **Image decode + canvas readback** still happen on the main thread.
  The output `Uint8Array` is then transferred into the worker, so we
  never copy the per-pixel RGBA bytes a second time.
- **Region detection** (`detectRegionsFromRGBA`) runs entirely inside
  the worker. The function accepts optional `DetectionRuntimeHooks`
  so the worker can poll `isCancelled` once per scanline and emit
  throttled `progress` messages.
- **Result** — the `regionMapData` `Uint16Array` and the `lineMask`
  `Uint8Array` are transferred back to the main thread instead of
  copied. `regionBounds` is small enough to ride through structured
  clone unchanged.
- **Expanded masks** are still generated lazily, on demand, on the
  main thread when the user actually taps a region. The worker
  doesn't allocate a mask per region.

Cancellation contract:

- Each preprocess call accepts an `AbortSignal`. Aborting it does
  three things, in order:
  1. Posts a best-effort `cancel` message to the worker. The worker
     can only act on this *before* the synchronous detection loop
     starts (or after it finishes); during the loop the worker's
     event queue is blocked and the message goes unread. The
     `cancel` protocol message therefore exists for forward
     compatibility (and to handle the small startup race) but is
     **not** the primary cancellation mechanism.
  2. Rejects the pending promise with `AbortError`.
  3. **Terminates the worker** and drops the reference, so the
     synchronous CPU loop is killed mid-flight and the next
     preprocess call spins a fresh worker. This is what makes
     cancellation actually free up the CPU.
- The UI panels (`coloring-page-region-test.ts`,
  `coloring-page-mode.ts`) hold an `AbortController` per load.
  Uploading another image, clicking Generate again, clicking Clear,
  exiting the mode, or disposing the panel all abort the in-flight
  job before starting (or finishing) anything.
- Late results from a superseded request are dropped on the main
  thread via a `loadSeq` guard, and the worker that produced them
  has already been terminated, so its message listener is gone.
- The main coloring-page mode keeps the host's existing document
  intact until preprocessing **succeeds**. A cancelled or failed
  preprocess never closes the open document.
- The synchronous fallback path checks `AbortSignal` at decode and
  via the `isCancelled` hook around each scanline, but it cannot be
  truly preempted while the loop is running on the main thread —
  that's the inherent tradeoff of running detection inline. Hosts
  that need true cancellation must keep the worker available.

Progress display:

- The synthetic `decode` phase fires once before the worker starts.
- The worker emits `classify`, `union`, and `assign` phases at most
  ~30 Hz so the postMessage queue stays quiet on small images.
- Both UI surfaces format progress through `formatPreprocessProgress`,
  which yields strings like `Classifying pixels… 42%` /
  `Connecting regions… 75%` / `Assigning region ids… 90%` /
  `Loaded 1200×900 · 37 regions · 84.2 ms`.

Fallback:

- If `new Worker(...)` throws (locked-down browsers, jsdom test
  envs, certain `file://` setups), the client logs a single warning
  and routes detection through the in-process synchronous path. The
  resulting `ColoringPageRegionData` is byte-for-byte identical to
  the worker path. `useWorker: false` forces the same path
  explicitly — useful for tests and for debugging the algorithm.
- The synchronous path still observes `AbortSignal` at decode and
  via the cancellation hook inside detection, so callers see the
  same `AbortError` semantics regardless of which path runs.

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

`packages/core/test/regions/region-map-cleanup.test.ts` covers the
reusable cleanup primitives:

- region stats (counts, bounds, tiny / huge / edge flags, sorted by id)
- sequential first-seen renumbering with region 0 preserved
- tiny-region merge into a nearby larger region; deterministic
  tie-break (larger pixel count, lower region id)
- `mergeTinyRegions` never merges into region 0, never points one
  tiny at another (which would form a cycle and silently swap
  pixels), and skips tinies above `maxAutoMergeRegionPixels`
- `cleanupRegionMap` does not mutate input, recomputes bounds + stats,
  and reports merged / removed counts
- `removeIsolatedLineNoise` removes dust pixels and (with the default
  `maxLineNeighbors=1`) dangling endpoints; preserves real lines
- `closeTinyLineGaps` closes 1-px gaps and leaves wide openings open

Run them with:

```
pnpm --filter @drawtopia/engine-demo run test
```

---

## Region cleanup / repair

Real-world uploaded coloring pages often produce noisy region maps —
dust speckles, tiny accidental islands at line crossings, dangling
1-pixel barbs from anti-aliased outlines, and the occasional huge
background region produced by a broken outline. The Coloring Page
tab exposes a **Region Cleanup** panel for inspecting and repairing
these issues *before* tap-fill / brush-inside-region run against the
map.

### Engine vs. demo split

The cleanup **algorithms** live in `@drawtopia/engine-core` so any
host project can reuse them without depending on the demo:

```ts
import {
  analyzeRegionMap,
  cleanupRegionMap,
  mergeTinyRegions,
  renumberRegions,
  removeIsolatedLineNoise,
  closeTinyLineGaps,
  REGION_MAP_CLEANUP_DEFAULTS,
  type RegionStats,
  type RegionMapStats,
  type RegionCleanupOptions,
  type RegionCleanupResult,
} from '@drawtopia/engine-core'
```

`REGION_MAP_CLEANUP_DEFAULTS` is the generic name new engine-side
callers should prefer. `COLORING_PAGE_REGION_CLEANUP_DEFAULTS` is
exported as a backwards-compatible alias for the existing demo
panel (and any other coloring-page-specific code that already
imports it); both names point at the same frozen object.

The core utilities are pure on `Uint16Array` region maps (and
`Uint8Array` line masks, where applicable). They never mutate
inputs, never depend on a DOM, canvas, or engine state, and
preserve region 0 as the no-region / line / blocked sentinel
through every transformation.

The **demo panel** owns only the UI: file upload, sliders / number
inputs, the apply / reset buttons, the highlight-tiny overlay, the
stats display, and the engine re-registration plumbing. It
imports the algorithms from core.

> **Important**: cleanup modifies only the active region map used
> for coloring; the visible uploaded line-art image is never
> touched. Cleanup is never applied automatically — the user has
> to click **Apply Cleanup** explicitly. Clicking **Reset to
> Original Regions** restores the pristine preprocessor output.

```
ColoringPageRegionData (original, never mutated)
        │
        ▼
analyzeRegionMap → tiny / huge / edge flags + per-region pixel counts
        │
   "Apply Cleanup" ──→  cleanupRegionMap (mergeTinyRegions → renumber → re-stat)
        │
        ▼
ColoringPageRegionData (active, version bumped)
        │
        ▼
engine.releaseRegionMap (old) + engine.registerRegionMap (cleaned)
        │
        ▼
expanded-mask cache cleared, expanded-mask asset released, selection cleared
        │
        ▼
tap-fill / brush-inside-region resolve against the cleaned map
```

### Defaults

```ts
export const REGION_MAP_CLEANUP_DEFAULTS = {
  minRegionPixels: 24,           // regions smaller than this are flagged tiny
  tinyRegionMergeRadius: 8,      // search radius for nearest larger region
  maxAutoMergeRegionPixels: 256, // never auto-merge a tiny above this size
  preserveLargeRegions: true,    // never auto-merge two large regions
} as const
```

### Operations

- **`analyzeRegionMap`** — compute per-region pixel counts, bounds,
  and "is this region suspicious?" flags (`isTiny`, `isHuge`,
  `touchesEdge`). Drives the stats display and the highlight overlay.
- **`mergeTinyRegions`** — for every region under
  `minRegionPixels` (and at most `maxAutoMergeRegionPixels`), find
  the nearest *non-tiny* positive region within `searchRadius`
  using a multi-source BFS. Tie-breaks: smaller distance, then
  larger pixel count, then lower region id. Targets are never
  region 0 (line / no-region) and never another tiny — pointing
  one tiny at another would form a cycle in the merge map and
  silently swap pixels rather than merge them. A tiny with no
  qualifying neighbor in range is left alone. The output is
  renumbered into a contiguous 1..N id space.
- **`renumberRegions`** — sequential first-seen renumbering with
  region 0 preserved. Used both directly and as the final step of
  `mergeTinyRegions`.
- **`removeIsolatedLineNoise`** — count 8-way line neighbors per
  line pixel; reclassify pixels with `<= maxLineNeighbors` as
  non-line. Operates on the line/colorable classification mask;
  region detection must be rerun afterward to see the effect, so
  this helper is intentionally not wired into the v1 cleanup
  pipeline. Exposed for tests / docs / future work.
- **`closeTinyLineGaps`** *(experimental, opt-in)* — conservative
  morphological close (separable Chebyshev dilate-then-erode) on
  the line / barrier mask. Closes 1-px (or `radius`-px) gaps in
  noisy outlines. **Modifies only the hidden line / barrier mask**;
  the visible line-art image is never touched. **Not part of the
  default `cleanupRegionMap` pipeline** — closing gaps changes the
  line / colorable classification, which can merge or split
  regions once detection is rerun from the cleaned mask. Hosts
  that wire it in should preview the resulting region map (e.g.
  via the demo's region-map debug overlay) before registering it.
- **`cleanupRegionMap`** — orchestrator: `analyzeRegionMap` →
  optional `mergeTinyRegions` → renumber → recompute bounds + stats.
  Returns a new region map plus the merge accounting; the input
  buffer is never mutated.

### Engine re-registration

When the user applies cleanup or resets to the original, the panel:

1. Cancels any in-flight stroke (its constraint mask is about to
   become invalid).
2. Releases the previously-registered expanded-mask asset, if any.
3. Clears the expanded-mask LRU cache.
4. Clears the selected region id.
5. Calls `engine.registerRegionMap` with the new
   `Uint16RegionMap` and only then calls `engine.releaseRegionMap`
   on the previous map id — the engine is never left without a
   region map registered, so a registration failure leaves the
   prior session usable.
6. Updates `loaded.regionMapId` and `loaded.activeRegionData`.

Tap-fill and brush-inside-region read from `loaded.activeRegionData`
so they immediately see the cleaned map after Apply Cleanup, and
revert to the pristine map after Reset.

### Future work

- Manual merge / split tools (click two regions to merge, brush a
  cut to split).
- Better gap repair (multi-radius close with region-aware gating).
- Workerized cleanup so very large maps don't block the main thread
  (the algorithms in core are already pure / typed-array-only, so
  this is mostly a host-side packaging exercise).
- Region confidence scoring (size + bounding-box aspect + line-edge
  density).
- Persistent region edits across reloads.
- Product-facing repair UX (the panel today is debug-only).

---

## Known limitations

- **Image decode / canvas readback still happens on the main
  thread.** The CCL pipeline now runs in a Web Worker, but the
  initial RGBA8 readback from the decoded image is still a
  main-thread operation. Moving that to `createImageBitmap` /
  `OffscreenCanvas` so the worker owns the decode end-to-end is
  next-up follow-up work — the protocol is already shaped to accept
  a transferred buffer, so the change is local to the client.
- **Loading a coloring page on the Canvas tab replaces the current
  demo document.** The Coloring Page mode closes whatever document
  is open and creates a fresh `paint_raster` document sized to the
  uploaded image. Any layers, history, or work in progress are
  discarded. The status indicator in the toolbar group spells this
  out before the swap; the **Exit** button restores a blank default
  document.
- **The Coloring Page mode uses a plain `paint_raster` layer, not
  `material_raster` watercolor.** v1 treats coloring-page mode as a
  region-clipping integration test, not a watercolor demo. Brushes
  whose family is `watercolor` will degrade to ordinary stamps on
  the paint_raster layer; switch to a non-watercolor brush
  (pencil, marker, etc.) for the cleanest output. The standalone
  test panel always uses paint_raster for the same reason.
- **The Coloring Page toolbar group on the Canvas tab uses fixed
  defaults from `COLORING_PAGE_REGION_DEFAULTS`** for thresholds
  and dilation. If detection misfires on a particular image, tune
  the values in the **Coloring Page** tab's debug panel first to
  validate; promoting per-image controls into the main toolbar is
  follow-up UX work.
- **The Coloring Page mode always writes through the expanded
  mask.** Strokes and the toolbar bucket are clipped to the
  expanded region (so paint tucks under the line). Hosts that want
  the deterministic strict-region path can call
  `engine.fillRegion(regionMapId, regionId)` directly; it's
  intentionally only exposed in the debug panel today.
- Brush mode uses a minimal `pointerdown/move/up`-to-engine
  translation, not the full `@drawtopia/engine-web` input adapter.
  Multi-touch palm rejection, two-finger gesture recognition, and
  pointer-stream smoothing are intentionally not wired in the
  standalone test panel — that's a single-pointer harness for the
  primitive, not a finished input experience. The Canvas-tab Coloring
  Page mode does ride on the host's full input adapter, so all of the
  above is available there.
- Region maps are runtime-only (matches engine v1). No persistent
  export/import yet.
- Cleanup algorithms now live in `@drawtopia/engine-core`; the demo
  panel only owns the UI controls and engine re-registration. The
  panel ships an explicit (non-automatic) tiny-region merge plus
  stats and a highlight overlay. `removeIsolatedLineNoise` and
  `closeTinyLineGaps` are exported from core but not wired into
  the v1 cleanup pipeline because they require rerunning region
  detection from a modified line/colorable classification. Manual
  merge / split, workerized cleanup, region confidence scoring,
  and persistent region edits remain future work.
- Complex pages can still produce many tiny regions if the line art
  has speckle. This is expected; the test harness exposes the alpha
  and dark thresholds so the user can re-preprocess with stricter
  values.
- This is not the final coloring-book UX. Selection state, color
  palette, and color memory are intentionally minimal — just enough
  to validate that the engine primitives produce the expected visual
  behavior.
