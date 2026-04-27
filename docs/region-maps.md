# Region Maps

Region maps are the engine's runtime primitive for answering the
question:

> "Which logical region is this pixel inside?"

They sit alongside binary mask assets (`docs/constraints.md`) and the
bucket fill primitive (`docs/fill-operations.md`) to give hosts the
foundation for coloring-page workflows, tap-to-fill, drag-to-fill, hover
preview, and future locked / hidden / editable regions — without any of
those host concepts leaking into the engine API.

This document covers the **engine primitive only**. There is no
coloring-book UI in the engine.

---

## Binary masks vs. region maps

A binary mask answers a yes/no question per pixel. A region map answers
a "which one of N regions" question per pixel.

```
binary mask:  is this pixel allowed?       0 / 1
region map:   what region does it belong?  0 = no region, 1, 2, 3, ...
```

Region id `0` is the sentinel "no region / blocked / line art /
transparent" value. Positive region ids are caller-defined integers up
to the format's upper bound.

---

## v1 scope (runtime-only)

* Region maps are document-size-bound — `width` and `height` must equal
  the current document exactly. The engine does not silently scale or
  crop a wrongly-sized source.
* Region maps are runtime-only. They are **not** serialized into the
  rich document export and do not survive a document close, swap, or
  import. Hosts re-register on load.
* Region maps are engine-owned after registration. The host's source
  buffer is copied at register time — the engine never holds a pointer
  back into caller memory.
* Region maps clear automatically on `createDocument`, `closeDocument`,
  `importRich`, and `dispose`. Stale ids from the previous document
  resolve as `missing_target`.

---

## Storage formats

```ts
type RegionMapFormat = 'uint8' | 'uint16'
```

| Format   | Pixel size | Max region id              | Use when                      |
| -------- | ---------- | -------------------------- | ----------------------------- |
| `uint8`  | 1 byte     | `MAX_REGION_ID_U8`  (255)  | Typical coloring pages        |
| `uint16` | 2 bytes    | `MAX_REGION_ID_U16` (65535) | Complex artwork (≥ 256 regions) |

The format is selected implicitly by the source kind:

```ts
type Uint8RegionMapSource  = { kind: 'uint8-region-map';  width; height; data: Uint8Array  }
type Uint16RegionMapSource = { kind: 'uint16-region-map'; width; height; data: Uint16Array }
```

Both layouts are row-major, length `width * height`, with `data[i] === 0`
meaning "no region".

---

## Public types

```ts
type RegionMapId = string
type RegionId    = number  // non-negative integer; 0 = REGION_NONE

type RegionMapAsset = {
  readonly id: RegionMapId
  readonly width: number
  readonly height: number
  readonly format: RegionMapFormat
  readonly data: Uint8Array | Uint16Array
  readonly name?: string
  readonly createdAt: number
  readonly regionIds: readonly RegionId[]   // positive ids actually present, ascending
}

type RegionMapInfo = Omit<RegionMapAsset, 'data'>
```

`regionIds` deliberately excludes 0. Hosts that need "all positive ids
present in the map" can read it directly from `getRegionMapInfo` without
walking the buffer.

---

## Lifecycle

```ts
engine.registerRegionMap({ source, name? })  // returns { regionMapId }
engine.releaseRegionMap(regionMapId)
engine.getRegionMapInfo(regionMapId)
```

Validation rules at register time:

* `width` and `height` must be positive integers
* `width` and `height` must match the current document
* `data.length` must equal `width * height`
* values must be in the format's representable range (the typed array
  contract guarantees integral and non-negative)

The engine copies `data` into engine-owned memory. Subsequent host
mutation of the source buffer cannot affect any registered map, any
in-flight constraint, or any in-flight fill.

---

## Point hit-testing

```ts
engine.getRegionIdAtPoint({ regionMapId, point })
  → EngineResult<{ regionId }>
```

Coordinate semantics match every other engine primitive:

* `point` is in document space.
* Coordinates are floored: `Math.floor(point.x | y)`.
* Out-of-bounds points return `regionId: 0` (success).
* `NaN` / `Infinity` components return `invalid_argument`.

```ts
const idx = Math.floor(point.y) * width + Math.floor(point.x)
return data[idx]
```

---

## Region constraints

A region constraint is the third variant of `RasterConstraint`:

```ts
type RegionConstraint = {
  kind: 'region-ref'
  regionMapId: RegionMapId
  regionId: RegionId   // must be > 0
  mode?: 'inside' | 'outside'
}
```

Region constraints resolve into the same
`ResolvedRasterConstraint.kind === 'mask'` shape that
`mask-inline` / `mask-ref` produce — the binary mask layer is built from

```ts
data[i] = regionMap.data[i] === regionId ? 1 : 0
```

