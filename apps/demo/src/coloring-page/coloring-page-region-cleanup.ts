/**
 * Demo-side region-map cleanup / repair utilities.
 *
 * Real uploaded coloring pages frequently produce noisy region maps —
 * dust speckles, dangling line bits, tiny disconnected islands, and
 * the like. The engine treats `regionMapData` as opaque: cleanup must
 * happen on the host side before `registerRegionMap`. This module is
 * pure on typed-array inputs so it stays unit-testable without a DOM,
 * and it never mutates its inputs.
 *
 * Scope: this is a debug / tuning helper for the demo panel. It does
 * not touch the visible uploaded line-art image, it does not run
 * AI / image-model cleanup, and it is intentionally not wired into
 * the core engine.
 */

/**
 * Threshold for `RegionStats.isHuge`: a region is considered huge if
 * it covers more than this fraction of all colorable pixels. Useful
 * for surfacing accidental "everything merged into the background"
 * cases in the debug stats.
 */
const HUGE_REGION_FRACTION = 0.35

export const COLORING_PAGE_REGION_CLEANUP_DEFAULTS = Object.freeze({
  minRegionPixels: 24,
  tinyRegionMergeRadius: 8,
  closeGapRadius: 1,
  removeIsolatedLinePixels: true,
  maxAutoMergeRegionPixels: 256,
  preserveLargeRegions: true,
})

export type RegionStats = {
  readonly regionId: number
  readonly pixelCount: number
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
  readonly width: number
  readonly height: number
  readonly touchesEdge: boolean
  readonly isTiny: boolean
  readonly isHuge: boolean
}

export type RegionMapStats = {
  readonly width: number
  readonly height: number
  readonly regionCount: number
  readonly colorablePixelCount: number
  readonly linePixelCount: number
  readonly tinyRegionCount: number
  readonly edgeRegionCount: number
  readonly largestRegionId: number | null
  readonly largestRegionPixels: number
  readonly regions: readonly RegionStats[]
}

const validateDimensions = (width: number, height: number, ctx: string): void => {
  if (!Number.isFinite(width) || !Number.isFinite(height) ||
      width <= 0 || height <= 0 ||
      Math.floor(width) !== width || Math.floor(height) !== height) {
    throw new Error(`${ctx}: dimensions must be positive integers (got ${width}x${height})`)
  }
}

/**
 * Compute per-region pixel counts, bounds, and a few "is this region
 * suspicious?" flags. Region 0 is reserved for line / no-region and
 * is intentionally excluded from the returned regions array.
 */
export const analyzeRegionMap = (input: {
  readonly regionMapData: Uint16Array
  readonly lineMask: Uint8Array
  readonly width: number
  readonly height: number
  readonly minRegionPixels?: number
}): RegionMapStats => {
  const { regionMapData, lineMask, width, height } = input
  validateDimensions(width, height, 'analyzeRegionMap')
  const total = width * height
  if (regionMapData.length !== total) {
    throw new Error(
      `analyzeRegionMap: regionMapData length ${regionMapData.length} != expected ${total}`)
  }
  if (lineMask.length !== total) {
    throw new Error(
      `analyzeRegionMap: lineMask length ${lineMask.length} != expected ${total}`)
  }
  const minRegionPixels = Math.max(
    0,
    Math.floor(input.minRegionPixels ?? COLORING_PAGE_REGION_CLEANUP_DEFAULTS.minRegionPixels),
  )

  // We don't know up front how many positive ids appear, so per-region
  // accumulators live in a Map keyed by id. The map iteration order is
  // first-seen, but we'll re-sort by regionId at the end for the
  // deterministic output the spec requires.
  type Acc = {
    pixelCount: number
    minX: number; minY: number; maxX: number; maxY: number
  }
  const accs = new Map<number, Acc>()
  let colorablePixelCount = 0
  let linePixelCount = 0

  for (let y = 0; y < height; y++) {
    const rowStart = y * width
    for (let x = 0; x < width; x++) {
      const i = rowStart + x
      if (lineMask[i] === 1) linePixelCount++
      const id = regionMapData[i]!
      if (id === 0) continue
      colorablePixelCount++
      let acc = accs.get(id)
      if (!acc) {
        acc = { pixelCount: 0, minX: x, minY: y, maxX: x, maxY: y }
        accs.set(id, acc)
      }
      acc.pixelCount++
      if (x < acc.minX) acc.minX = x
      if (y < acc.minY) acc.minY = y
      if (x > acc.maxX) acc.maxX = x
      if (y > acc.maxY) acc.maxY = y
    }
  }

  const hugeThreshold = colorablePixelCount > 0
    ? colorablePixelCount * HUGE_REGION_FRACTION
    : Number.POSITIVE_INFINITY
  const ids = [...accs.keys()].sort((a, b) => a - b)
  const regions: RegionStats[] = []
  let tinyRegionCount = 0
  let edgeRegionCount = 0
  let largestRegionId: number | null = null
  let largestRegionPixels = 0
  for (const id of ids) {
    const acc = accs.get(id)!
    const touchesEdge =
      acc.minX === 0 || acc.minY === 0 ||
      acc.maxX === width - 1 || acc.maxY === height - 1
    const isTiny = acc.pixelCount < minRegionPixels
    const isHuge = acc.pixelCount > hugeThreshold
    if (isTiny) tinyRegionCount++
    if (touchesEdge) edgeRegionCount++
    if (acc.pixelCount > largestRegionPixels) {
      largestRegionPixels = acc.pixelCount
      largestRegionId = id
    }
    regions.push({
      regionId: id,
      pixelCount: acc.pixelCount,
      minX: acc.minX,
      minY: acc.minY,
      maxX: acc.maxX,
      maxY: acc.maxY,
      width: acc.maxX - acc.minX + 1,
      height: acc.maxY - acc.minY + 1,
      touchesEdge,
      isTiny,
      isHuge,
    })
  }
  return {
    width,
    height,
    regionCount: regions.length,
    colorablePixelCount,
    linePixelCount,
    tinyRegionCount,
    edgeRegionCount,
    largestRegionId,
    largestRegionPixels,
    regions,
  }
}

