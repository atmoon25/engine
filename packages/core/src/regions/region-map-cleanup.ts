/**
 * Reusable region-map cleanup / repair primitives.
 *
 * Real-world preprocessing pipelines (e.g. uploaded coloring pages,
 * scanned line art, machine-segmented imagery) often produce noisy
 * region maps: dust speckles, tiny disconnected islands, dangling
 * line bits, and the occasional accidentally-merged background.
 * These utilities give hosts a way to inspect and clean a region
 * map *before* registering it with an engine.
 *
 * The functions here are pure on typed-array inputs — no DOM, no
 * canvas, no engine state. They never mutate their inputs. Region
 * 0 is reserved for line / no-region and is preserved through
 * every transformation.
 */

import {
  analyzeRegionMap,
  validateRegionMapDimensions,
  type RegionMapStats,
} from './region-map-analysis.js'

/**
 * Generic defaults for the region-map cleanup pipeline. Hosts that
 * are not specifically dealing with coloring pages should import
 * this name; the algorithms have no coloring-page-specific behavior.
 */
export const REGION_MAP_CLEANUP_DEFAULTS = Object.freeze({
  minRegionPixels: 24,
  tinyRegionMergeRadius: 8,
  maxAutoMergeRegionPixels: 256,
  preserveLargeRegions: true,
})

/**
 * Backwards-compatible alias of {@link REGION_MAP_CLEANUP_DEFAULTS}
 * for existing demo / coloring-page callers. New engine usage should
 * prefer the generic name.
 */
export const COLORING_PAGE_REGION_CLEANUP_DEFAULTS = REGION_MAP_CLEANUP_DEFAULTS