…with `mode` controlling inside / outside semantics exactly the way mask
constraints do. This means **strokes, erasers, bucket fill, and any
future shape rasterizer pick up region constraints automatically**
through the shared constraint resolver — there is no second evaluator.

```ts
engine.beginStroke({
  brushId, color, toolMode: 'draw', layerId,
  constraint: { kind: 'region-ref', regionMapId, regionId: 1 },
}, beginEvent(...))

engine.fillAtPoint({
  point: { x, y },
  paint,
  constraint: { kind: 'region-ref', regionMapId, regionId: 1 },
})
```

---

## fillRegion — deterministic region fill

`fillRegion` is distinct from `fillAtPoint`:

* `fillAtPoint` starts from a seed and traverses (flood fill).
* `fillRegion` rewrites every pixel where `regionMap.data[i] === regionId`,
  in a single linear pass. No traversal, no tolerance, no seed.

```ts
engine.fillRegion({
  layerId?,            // defaults to active layer
  regionMapId,
  regionId,            // must be > 0
  paint,               // PaintSource — solid RGBA in v1
  label?,
  maxPixels?,          // defaults to DEFAULT_MAX_FILL_PIXELS
})
```

Behavior:

* Region map must exist; size must match the document.
* `regionId` must be a positive integer; `0` is `invalid_argument`.
* If the requested id is absent from the map, returns a no-op success
  with `skippedReason: 'missing_region'` and **no history entry**.
* If every matching pixel already has the replacement byte, returns a
  no-op success with `skippedReason: 'replacement_matches_target'` and
  no history.
* On a real change: produces exactly one undoable `fill_pixels` history
  entry that round-trips with redo, identical to `fillAtPoint`.
* Blocked while a stroke is active; rejected on locked / non-raster
  layers; rejected when no document is open.
* Honors `maxPixels` (default `DEFAULT_MAX_FILL_PIXELS`). Exceeding the
  budget returns `budget_exceeded` with no partial commit. Region fill
  walks the whole document, so this guards against accidental gigantic
  fills (e.g., a host registering a region map that covers the entire
  canvas with a single id). NaN / negative `maxPixels` is
  `invalid_argument`.

### fillRegionAtPoint

A convenience helper that hit-tests a point and forwards to
`fillRegion`:

```ts
engine.fillRegionAtPoint({
  layerId?,
  regionMapId,
  point,        // document-space, floored
  paint,
  label?,
})
```

* Tap inside region 1 → fills region 1.
* Tap on region 0 (or outside the document) → no-op success with
  `skippedReason: 'no_region'`, no history.

---

## Skipped reasons added by region maps

`FillSkippedReason` gains two values:

| Value             | Meaning                                                |
| ----------------- | ------------------------------------------------------ |
| `no_region`       | `fillRegionAtPoint` hit region 0 (sentinel "no region"). |
| `missing_region`  | `fillRegion` requested an id absent from the map.      |

Neither records history. Both produce `EngineResult.ok = true` so hosts
can branch on `skippedReason` without an error path.

---

## Coloring-book workflow without coloring-book UI

Hosts can now build the full coloring-book flow purely on top of engine
primitives:

```ts
// 1. Host generates / loads the region map for the page.
const { regionMapId } = engine.registerRegionMap({
  source: { kind: 'uint8-region-map', width, height, data },
  name: 'page-001',
}).value

// 2. Tap-to-fill: identify the region under the user's tap, then fill it.
const tap = engine.getRegionIdAtPoint({ regionMapId, point })
if (tap.ok && tap.value.regionId !== 0) {
  engine.fillRegion({
    regionMapId,
    regionId: tap.value.regionId,
    paint: { kind: 'solid', color: chosenColor },
  })
}

// 3. Strokes that respect line art = strokes constrained to a region.
engine.beginStroke({
  brushId, color, toolMode: 'draw', layerId,
  constraint: { kind: 'region-ref', regionMapId, regionId: tap.value.regionId },
}, beginEvent(...))
```

The engine never names this workflow "coloring book" — `RegionMap`,
`region-ref`, `fillRegion` are the only first-class concepts.

---

## Future work

The runtime primitive established here makes the following possible
without breaking changes to the public type shape:

* **Persistent region maps** — serialize into the rich document export
  and round-trip through `importRich`.
* **Automatic region map generation from line art** — engine-owned
  flood-fill / segmentation that synthesizes a region map from raster
  line art.
* **Region hover preview** — fast hit-test feedback for an "if you
  tapped here, this is what would fill" UX.
* **Drag-to-fill across multiple regions** — combine pointer streaming
  with `getRegionIdAtPoint` and `fillRegion`.
* **Region metadata** — names, default colors, locked / hidden /
  editable flags per region id.
* **Vector and feathered region maps** — formats beyond the raster
  uint8 / uint16 layouts.