/**
 * Renumber positive region ids to be sequential starting at 1 in
 * first-seen scan order. Region 0 (line / no-region) is preserved.
 *
 * Returns a new Uint16Array; the input buffer is not mutated.
 */
export const renumberRegions = (input: {
  readonly regionMapData: Uint16Array
  readonly width: number
  readonly height: number
}): {
  readonly regionMapData: Uint16Array
  readonly regionIds: readonly number[]
  readonly oldToNew: ReadonlyMap<number, number>
} => {
  const { regionMapData, width, height } = input
  validateDimensions(width, height, 'renumberRegions')
  const total = width * height
  if (regionMapData.length !== total) {
    throw new Error(
      `renumberRegions: regionMapData length ${regionMapData.length} != expected ${total}`)
  }
  const out = new Uint16Array(total)
  const oldToNew = new Map<number, number>()
  const regionIds: number[] = []
  let nextId = 1
  for (let i = 0; i < total; i++) {
    const id = regionMapData[i]!
    if (id === 0) continue
    let mapped = oldToNew.get(id)
    if (mapped === undefined) {
      mapped = nextId++
      oldToNew.set(id, mapped)
      regionIds.push(mapped)
    }
    out[i] = mapped
  }
  return { regionMapData: out, regionIds, oldToNew }
}

/**
 * Remove single-pixel / dust line noise from a binary line mask. For
 * each line pixel, we count its 8-way line neighbors; a pixel with
 * fewer than `maxLineNeighbors` is reclassified as non-line.
 *
 * This is a preprocessing helper that operates on the line/colorable
 * classification buffer. After modifying the line mask, region
 * detection must be rerun from the cleaned classification — the
 * helper does not touch any region map by itself.
 *
 * Default `maxLineNeighbors = 1` removes both isolated dust pixels
 * (0 neighbors) and dangling 1-neighbor endpoints. Pass `0` for a
 * stricter "only remove truly isolated pixels" behavior.
 */
export const removeIsolatedLineNoise = (input: {
  readonly lineMask: Uint8Array
  readonly width: number
  readonly height: number
  readonly maxLineNeighbors?: number
}): Uint8Array => {
  const { lineMask, width, height } = input
  validateDimensions(width, height, 'removeIsolatedLineNoise')
  const total = width * height
  if (lineMask.length !== total) {
    throw new Error(
      `removeIsolatedLineNoise: lineMask length ${lineMask.length} != expected ${total}`)
  }
  const maxNeighbors = Math.max(0, Math.floor(input.maxLineNeighbors ?? 1))
  const out = new Uint8Array(lineMask)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (lineMask[i] !== 1) continue
      let count = 0
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy
        if (ny < 0 || ny >= height) continue
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue
          const nx = x + dx
          if (nx < 0 || nx >= width) continue
          if (lineMask[ny * width + nx] === 1) count++
        }
      }
      if (count <= maxNeighbors) out[i] = 0
    }
  }
  return out
}

