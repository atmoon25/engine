/**
 * Pure preprocessing utilities for engine-side region-map generation
 * from a black-and-white coloring-page image. Browser-only paths (image
 * decoding, canvas readPixels) live in `coloring-page-region-preprocessor.ts`;
 * this file works on raw RGBA8 byte buffers so the algorithms can be
 * unit-tested without a DOM.
 *
 * Goals:
 *   - line/outline pixels become region id 0 (REGION_NONE)
 *   - everything else becomes a positive region id 1..N
 *   - 8-connectivity by default (avoids splitting tight diagonal corners,
 *     which is what Drawtopia's preprocessing did)
 *   - typed arrays only, no per-pixel object allocation
 *   - no recursive flood fill — iterative union-find with rank compression
 *
 * Future work: move the heavy loop into a Web Worker. The function
 * surface is designed so the worker can pass typed arrays via transfer
 * lists with no reshaping.
 */

export type RegionConnectivity = 'four-way' | 'eight-way'

export type RegionBoundsRecord = {
  readonly regionId: number
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
}

/**
 * Result of preprocessing a coloring-page image. `regionMapData` is a
 * row-major Uint16Array, one entry per pixel:
 *   - 0 = line / outline / no-region (REGION_NONE)
 *   - 1..regionCount = colorable region ids
 *
 * `lineMask` is a parallel Uint8Array (1 = line pixel, 0 = colorable),
 * useful for debug overlays.
 */
export type ColoringPageRegionData = {
  readonly imageWidth: number
  readonly imageHeight: number
  readonly regionMapData: Uint16Array
  readonly regionCount: number
  readonly regionBounds: readonly RegionBoundsRecord[]
  readonly lineMask: Uint8Array
  /**
   * Monotonic version stamp. Bumped each time
   * {@link detectRegionsFromRGBA} returns a new result. Used as part of
   * the expanded-mask LRU cache key so a fresh preprocess run never
   * collides with a stale cached mask.
   */
  readonly version: number
}

export type DetectionOptions = {
  /** Default {@link COLORING_PAGE_REGION_DEFAULTS.alphaThreshold}. */
  readonly alphaThreshold?: number
  /** Default {@link COLORING_PAGE_REGION_DEFAULTS.darkThreshold}. */
  readonly darkThreshold?: number
  /** Default {@link COLORING_PAGE_REGION_DEFAULTS.connectivity}. */
  readonly connectivity?: RegionConnectivity
}

/**
 * Drawtopia-derived defaults. See `docs/coloring-page-region-demo.md` for
 * the rationale behind each number.
 */
export const COLORING_PAGE_REGION_DEFAULTS = Object.freeze({
  alphaThreshold: 80,
  darkThreshold: 180,
  maskDilationRadius: 2,
  nearestRegionMaxRadius: 20,
  maxCachedMasks: 8,
  imageSmoothingEnabled: false,
  connectivity: 'eight-way' as const,
})

let nextVersion = 1

/**
 * Detect colorable regions from an RGBA8 byte buffer. The buffer is
 * expected to be row-major, length = `width * height * 4`.
 *
 * A pixel is classified as a "line" pixel iff:
 *   alpha >= alphaThreshold AND luminance <= darkThreshold
 * Luminance uses the Rec. 709 mix.
 *
 * Line pixels become region 0; everything else gets a positive region
 * id assigned by union-find connected-component labeling. Region ids
 * start at 1 because the engine reserves 0 as `REGION_NONE`.
 */
