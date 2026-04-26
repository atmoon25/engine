import type {
  FillConnectivity, FillConstraint, FillSkippedReason,
} from '../../types/fill.js'
import {
  DEFAULT_ALPHA_MASK_THRESHOLD, DEFAULT_EDGE_EXPAND_TOLERANCE,
  DEFAULT_QUEUE_GROWTH_CHUNK,
} from '../../types/fill.js'
import type { ColorRGBA, Rect } from '../../types/primitives.js'

export type FillByteColor = { r: number; g: number; b: number; a: number }

export type FillAlgorithmInput = {
  /** Document-size pixel buffer (RGBA8, length = width*height*4). Mutated in place. */
  readonly pixels: Uint8Array
  readonly width: number
  readonly height: number
  /** Floored seed coordinates. */
  readonly startX: number
  readonly startY: number
  readonly replacement: FillByteColor
  /** Per-channel byte tolerance, clamped to [0, 255]. */
  readonly tolerance: number
  readonly connectivity: FillConnectivity
  readonly constraint: FillConstraint
  /** Hard upper bound on changed pixel count. */
  readonly maxPixels: number
  /** Optional post-fill 1-pixel dilation passes. Default 0. */
  readonly edgeExpand?: number
  /** Forgiving tolerance for edge-expand passes. Default {@link DEFAULT_EDGE_EXPAND_TOLERANCE}. */
  readonly edgeExpandTolerance?: number
}

export type FillAlgorithmResult = {
  readonly changedPixelCount: number
  readonly bounds: Rect | null
  readonly skippedReason?: FillSkippedReason
}