export type RegionCleanupOptions = {
  readonly minRegionPixels?: number
  readonly tinyRegionMergeRadius?: number
  readonly maxAutoMergeRegionPixels?: number
  readonly mergeTinyRegions?: boolean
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
  validateRegionMapDimensions(width, height, 'renumberRegions')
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
 * each line pixel, count its 8-way line neighbors; pixels with at
 * most `maxLineNeighbors` are reclassified as non-line.
 *
 * This helper operates on a hidden line/barrier classification
 * buffer — it does not touch any visible line-art image. After
 * modifying the line mask, region detection must be rerun from the
 * cleaned classification: this function does not touch any region
 * map by itself.
 *
 * Default `maxLineNeighbors = 1` removes both isolated dust pixels
 * (0 neighbors) and dangling 1-neighbor endpoints. Pass `0` for a
 * stricter "only remove truly isolated pixels" behavior.
 *
 * Returns a new Uint8Array; the input buffer is not mutated.
 */
export const removeIsolatedLineNoise = (input: {
  readonly lineMask: Uint8Array
  readonly width: number
  readonly height: number
  readonly maxLineNeighbors?: number
}): Uint8Array => {
  const { lineMask, width, height } = input
  validateRegionMapDimensions(width, height, 'removeIsolatedLineNoise')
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
 * **Experimental / opt-in.** This helper is intentionally NOT part
 * of the default `cleanupRegionMap` pipeline. It modifies only a
 * hidden line / barrier classification mask — the visible line-art
 * image is never touched — but it can change which pixels are
 * line vs. colorable, which in turn can merge or split regions
 * once detection is rerun from the cleaned mask. Hosts that wire
 * it in should re-run region detection on the returned mask and
 * preview the resulting region map (e.g. via the demo's region-map
 * overlay) before registering it with an engine.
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
  validateRegionMapDimensions(width, height, 'closeTinyLineGaps')
  const total = width * height
  if (lineMask.length !== total) {
    throw new Error(
      `closeTinyLineGaps: lineMask length ${lineMask.length} != expected ${total}`)
  }
  const radius = Math.max(0, Math.floor(input.radius ?? 1))
  if (radius === 0) return new Uint8Array(lineMask)

  // Separable Chebyshev close: horizontal max → vertical max →
  // horizontal min → vertical min. Same shape as `buildRegionBinaryMask`'s
  // dilation, simplified to a single binary plane.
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
  tinyIdSet: ReadonlySet<number>,
  searchRadius: number,
): number | null => {
  if (searchRadius <= 0 || tinyPixels.length === 0) return null
  // Multi-source BFS in Chebyshev distance (8-way ring expansion).
  // The first ring at which a non-tiny positive region appears wins;
  // ties at the same distance are broken by larger pixelCount, then
  // lower regionId for determinism.
  //
  // Critically, we filter OUT other tiny regions as candidates. If
  // two adjacent tinies were allowed to pick each other we'd build
  // a cycle in `mergeMap` and `resolve` below would silently exit
  // via its guard, leaving the tiny pixels effectively swapped
  // rather than merged — and `mergedCount`/`removedRegionIds` would
  // still report success. Excluding tinies as targets prevents the
  // cycle from forming in the first place; tinies that have no
  // non-tiny neighbor in range are simply left alone.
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
          if (tinyIdSet.has(id)) continue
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
 * Merge tiny regions into a nearby non-tiny region. A region is
 * "tiny" iff its pixel count is `< minRegionPixels`. Tinies above
 * `maxAutoMergeRegionPixels` are skipped so pathological "every
 * region looks tiny" settings cannot collapse the whole map.
 *
 * **Target selection.** The merge target is the nearest *non-tiny
 * positive* region within `searchRadius`, with deterministic
 * tie-breaks (larger pixel count, then lower region id). Region 0
 * is never a target, and another tiny region is never a target
 * either — pointing one tiny at another would form a cycle in
 * the merge map (A→B, B→A) and the resolved output would silently
 * swap pixels rather than merge them. A tiny with no qualifying
 * neighbor in range is left alone.
 *
 * As a consequence, "tiny chains" (A near B near C, all three of
 * which were tiny in the original map) collapse only when the far
 * end actually reaches a non-tiny region within the search radius
 * from each tiny. Hosts that need more aggressive collapsing can
 * call `cleanupRegionMap` repeatedly with looser thresholds.
 *
 * `removedRegionIds` is reported using the **original** ids before
 * renumbering. The output region map is renumbered to a
 * contiguous 1..N space; the original input is not mutated.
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
  validateRegionMapDimensions(width, height, 'mergeTinyRegions')
  const total = width * height
  if (regionMapData.length !== total) {
    throw new Error(
      `mergeTinyRegions: regionMapData length ${regionMapData.length} != expected ${total}`)
  }
  const minRegionPixels = Math.max(0, Math.floor(
    input.minRegionPixels ?? REGION_MAP_CLEANUP_DEFAULTS.minRegionPixels,
  ))
  const maxAutoMergeRegionPixels = Math.max(0, Math.floor(
    input.maxAutoMergeRegionPixels ?? REGION_MAP_CLEANUP_DEFAULTS.maxAutoMergeRegionPixels,
  ))
  const searchRadius = Math.max(0, Math.floor(
    input.searchRadius ?? REGION_MAP_CLEANUP_DEFAULTS.tinyRegionMergeRadius,
  ))

  // Pass 1: per-region pixel counts and pixel-index lists. The
  // pixel-index lists are only retained for tiny regions (we discard
  // them for non-tinies after the first pass) but building them
  // inline keeps the algorithm to a single scan.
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
  // findMergeTarget needs O(1) "is this candidate also tiny?" lookup
  // so it can refuse to point one tiny at another (which would form
  // a cycle in mergeMap and silently swap pixels rather than merge).
  const tinyIdSet: ReadonlySet<number> = new Set(tinyIds)

  const mergeMap = new Map<number, number>()
  for (const tinyId of tinyIds) {
    const pixels = regionPixels.get(tinyId)!
    const target = findMergeTarget(
      pixels, regionMapData, width, height, tinyId, regionSizes, tinyIdSet, searchRadius,
    )
    if (target !== null) mergeMap.set(tinyId, target)
  }

  // Resolve chains so a tiny whose target is itself a tiny (and
  // got merged elsewhere) follows through to its final destination.
  // Chain depth is bounded by the number of tinies; a small loop
  // is enough.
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

  const renumbered = renumberRegions({ regionMapData: merged, width, height })

  const removedRegionIds = [...mergeMap.keys()].sort((a, b) => a - b)
  return {
    regionMapData: renumbered.regionMapData,
    mergedCount: mergeMap.size,
    removedRegionIds,
  }
}

/**
 * Run the v1 cleanup pipeline on a region map: optional tiny-region
 * merge → renumber → recompute bounds + stats. The original input
 * is not mutated.
 */
export const cleanupRegionMap = (input: {
  readonly regionMapData: Uint16Array
  readonly width: number
  readonly height: number
  readonly minRegionPixels?: number
  readonly tinyRegionMergeRadius?: number
  readonly maxAutoMergeRegionPixels?: number
  readonly mergeTinyRegions?: boolean
}): RegionCleanupResult => {
  const { regionMapData, width, height } = input
  validateRegionMapDimensions(width, height, 'cleanupRegionMap')
  const total = width * height
  if (regionMapData.length !== total) {
    throw new Error(
      `cleanupRegionMap: regionMapData length ${regionMapData.length} != expected ${total}`)
  }
  const minRegionPixels = Math.max(0, Math.floor(
    input.minRegionPixels ?? REGION_MAP_CLEANUP_DEFAULTS.minRegionPixels,
  ))
  const tinyRegionMergeRadius = Math.max(0, Math.floor(
    input.tinyRegionMergeRadius ?? REGION_MAP_CLEANUP_DEFAULTS.tinyRegionMergeRadius,
  ))
  const maxAutoMergeRegionPixels = Math.max(0, Math.floor(
    input.maxAutoMergeRegionPixels ?? REGION_MAP_CLEANUP_DEFAULTS.maxAutoMergeRegionPixels,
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
    // gaps in its id space, and downstream code prefers contiguous
    // ids.
    workingData = renumberRegions({
      regionMapData, width, height,
    }).regionMapData
  }

  const stats = analyzeRegionMap({
    regionMapData: workingData, width, height, minRegionPixels,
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
