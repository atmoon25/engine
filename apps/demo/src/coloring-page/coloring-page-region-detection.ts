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
 * The detection function accepts optional runtime hooks so a Web Worker
 * host can throttle progress reports and cooperatively cancel the work.
 * Hooks default to no-ops; the synchronous test path is unaffected.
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

export type DetectionPhase = 'classify' | 'union' | 'assign'

export type DetectionProgress = {
  readonly phase: DetectionPhase
  readonly completed: number
  readonly total: number
}

/**
 * Optional runtime hooks the worker (or other long-running host) can
 * pass into {@link detectRegionsFromRGBA} to receive coarse phase
 * progress and cooperatively cancel mid-pass.
 *
 * Both hooks are optional and default to no-ops; passing `undefined`
 * (or no hooks at all) preserves the historical synchronous behavior.
 */
export type DetectionRuntimeHooks = {
  /**
   * Polled at coarse-grained checkpoints (roughly once per row in
   * each pass). When it returns `true` the detection function throws
   * {@link RegionDetectionCancelledError} promptly.
   */
  readonly isCancelled?: () => boolean
  /**
   * Called at coarse-grained checkpoints with cumulative progress
   * for the current pass. Hosts are expected to throttle this
   * themselves (e.g. emit at most one worker message per ~33ms);
   * the detection function does not throttle on the host's behalf
   * because that would require a clock dependency in pure code.
   */
  readonly onProgress?: (progress: DetectionProgress) => void
}

/**
 * Thrown by {@link detectRegionsFromRGBA} when an `isCancelled` hook
 * returns `true`. Hosts can match this name to convert the throw
 * into a `cancelled` worker message without surfacing it as an error.
 */
export class RegionDetectionCancelledError extends Error {
  override readonly name = 'RegionDetectionCancelledError'
  constructor(message = 'Region detection cancelled') {
    super(message)
  }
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
  hooks?: DetectionRuntimeHooks,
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
  const isCancelled = hooks?.isCancelled
  const onProgress = hooks?.onProgress
  // Checkpoint cadence: poll cancellation / emit progress no more than
  // once per scanline. For tiny test buffers this still fires a couple
  // of times so the cancellation path is exercisable; for production
  // images it keeps overhead negligible (~one branch per row).
  const checkpoint = (phase: DetectionPhase, completed: number): void => {
    if (isCancelled && isCancelled()) {
      throw new RegionDetectionCancelledError()
    }
    if (onProgress) onProgress({ phase, completed, total })
  }

  // Pass 1: classify line vs colorable. Line pixels are sentinels in
  // the union-find with parent = -1.
  const lineMask = new Uint8Array(total)
  // Int32Array supports the -1 sentinel for line pixels and is dense /
  // typed for fast iteration. parent[i] === -1 means "line / no region".
  const parent = new Int32Array(total)
  for (let y = 0; y < height; y++) {
    const rowStart = y * width
    for (let x = 0; x < width; x++) {
      const i = rowStart + x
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
    checkpoint('classify', rowStart + width)
  }

  // Pass 2: union pass. Look only at already-processed neighbors
  // (canonical backward CCL sweep) so every union sees both endpoints
  // labeled. 8-way adds top-left and top-right diagonal neighbors —
  // these matter for tight pinch points where a 4-way sweep would
  // split a single region.
  for (let y = 0; y < height; y++) {
    const rowStart = y * width
    for (let x = 0; x < width; x++) {
      const i = rowStart + x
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
    checkpoint('union', rowStart + width)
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
  for (let y = 0; y < height; y++) {
    const rowStart = y * width
    for (let x = 0; x < width; x++) {
      const i = rowStart + x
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
      if (x < boundsBuffer[baseIdx]!) boundsBuffer[baseIdx] = x
      if (y < boundsBuffer[baseIdx + 1]!) boundsBuffer[baseIdx + 1] = y
      if (x > boundsBuffer[baseIdx + 2]!) boundsBuffer[baseIdx + 2] = x
      if (y > boundsBuffer[baseIdx + 3]!) boundsBuffer[baseIdx + 3] = y
    }
    checkpoint('assign', rowStart + width)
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
