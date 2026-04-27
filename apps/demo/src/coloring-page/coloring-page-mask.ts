/**
 * Boundary-aware mask dilation and nearest-region helpers for the
 * coloring-page demo. Pure on typed-array inputs so they can run in a
 * unit test without a DOM.
 *
 * Drawtopia behavior, for the record:
 *   - The visible black outline image is left unchanged.
 *   - The hidden paint mask under the outline is dilated by a small
 *     radius so paint tucks slightly under the line, eliminating the
 *     white halo that strict region masks leave next to anti-aliased
 *     line art.
 *   - The dilation is NOT a uniform morphological dilate — it must
 *     refuse to cross into a different positive region, so colors do
 *     not bleed between adjacent regions even when the line between
 *     them is thinner than the dilation radius.
 */

import type { ColoringPageRegionData } from './coloring-page-region-detection.js'
import { COLORING_PAGE_REGION_DEFAULTS } from './coloring-page-region-detection.js'

export type BuildExpandedRegionMaskInput = {
  readonly regionData: ColoringPageRegionData
  readonly regionId: number
  /** Default {@link COLORING_PAGE_REGION_DEFAULTS.maskDilationRadius}. */
  readonly dilationRadius?: number
}

/**
 * Build a binary "is paint allowed for this region?" mask, dilated to
 * tuck slightly under adjacent line pixels.
 *
 * Output: row-major `Uint8Array` of length width*height. `1` means
 * paint allowed; `0` means blocked.
 *
 * Steps:
 *   1. Base mask: 1 where regionMapData[i] === regionId, else 0.
 *   2. Separable Chebyshev dilation by `dilationRadius`. The horizontal
 *      pass turns each row into a max-filtered row; the vertical pass
 *      does the same column-wise. Cost is O(w*h*radius) which is fine
 *      for the typical radius=2 default; a sliding-window max-filter
 *      would drop this to O(w*h) for callers that want to push to
 *      larger radii. (Future work, see comment below.)
 *   3. Boundary-aware gating: for every pixel that survived dilation,
 *      keep it only if the underlying region map cell is either 0 (line
 *      / no-region) or the same `regionId`. A different positive
 *      region is rejected — color must not bleed across regions.
 */
export const buildExpandedRegionMask = (
  input: BuildExpandedRegionMaskInput,
): Uint8Array => {
  const { regionData, regionId } = input
  const radius = Math.max(
    0,
    Math.floor(input.dilationRadius ?? COLORING_PAGE_REGION_DEFAULTS.maskDilationRadius),
  )
  if (!Number.isFinite(regionId) || regionId <= 0 || Math.floor(regionId) !== regionId) {
    throw new Error(
      `buildExpandedRegionMask: regionId must be a positive integer (got ${regionId})`)
  }
  const { imageWidth: width, imageHeight: height, regionMapData } = regionData
  const total = width * height
  // Base mask (1 = part of the strict region).
  const base = new Uint8Array(total)
  for (let i = 0; i < total; i++) {
    if (regionMapData[i] === regionId) base[i] = 1
  }

  if (radius === 0) {
    // Pure base mask — no halo expansion.
    return base
  }

  // Horizontal pass: for each row, set out[y, x] = 1 iff any base[y, x']
  // is 1 for x' in [x-r, x+r]. Naive walk; future work: deque-based
  // sliding window for O(w*h).
  const rowDilated = new Uint8Array(total)
  for (let y = 0; y < height; y++) {
    const rowStart = y * width
    for (let x = 0; x < width; x++) {
      const lo = Math.max(0, x - radius)
      const hi = Math.min(width - 1, x + radius)
      let v = 0
      for (let k = lo; k <= hi; k++) {
        if (base[rowStart + k] === 1) { v = 1; break }
      }
      rowDilated[rowStart + x] = v
    }
  }
  // Vertical pass: same, column-wise.
  const dilated = new Uint8Array(total)
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      const lo = Math.max(0, y - radius)
      const hi = Math.min(height - 1, y + radius)
      let v = 0
      for (let k = lo; k <= hi; k++) {
        if (rowDilated[k * width + x] === 1) { v = 1; break }
      }
      dilated[y * width + x] = v
    }
  }

  // Boundary-aware gating. The dilation pass freely walks through line
  // pixels (region 0) and the target region; this gate rejects any
  // pixel sitting on a different positive region so we never bleed
  // into a neighbor.
  const out = new Uint8Array(total)
  for (let i = 0; i < total; i++) {
    if (dilated[i] !== 1) continue
    const cell = regionMapData[i]
    if (cell === 0 || cell === regionId) out[i] = 1
  }
  return out
}