const clampTolerance = (t: number): number => {
  if (!Number.isFinite(t)) return 0
  if (t < 0) return 0
  if (t > 255) return 255
  return Math.floor(t)
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

export const colorRGBAToBytes = (color: ColorRGBA): FillByteColor => ({
  r: Math.round(clamp01(color.r) * 255),
  g: Math.round(clamp01(color.g) * 255),
  b: Math.round(clamp01(color.b) * 255),
  a: Math.round(clamp01(color.a) * 255),
})

/**
 * Max-channel byte-space distance check. Easy to reason about, fast,
 * deterministic, and avoids the case where a single channel changes a
 * lot while Euclidean distance still passes.
 */
const channelsWithinTolerance = (
  pixels: Uint8Array, idx: number,
  tr: number, tg: number, tb: number, ta: number,
  tol: number,
): boolean => (
  Math.abs(pixels[idx]! - tr) <= tol &&
  Math.abs(pixels[idx + 1]! - tg) <= tol &&
  Math.abs(pixels[idx + 2]! - tb) <= tol &&
  Math.abs(pixels[idx + 3]! - ta) <= tol
)

/**
 * Iterative scanline flood fill over an RGBA8 document buffer.
 *
 * Algorithm:
 *  1. Match the seed pixel against itself (degenerate case is handled by the
 *     caller via the replacement-matches-target short-circuit).
 *  2. For each seed in the queue, expand left/right across the current row
 *     while the pixel matches the target color and is allowed by the
 *     constraint. Fill the resulting horizontal run.
 *  3. Scan the row above and below the run; whenever a previously-unvisited,
 *     matching pixel is found, push it as a new seed for a future row.
 *  4. Continue until the queue is empty or `maxPixels` is exceeded.
 *
 * Eight-way connectivity additionally pushes seeds for the diagonal corners
 * of every run, which lets fill leak through 1-pixel diagonal gaps. v1
 * defaults to four-way for that reason.
 *
 * State:
 *  - `visited`: compact Uint8Array, one byte per pixel.
 *  - `queue`: Int32Array of flat pixel indexes (`y * width + x`). Grown in
 *    chunks rather than reallocated per push.
 *
 * The buffer is mutated in place. If `maxPixels` is exceeded, the buffer is
 * NOT rolled back here — the engine wrapper performs the fill on a working
 * copy and only commits on success.
 */
export const runScanlineFill = (input: FillAlgorithmInput): FillAlgorithmResult => {
  const { pixels, width, height } = input
  const tolerance = clampTolerance(input.tolerance)
  const maxPixels = Math.max(0, Math.floor(input.maxPixels))

  if (
    !Number.isFinite(input.startX) || !Number.isFinite(input.startY) ||
    input.startX < 0 || input.startY < 0 ||
    input.startX >= width || input.startY >= height
  ) {
    return { changedPixelCount: 0, bounds: null, skippedReason: 'outside_bounds' }
  }

  const startX = Math.floor(input.startX)
  const startY = Math.floor(input.startY)
  const seedIdx = startY * width + startX
  const seedPx = seedIdx * 4

  // Seed pixel must be allowed by the constraint — otherwise the initial
  // tap landed outside the fillable region.
  if (!isAllowedByConstraint(input.constraint, seedIdx, width, height)) {
    return { changedPixelCount: 0, bounds: null, skippedReason: 'blocked_by_constraint' }
  }

  const tR = pixels[seedPx]!
  const tG = pixels[seedPx + 1]!
  const tB = pixels[seedPx + 2]!
  const tA = pixels[seedPx + 3]!

  const { r: rR, g: rG, b: rB, a: rA } = input.replacement

  // No-op early return: replacement within tolerance of target. The engine
  // wrapper also checks this before invoking the algorithm so it can avoid
  // even reading layer pixels for the trivial repaint-with-same-color case.
  if (
    Math.abs(rR - tR) <= tolerance &&
    Math.abs(rG - tG) <= tolerance &&
    Math.abs(rB - tB) <= tolerance &&
    Math.abs(rA - tA) <= tolerance
  ) {
    return {
      changedPixelCount: 0, bounds: null,
      skippedReason: 'replacement_matches_target',
    }
  }

  const visited = new Uint8Array(width * height)
  let queue = new Int32Array(DEFAULT_QUEUE_GROWTH_CHUNK)
  let head = 0
  let tail = 0

  const push = (idx: number): void => {
    if (tail >= queue.length) {
      const next = new Int32Array(queue.length + DEFAULT_QUEUE_GROWTH_CHUNK)
      next.set(queue)
      queue = next
    }
    queue[tail++] = idx
  }

  const constraint = input.constraint

  let changedPixelCount = 0
  let minX = width, minY = height, maxX = -1, maxY = -1
  let exceeded = false

  const matches = (idx: number): boolean => {
    if (visited[idx] === 1) return false
    if (!isAllowedByConstraint(constraint, idx, width, height)) return false
    return channelsWithinTolerance(pixels, idx * 4, tR, tG, tB, tA, tolerance)
  }

  const eightWay = input.connectivity === 'eight-way'

  push(seedIdx)
  visited[seedIdx] = 1

  outer: while (head < tail) {
    const idx = queue[head++]!
    const y = Math.floor(idx / width)
    const seedX = idx - y * width

    // Walk left to find the start of the run.
    let xl = seedX
    while (xl - 1 >= 0) {
      const leftIdx = idx - (seedX - (xl - 1))
      if (visited[leftIdx] === 1) break
      if (!isAllowedByConstraint(constraint, leftIdx, width, height)) break
      if (!channelsWithinTolerance(pixels, leftIdx * 4, tR, tG, tB, tA, tolerance)) break
      xl--
    }
    // Walk right to find the end of the run.
    let xr = seedX
    while (xr + 1 < width) {
      const rightIdx = idx + ((xr + 1) - seedX)
      if (visited[rightIdx] === 1) break
      if (!isAllowedByConstraint(constraint, rightIdx, width, height)) break
      if (!channelsWithinTolerance(pixels, rightIdx * 4, tR, tG, tB, tA, tolerance)) break
      xr++
    }

    // Paint the run, mark visited, capture dirty bounds, and gate against
    // `maxPixels`. Crossing the cap aborts cleanly.
    for (let x = xl; x <= xr; x++) {
      const runIdx = y * width + x
      const px = runIdx * 4
      pixels[px] = rR
      pixels[px + 1] = rG
      pixels[px + 2] = rB
      pixels[px + 3] = rA
      visited[runIdx] = 1
      changedPixelCount++
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      if (changedPixelCount > maxPixels) {
        exceeded = true
        break outer
      }
    }

    // Probe the row above and below for new seeds that match.
    if (y > 0) {
      for (let x = xl; x <= xr; x++) {
        const ni = (y - 1) * width + x
        if (matches(ni)) {
          visited[ni] = 1
          push(ni)
        }
      }
    }
    if (y + 1 < height) {
      for (let x = xl; x <= xr; x++) {
        const ni = (y + 1) * width + x
        if (matches(ni)) {
          visited[ni] = 1
          push(ni)
        }
      }
    }

    // Eight-way: also seed the four diagonal corners of the run so fill
    // can hop across single-pixel diagonal gaps. Four-way (default) skips
    // this — that's what keeps coloring-book boundaries safe.
    if (eightWay) {
      if (y > 0) {
        if (xl - 1 >= 0) {
          const ni = (y - 1) * width + (xl - 1)
          if (matches(ni)) { visited[ni] = 1; push(ni) }
        }
        if (xr + 1 < width) {
          const ni = (y - 1) * width + (xr + 1)
          if (matches(ni)) { visited[ni] = 1; push(ni) }
        }
      }
      if (y + 1 < height) {
        if (xl - 1 >= 0) {
          const ni = (y + 1) * width + (xl - 1)
          if (matches(ni)) { visited[ni] = 1; push(ni) }
        }
        if (xr + 1 < width) {
          const ni = (y + 1) * width + (xr + 1)
          if (matches(ni)) { visited[ni] = 1; push(ni) }
        }
      }
    }
  }

  if (exceeded) {
    return {
      changedPixelCount: 0, bounds: null,
      skippedReason: 'max_pixels_exceeded',
    }
  }
  if (changedPixelCount === 0) {
    return {
      changedPixelCount: 0, bounds: null,
      skippedReason: 'no_matching_pixels',
    }
  }

  // Optional post-fill edge-expand passes. Each pass dilates the existing
  // fill region by one pixel into adjacent unvisited pixels whose color
  // matches the original target under a forgiving secondary tolerance.
  // Used to absorb the 1–3 px anti-aliased halo at line boundaries
  // without bumping the primary tolerance.
  const expandPasses = Math.max(0, Math.floor(input.edgeExpand ?? 0))
  if (expandPasses > 0) {
    const softTol = clampTolerance(
      input.edgeExpandTolerance ?? DEFAULT_EDGE_EXPAND_TOLERANCE,
    )
    // Reuse `queue` as a scratch buffer of pixel indexes to fill this
    // pass. Each pass clears + repopulates it in-place — no per-pass
    // allocation churn for typical AA halo widths.
    for (let pass = 0; pass < expandPasses; pass++) {
      const scanMinX = Math.max(0, minX - 1)
      const scanMinY = Math.max(0, minY - 1)
      const scanMaxX = Math.min(width - 1, maxX + 1)
      const scanMaxY = Math.min(height - 1, maxY + 1)

      head = 0
      tail = 0
      for (let y = scanMinY; y <= scanMaxY; y++) {
        for (let x = scanMinX; x <= scanMaxX; x++) {
          const idx = y * width + x
          if (visited[idx] === 1) continue
          if (!isAllowedByConstraint(constraint, idx, width, height)) continue
          // Boundary check: must touch an already-filled pixel.
          const hasFilledNeighbor =
            (x > 0 && visited[idx - 1] === 1) ||
            (x + 1 < width && visited[idx + 1] === 1) ||
            (y > 0 && visited[idx - width] === 1) ||
            (y + 1 < height && visited[idx + width] === 1)
          if (!hasFilledNeighbor) continue
          // Forgiving match against the original target color.
          if (!channelsWithinTolerance(pixels, idx * 4, tR, tG, tB, tA, softTol)) continue
          push(idx)
        }
      }

      // No new boundary matches — fully expanded; subsequent passes can't
      // do anything either.
      if (tail === 0) break

      // Apply collected pixels. Respect maxPixels by stopping mid-pass
      // (already-applied pixels are kept — they're part of a single
      // additive expansion, never partially destructive).
      let stopExpand = false
      for (let i = 0; i < tail; i++) {
        if (changedPixelCount >= maxPixels) { stopExpand = true; break }
        const idx = queue[i]!
        const px = idx * 4
        pixels[px] = rR
        pixels[px + 1] = rG
        pixels[px + 2] = rB
        pixels[px + 3] = rA
        visited[idx] = 1
        const xx = idx - Math.floor(idx / width) * width
        const yy = Math.floor(idx / width)
        if (xx < minX) minX = xx
        if (xx > maxX) maxX = xx
        if (yy < minY) minY = yy
        if (yy > maxY) maxY = yy
        changedPixelCount++
      }
      if (stopExpand) break
    }
  }

  return {
    changedPixelCount,
    bounds: {
      x: minX, y: minY,
      width: maxX - minX + 1,
      height: maxY - minY + 1,
    },
  }
}

const isAllowedByConstraint = (
  constraint: FillConstraint, pixelIndex: number,
  _width: number, _height: number,
): boolean => {
  if (constraint.kind === 'none') return true
  if (constraint.kind === 'alpha-mask') {
    const threshold = constraint.threshold ?? DEFAULT_ALPHA_MASK_THRESHOLD
    return constraint.alpha[pixelIndex]! >= threshold
  }
  // binary-mask
  return constraint.data[pixelIndex] !== 0
}