export const detectRegionsFromRGBA = (
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  options?: DetectionOptions,
): ColoringPageRegionData => {
  if (!Number.isFinite(width) || !Number.isFinite(height) ||
      width <= 0 || height <= 0 ||
      Math.floor(width) !== width || Math.floor(height) !== height) {
    throw new Error(`detectRegionsFromRGBA: dimensions must be positive integers (got ${width}x${height})`)
  }
  const total = width * height
  if (rgba.length !== total * 4) {
    throw new Error(
      `detectRegionsFromRGBA: rgba length ${rgba.length} does not match expected ${total * 4}`)
  }
  const alphaThreshold = options?.alphaThreshold ?? COLORING_PAGE_REGION_DEFAULTS.alphaThreshold
  const darkThreshold = options?.darkThreshold ?? COLORING_PAGE_REGION_DEFAULTS.darkThreshold
  const connectivity = options?.connectivity ?? COLORING_PAGE_REGION_DEFAULTS.connectivity
  const eightWay = connectivity === 'eight-way'

  // Pass 1: classify line vs colorable. Line pixels are sentinels in
  // the union-find with parent = -1.
  const lineMask = new Uint8Array(total)
  // Int32Array supports the -1 sentinel for line pixels and is dense /
  // typed for fast iteration. parent[i] === -1 means "line / no region".
  const parent = new Int32Array(total)
  for (let i = 0; i < total; i++) {
    const px = i * 4
    const alpha = rgba[px + 3]!
    const r = rgba[px]!
    const g = rgba[px + 1]!
    const b = rgba[px + 2]!
    // Rec. 709 luminance weights, rounded for integer comparison.
    const lum = Math.round(r * 0.2126 + g * 0.7152 + b * 0.0722)
    const isLine = alpha >= alphaThreshold && lum <= darkThreshold
    if (isLine) {
      lineMask[i] = 1
      parent[i] = -1
    } else {
      parent[i] = i
    }
  }

  // Pass 2: union pass. Look only at already-processed neighbors
  // (canonical backward CCL sweep) so every union sees both endpoints
  // labeled. 8-way adds top-left and top-right diagonal neighbors —
  // these matter for tight pinch points where a 4-way sweep would
  // split a single region.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (parent[i] === -1) continue
      // Left neighbor.
      if (x > 0) tryUnion(parent, i, i - 1)
      // Top.
      if (y > 0) tryUnion(parent, i, i - width)
      if (eightWay) {
        // Top-left.
        if (x > 0 && y > 0) tryUnion(parent, i, i - width - 1)
        // Top-right.
        if (x < width - 1 && y > 0) tryUnion(parent, i, i - width + 1)
      }
    }
  }

  // Pass 3: assign sequential region ids 1..N to the surviving roots.
  // We walk in scan order so ids are deterministic.
  const regionMapData = new Uint16Array(total)
  const rootToId = new Map<number, number>()
  let nextId = 1
  let regionCount = 0
  // Track per-region bounds with a flat typed-array store; row layout
  // is [minX, minY, maxX, maxY] and the index is `regionId - 1`. A
  // Map<number, RegionBoundsRecord> would also work but allocates per
  // region; we prefer a single buffer.
  const boundsBuffer: number[] = []
  for (let i = 0; i < total; i++) {
    if (parent[i] === -1) continue
    const root = find(parent, i)
    let id = rootToId.get(root)
    if (id === undefined) {
      id = nextId++
      regionCount++
      rootToId.set(root, id)
      boundsBuffer.push(width, height, -1, -1)
    }
    regionMapData[i] = id
    const baseIdx = (id - 1) * 4
    const x = i % width
    const y = (i - x) / width
    if (x < boundsBuffer[baseIdx]!) boundsBuffer[baseIdx] = x
    if (y < boundsBuffer[baseIdx + 1]!) boundsBuffer[baseIdx + 1] = y
    if (x > boundsBuffer[baseIdx + 2]!) boundsBuffer[baseIdx + 2] = x
    if (y > boundsBuffer[baseIdx + 3]!) boundsBuffer[baseIdx + 3] = y
  }

  const regionBounds: RegionBoundsRecord[] = []
  for (let id = 1; id <= regionCount; id++) {
    const baseIdx = (id - 1) * 4
    regionBounds.push({
      regionId: id,
      minX: boundsBuffer[baseIdx]!,
      minY: boundsBuffer[baseIdx + 1]!,
      maxX: boundsBuffer[baseIdx + 2]!,
      maxY: boundsBuffer[baseIdx + 3]!,
    })
  }

  return {
    imageWidth: width,
    imageHeight: height,
    regionMapData,
    regionCount,
    regionBounds,
    lineMask,
    version: nextVersion++,
  }
}

const find = (parent: Int32Array, i: number): number => {
  let root = i
  // Walk up to root.
  while (parent[root] !== root) {
    root = parent[root]!
  }
  // Path compression — every node on the way up now points at the root.
  let cur = i
  while (parent[cur] !== root) {
    const next = parent[cur]!
    parent[cur] = root
    cur = next
  }
  return root
}

const tryUnion = (parent: Int32Array, a: number, b: number): void => {
  if (parent[b] === -1) return
  const ra = find(parent, a)
  const rb = find(parent, b)
  if (ra === rb) return
  // Always point the higher-index root at the lower-index root so the
  // forest stays deterministic across runs. A rank-balanced merge would
  // be a touch faster on pathological inputs but determinism wins for
  // a debug tool.
  if (ra < rb) parent[rb] = ra
  else parent[ra] = rb
}