/**
 * Conservative morphological close on the binary line/barrier mask:
 * dilate by `radius`, then erode by `radius`. Closes 1-px (or up to
 * `radius`-px) gaps between nearby line pixels without changing the
 * outline at points where it is already solid.
 *
 * This modifies the hidden line/barrier classification only — the
 * visible uploaded line-art image is untouched. Closing gaps changes
 * region segmentation, so the helper is opt-in.
 *
 * Returns a new Uint8Array; the input buffer is not mutated.
 */
export const closeTinyLineGaps = (input: {
  readonly lineMask: Uint8Array
  readonly width: number
  readonly height: number
  readonly radius?: number
}): Uint8Array => {
  const { lineMask, width, height } = input
  validateDimensions(width, height, 'closeTinyLineGaps')
  const total = width * height
  if (lineMask.length !== total) {
    throw new Error(
      `closeTinyLineGaps: lineMask length ${lineMask.length} != expected ${total}`)
  }
  const radius = Math.max(0, Math.floor(
    input.radius ?? COLORING_PAGE_REGION_CLEANUP_DEFAULTS.closeGapRadius,
  ))
  if (radius === 0) return new Uint8Array(lineMask)

  // Separable Chebyshev dilation: horizontal max-pass then vertical
  // max-pass. Then the same with min-pass for erosion. Same shape as
  // the expanded-region-mask code path, simpler kernel because we
  // only care about a single binary mask here.
  const dilateH = new Uint8Array(total)
  for (let y = 0; y < height; y++) {
    const rowStart = y * width
    for (let x = 0; x < width; x++) {
      let v = 0
      const xMin = Math.max(0, x - radius)
      const xMax = Math.min(width - 1, x + radius)
      for (let nx = xMin; nx <= xMax; nx++) {
        if (lineMask[rowStart + nx] === 1) { v = 1; break }
      }
      dilateH[rowStart + x] = v
    }
  }
  const dilated = new Uint8Array(total)
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      let v = 0
      const yMin = Math.max(0, y - radius)
      const yMax = Math.min(height - 1, y + radius)
      for (let ny = yMin; ny <= yMax; ny++) {
        if (dilateH[ny * width + x] === 1) { v = 1; break }
      }
      dilated[y * width + x] = v
    }
  }

  const erodeH = new Uint8Array(total)
  for (let y = 0; y < height; y++) {
    const rowStart = y * width
    for (let x = 0; x < width; x++) {
      let v = 1
      const xMin = Math.max(0, x - radius)
      const xMax = Math.min(width - 1, x + radius)
      for (let nx = xMin; nx <= xMax; nx++) {
        if (dilated[rowStart + nx] === 0) { v = 0; break }
      }
      erodeH[rowStart + x] = v
    }
  }
  const out = new Uint8Array(total)
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      let v = 1
      const yMin = Math.max(0, y - radius)
      const yMax = Math.min(height - 1, y + radius)
      for (let ny = yMin; ny <= yMax; ny++) {
        if (erodeH[ny * width + x] === 0) { v = 0; break }
      }
      out[y * width + x] = v
    }
  }
  return out
}

type MergeCandidate = {
  readonly regionId: number
  readonly distance: number
  readonly pixelCount: number
}

const findMergeTarget = (
  tinyPixels: readonly number[],
  regionMapData: Uint16Array,
  width: number,
  height: number,
  tinyRegionId: number,
  regionSizes: ReadonlyMap<number, number>,
  searchRadius: number,
): number | null => {
  if (searchRadius <= 0 || tinyPixels.length === 0) return null
  // Multi-source BFS in Chebyshev distance (8-way ring expansion).
  // The first ring at which a non-tiny positive region appears wins;
  // ties at the same distance are broken by larger pixelCount, then
  // lower regionId for determinism.
  const visited = new Uint8Array(width * height)
  let frontier: number[] = []
  for (const idx of tinyPixels) {
    if (visited[idx] === 1) continue
    visited[idx] = 1
    frontier.push(idx)
  }
  const candidates = new Map<number, MergeCandidate>()
  let firstHitDistance = -1

  for (let d = 1; d <= searchRadius; d++) {
    const next: number[] = []
    for (const idx of frontier) {
      const x = idx % width
      const y = (idx - x) / width
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy
        if (ny < 0 || ny >= height) continue
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue
          const nx = x + dx
          if (nx < 0 || nx >= width) continue
          const nIdx = ny * width + nx
          if (visited[nIdx] === 1) continue
          visited[nIdx] = 1
          next.push(nIdx)
          const id = regionMapData[nIdx]!
          if (id === 0 || id === tinyRegionId) continue
          if (firstHitDistance === -1) firstHitDistance = d
          if (d !== firstHitDistance) continue
          if (candidates.has(id)) continue
          const pixelCount = regionSizes.get(id) ?? 0
          candidates.set(id, { regionId: id, distance: d, pixelCount })
        }
      }
    }
    if (firstHitDistance !== -1 && d >= firstHitDistance) break
    frontier = next
  }

  if (candidates.size === 0) return null
  let best: MergeCandidate | null = null
  for (const c of candidates.values()) {
    if (
      best === null
      || c.pixelCount > best.pixelCount
      || (c.pixelCount === best.pixelCount && c.regionId < best.regionId)
    ) {
      best = c
    }
  }
  return best === null ? null : best.regionId
}

