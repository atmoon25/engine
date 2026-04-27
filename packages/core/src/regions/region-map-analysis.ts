/**
 * Pure region-map analysis primitives.
 *
 * Operates on a `Uint16Array` row-major region map where:
 *   - 0 is reserved for "no-region" (line / blocked / outside)
 *   - 1..N are colorable regions
 *
 * No DOM, canvas, or browser dependencies — these utilities are
 * reusable from any host that imports `@drawtopia/engine-core`.
 *
 * The returned region records expose the per-region pixel count,
 * bounding box, and a few flags ("isTiny", "isHuge", "touchesEdge")
 * that are useful for cleanup tooling and debug overlays.
 */

/**
 * Threshold for `RegionStats.isHuge`: a region is considered huge if
 * it covers more than this fraction of all colorable pixels. Useful
 * for surfacing accidental "everything merged into the background"
 * cases in cleanup tooling.
 */
const HUGE_REGION_FRACTION = 0.35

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
  /** Pixels with id 0 — i.e. line / no-region cells. */
  readonly linePixelCount: number
  readonly tinyRegionCount: number
  readonly edgeRegionCount: number
  readonly largestRegionId: number | null
  readonly largestRegionPixels: number
  /** Sorted ascending by `regionId` for deterministic output. */
  readonly regions: readonly RegionStats[]
}

export const validateRegionMapDimensions = (
  width: number, height: number, ctx: string,
): void => {
  if (!Number.isFinite(width) || !Number.isFinite(height) ||
      width <= 0 || height <= 0 ||
      Math.floor(width) !== width || Math.floor(height) !== height) {
    throw new Error(`${ctx}: dimensions must be positive integers (got ${width}x${height})`)
  }
}

/**
 * Compute per-region pixel counts, bounds, and "is this region
 * suspicious?" flags. Region 0 is reserved for line / no-region and
 * is intentionally excluded from the returned regions array.
 *
 * `linePixelCount` is the count of cells where the region id is 0
 * (i.e. anything not belonging to a positive region) — callers that
 * track a separate line/colorable classification mask can derive a
 * matching number from it, but the analysis itself does not need
 * one.
 */
export const analyzeRegionMap = (input: {
  readonly regionMapData: Uint16Array
  readonly width: number
  readonly height: number
  readonly minRegionPixels?: number
}): RegionMapStats => {
  const { regionMapData, width, height } = input
  validateRegionMapDimensions(width, height, 'analyzeRegionMap')
  const total = width * height
  if (regionMapData.length !== total) {
    throw new Error(
      `analyzeRegionMap: regionMapData length ${regionMapData.length} != expected ${total}`)
  }
  const minRegionPixels = Math.max(0, Math.floor(input.minRegionPixels ?? 0))

  // Per-region accumulators. Map iteration order is first-seen, but
  // we re-sort by regionId at the end for the deterministic output
  // the API contract requires.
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
      const id = regionMapData[i]!
      if (id === 0) {
        linePixelCount++
        continue
      }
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