export type FindNearestRegionInput = {
  readonly regionData: ColoringPageRegionData
  readonly point: { readonly x: number; readonly y: number }
  /** Default {@link COLORING_PAGE_REGION_DEFAULTS.nearestRegionMaxRadius}. */
  readonly maxRadius?: number
}

/**
 * If the user tapped directly on a black line pixel (region 0), search
 * outward in expanding square rings for the nearest colorable region
 * and return its id. Returns 0 if no region is found within
 * `maxRadius`.
 *
 * The search is deterministic: rings are walked in (top → right →
 * bottom → left) order, so the same tap always selects the same
 * region across runs. Hosts that need a different policy (e.g. "the
 * region with the largest area within radius") can layer that on top.
 */
export const findNearestRegion = (
  input: FindNearestRegionInput,
): number => {
  const { regionData, point } = input
  const { imageWidth: width, imageHeight: height, regionMapData } = regionData
  const maxRadius = Math.max(
    0,
    Math.floor(input.maxRadius ?? COLORING_PAGE_REGION_DEFAULTS.nearestRegionMaxRadius),
  )
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return 0
  const cx = Math.floor(point.x)
  const cy = Math.floor(point.y)
  if (cx >= 0 && cy >= 0 && cx < width && cy < height) {
    const here = regionMapData[cy * width + cx]!
    if (here > 0) return here
  }
  for (let r = 1; r <= maxRadius; r++) {
    const x0 = cx - r, x1 = cx + r
    const y0 = cy - r, y1 = cy + r
    // Top edge (y = y0, x = x0..x1).
    if (y0 >= 0 && y0 < height) {
      for (let x = x0; x <= x1; x++) {
        if (x < 0 || x >= width) continue
        const v = regionMapData[y0 * width + x]!
        if (v > 0) return v
      }
    }
    // Right edge (x = x1, y = y0+1..y1).
    if (x1 >= 0 && x1 < width) {
      for (let y = y0 + 1; y <= y1; y++) {
        if (y < 0 || y >= height) continue
        const v = regionMapData[y * width + x1]!
        if (v > 0) return v
      }
    }
    // Bottom edge (y = y1, x = x1-1..x0).
    if (y1 >= 0 && y1 < height && y1 !== y0) {
      for (let x = x1 - 1; x >= x0; x--) {
        if (x < 0 || x >= width) continue
        const v = regionMapData[y1 * width + x]!
        if (v > 0) return v
      }
    }
    // Left edge (x = x0, y = y1-1..y0+1).
    if (x0 >= 0 && x0 < width && x0 !== x1) {
      for (let y = y1 - 1; y > y0; y--) {
        if (y < 0 || y >= height) continue
        const v = regionMapData[y * width + x0]!
        if (v > 0) return v
      }
    }
  }
  return 0
}

/**
 * Pick a representative pixel coordinate inside a given region. Used
 * as the seed for fillAtPoint when the user taps on a black line and
 * we resolve through {@link findNearestRegion} — the original tap may
 * fall outside the constraint mask, so we substitute the centroid of
 * the region's bounding rect, snapped to the nearest pixel that
 * actually belongs to the region.
 *
 * Returns null if the region id is not present.
 */
export const findRepresentativePixelInRegion = (
  regionData: ColoringPageRegionData,
  regionId: number,
): { readonly x: number; readonly y: number } | null => {
  const bounds = regionData.regionBounds.find(b => b.regionId === regionId)
  if (!bounds) return null
  const { regionMapData, imageWidth: width } = regionData
  // Snap-search outward from the bounds centroid.
  const cx = Math.floor((bounds.minX + bounds.maxX) / 2)
  const cy = Math.floor((bounds.minY + bounds.maxY) / 2)
  if (regionMapData[cy * width + cx] === regionId) {
    return { x: cx, y: cy }
  }
  // Fallback: linear scan within bounds. Region shapes can be concave
  // enough that the centroid lies outside the region, so we accept
  // the first matching pixel inside the bounding box.
  for (let y = bounds.minY; y <= bounds.maxY; y++) {
    for (let x = bounds.minX; x <= bounds.maxX; x++) {
      if (regionMapData[y * width + x] === regionId) return { x, y }
    }
  }
  return null
}