/**
 * Merge tiny regions into a nearby larger region. A region is "tiny"
 * iff its pixel count is `< minRegionPixels`. Tinies above
 * `maxAutoMergeRegionPixels` are skipped — the parameter exists so
 * that pathological "minRegionPixels is huge, every region looks
 * tiny" settings cannot accidentally collapse a real coloring page
 * into one large region.
 *
 * The output region map is renumbered to be sequential. Original
 * input is not mutated.
 */
export const mergeTinyRegions = (input: {
  readonly regionMapData: Uint16Array
  readonly width: number
  readonly height: number
  readonly minRegionPixels?: number
  readonly maxAutoMergeRegionPixels?: number
  readonly searchRadius?: number
}): {
  readonly regionMapData: Uint16Array
  readonly mergedCount: number
  readonly removedRegionIds: readonly number[]
} => {
  const { regionMapData, width, height } = input
  validateDimensions(width, height, 'mergeTinyRegions')
  const total = width * height
  if (regionMapData.length !== total) {
    throw new Error(
      `mergeTinyRegions: regionMapData length ${regionMapData.length} != expected ${total}`)
  }
  const minRegionPixels = Math.max(0, Math.floor(
    input.minRegionPixels ?? COLORING_PAGE_REGION_CLEANUP_DEFAULTS.minRegionPixels,
  ))
  const maxAutoMergeRegionPixels = Math.max(0, Math.floor(
    input.maxAutoMergeRegionPixels ?? COLORING_PAGE_REGION_CLEANUP_DEFAULTS.maxAutoMergeRegionPixels,
  ))
  const searchRadius = Math.max(0, Math.floor(
    input.searchRadius ?? COLORING_PAGE_REGION_CLEANUP_DEFAULTS.tinyRegionMergeRadius,
  ))

  // Pass 1: per-region pixel counts and a list of pixel indices for
  // every region. The pixel-index list is only retained for tiny
  // regions (we discard it for non-tinies after the first pass) but
  // building it inline keeps the algorithm to a single scan.
  const regionSizes = new Map<number, number>()
  const regionPixels = new Map<number, number[]>()
  for (let i = 0; i < total; i++) {
    const id = regionMapData[i]!
    if (id === 0) continue
    regionSizes.set(id, (regionSizes.get(id) ?? 0) + 1)
    let arr = regionPixels.get(id)
    if (!arr) {
      arr = []
      regionPixels.set(id, arr)
    }
    arr.push(i)
  }

  const tinyIds: number[] = []
  for (const [id, size] of regionSizes) {
    if (size < minRegionPixels && size <= maxAutoMergeRegionPixels) tinyIds.push(id)
  }
  // Process in deterministic id order so tie-breaks behave the same
  // across runs even if Map iteration order ever changed.
  tinyIds.sort((a, b) => a - b)

  const mergeMap = new Map<number, number>()
  for (const tinyId of tinyIds) {
    const pixels = regionPixels.get(tinyId)!
    const target = findMergeTarget(
      pixels, regionMapData, width, height, tinyId, regionSizes, searchRadius,
    )
    if (target !== null) mergeMap.set(tinyId, target)
  }

  // Resolve chains so a tiny region whose target is itself a tiny
  // region (and got merged elsewhere) follows the chain to its final
  // destination. With `<= maxAutoMergeRegionPixels` and a radius that
  // can include other tinies, the chain depth is bounded by the
  // number of tinies; a small loop is enough.
  const resolve = (id: number): number => {
    let cur = id
    let guard = mergeMap.size + 1
    while (mergeMap.has(cur) && guard-- > 0) {
      cur = mergeMap.get(cur)!
    }
    return cur
  }

  const merged = new Uint16Array(regionMapData)
  for (let i = 0; i < total; i++) {
    const id = merged[i]!
    if (id === 0) continue
    if (!mergeMap.has(id)) continue
    merged[i] = resolve(id)
  }

  // Renumber sequentially so the engine sees a clean 1..N map. Use the
  // public renumberRegions helper to keep behavior in sync.
  const renumbered = renumberRegions({ regionMapData: merged, width, height })

  const removedRegionIds = [...mergeMap.keys()].sort((a, b) => a - b)
  return {
    regionMapData: renumbered.regionMapData,
    mergedCount: mergeMap.size,
    removedRegionIds,
  }
}

export type RegionCleanupResult = {
  readonly regionMapData: Uint16Array
  readonly regionCount: number
  readonly regionBounds: readonly {
    readonly regionId: number
    readonly minX: number
    readonly minY: number
    readonly maxX: number
    readonly maxY: number
  }[]
  readonly stats: RegionMapStats
  readonly mergedTinyRegionCount: number
  readonly removedRegionIds: readonly number[]
}

/**
 * Run the v1 cleanup pipeline on a region map: optional tiny-region
 * merge → renumber → recompute bounds + stats. Original input is not
 * mutated.
 *
 * The line mask flows through unchanged — line-mask cleanup
 * (`removeIsolatedLineNoise`, `closeTinyLineGaps`) requires a
 * recomputed region map and is not wired into this v1 pipeline.
 */
export const cleanupRegionMap = (input: {
  readonly regionMapData: Uint16Array
  readonly lineMask: Uint8Array
  readonly width: number
  readonly height: number
  readonly minRegionPixels?: number
  readonly tinyRegionMergeRadius?: number
  readonly maxAutoMergeRegionPixels?: number
  readonly mergeTinyRegions?: boolean
}): RegionCleanupResult => {
  const { regionMapData, lineMask, width, height } = input
  validateDimensions(width, height, 'cleanupRegionMap')
  const total = width * height
  if (regionMapData.length !== total) {
    throw new Error(
      `cleanupRegionMap: regionMapData length ${regionMapData.length} != expected ${total}`)
  }
  if (lineMask.length !== total) {
    throw new Error(
      `cleanupRegionMap: lineMask length ${lineMask.length} != expected ${total}`)
  }
  const minRegionPixels = Math.max(0, Math.floor(
    input.minRegionPixels ?? COLORING_PAGE_REGION_CLEANUP_DEFAULTS.minRegionPixels,
  ))
  const tinyRegionMergeRadius = Math.max(0, Math.floor(
    input.tinyRegionMergeRadius ?? COLORING_PAGE_REGION_CLEANUP_DEFAULTS.tinyRegionMergeRadius,
  ))
  const maxAutoMergeRegionPixels = Math.max(0, Math.floor(
    input.maxAutoMergeRegionPixels ?? COLORING_PAGE_REGION_CLEANUP_DEFAULTS.maxAutoMergeRegionPixels,
  ))
  const shouldMerge = input.mergeTinyRegions ?? true

  let workingData: Uint16Array
  let mergedCount = 0
  let removedRegionIds: readonly number[] = []
  if (shouldMerge) {
    const merged = mergeTinyRegions({
      regionMapData,
      width,
      height,
      minRegionPixels,
      maxAutoMergeRegionPixels,
      searchRadius: tinyRegionMergeRadius,
    })
    workingData = merged.regionMapData
    mergedCount = merged.mergedCount
    removedRegionIds = merged.removedRegionIds
  } else {
    // Renumber even when not merging: the input may already have
    // gaps in its id space, and the engine prefers contiguous ids.
    workingData = renumberRegions({
      regionMapData, width, height,
    }).regionMapData
  }

  const stats = analyzeRegionMap({
    regionMapData: workingData, lineMask, width, height, minRegionPixels,
  })
  const regionBounds = stats.regions.map(r => ({
    regionId: r.regionId,
    minX: r.minX, minY: r.minY, maxX: r.maxX, maxY: r.maxY,
  }))

  return {
    regionMapData: workingData,
    regionCount: stats.regionCount,
    regionBounds,
    stats,
    mergedTinyRegionCount: mergedCount,
    removedRegionIds,
  }
}
