import type {
  FillConnectivity, FillSkippedReason,
} from '../../types/fill.js'
import {
  DEFAULT_EDGE_EXPAND_TOLERANCE,
  DEFAULT_LINE_GAP_DARK_NEIGHBORS, DEFAULT_LINE_GAP_DARK_THRESHOLD,
  DEFAULT_QUEUE_GROWTH_CHUNK,
  DEFAULT_SPECKLE_FILL_NEIGHBORS, DEFAULT_SPECKLE_FILL_TOLERANCE,
} from '../../types/fill.js'
import type { ResolvedRasterConstraint } from '../../types/constraint.js'
import { isPixelAllowedByConstraint } from '../../constraints/constraint-evaluator.js'
import type { ColorRGBA, Rect } from '../../types/primitives.js'

export type FillByteColor = { r: number; g: number; b: number; a: number }

/**
 * Per-pixel paint sampler. Returns the RGBA8 bytes to write at the
 * given document-space pixel. When supplied, it overrides
 * {@link FillAlgorithmInput.replacement} for every write. Used by
 * gradient PaintSources — solid fills omit it and let the algorithm
 * use the cheaper constant `replacement` path.
 */
export type FillPaintSampler = (x: number, y: number) => FillByteColor

export type FillAlgorithmInput = {
  /** Document-size pixel buffer (RGBA8, length = width*height*4). Mutated in place. */
  readonly pixels: Uint8Array
  readonly width: number
  readonly height: number
  /** Floored seed coordinates. */
  readonly startX: number
  readonly startY: number
  /**
   * Replacement color for the solid path. Always required: even when a
   * {@link paintSampler} is supplied, this carries the seed-sampled
   * color used for the cheap "replacement matches target" short-circuit
   * is intentionally skipped — see code below. The byte channels are
   * also written into the line-art-AA edge-expand match check.
   */
  readonly replacement: FillByteColor
  /**
   * Optional per-pixel sampler. When provided, every committed pixel
   * receives `paintSampler(x, y)` instead of the constant `replacement`.
   * Used by gradient PaintSources. Solid fills leave it undefined — the
   * inner loops then take the slightly faster constant-color path.
   *
   * The sampler MUST be deterministic: the algorithm calls it once per
   * pixel, and history serialization depends on the post-fill pixel
   * bytes matching what a future redo will produce.
   */
  readonly paintSampler?: FillPaintSampler
  /** Per-channel byte tolerance, clamped to [0, 255]. */
  readonly tolerance: number
  readonly connectivity: FillConnectivity
  readonly constraint: ResolvedRasterConstraint
  /** Hard upper bound on changed pixel count. */
  readonly maxPixels: number
  /** Optional post-fill 1-pixel dilation passes. Default 0. */
  readonly edgeExpand?: number
  /** Forgiving tolerance for edge-expand passes. Default {@link DEFAULT_EDGE_EXPAND_TOLERANCE}. */
  readonly edgeExpandTolerance?: number
  /**
   * Optional pre-pass binary lock mask. When provided, any pixel where
   * `lockedPixels[idx] === 1` is treated as not-fillable: the seed
   * lookup, the strict scan, and the edge-expand pass all skip them.
   * Used by {@link FillAtPointInput.lineGapClose} to bridge sub-pixel
   * gaps along sketchy / pencil strokes.
   */
  readonly lockedPixels?: Uint8Array | null
  /**
   * Optional final speckle-fill passes. After all other passes finish,
   * absorbs unfilled pixels that are mostly surrounded by filled
   * neighbors. Crucially, this pass IGNORES {@link lockedPixels} so it
   * can recover line-gap false positives that turned out to sit fully
   * inside the fill region.
   */
  readonly speckleFill?: number
  /** Tolerance for speckle-fill. Default {@link DEFAULT_SPECKLE_FILL_TOLERANCE}. */
  readonly speckleFillTolerance?: number
  /** Filled-neighbor count required (out of 8). Default {@link DEFAULT_SPECKLE_FILL_NEIGHBORS}. */
  readonly speckleFillNeighbors?: number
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
  // Defence in depth: a non-finite maxPixels (NaN / Infinity) would
  // make every `> maxPixels` comparison evaluate false and silently
  // disable the budget guard. Treat any non-finite value as 0 so the
  // fail-closed branch fires immediately. fill-ops sanitizes at the
  // public boundary too — this is just belt-and-braces for direct
  // algorithm callers in tests.
  const maxPixels = Number.isFinite(input.maxPixels)
    ? Math.max(0, Math.floor(input.maxPixels))
    : 0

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

  // Seed pixel must be allowed by the constraint AND not pre-locked by a
  // line-gap pre-pass. Either way, the initial tap landed somewhere the
  // fill cannot consume.
  const lockedPixels = input.lockedPixels ?? null
  if (!isPixelAllowedByConstraint(input.constraint, seedIdx) ||
      (lockedPixels !== null && lockedPixels[seedIdx] === 1)) {
    return { changedPixelCount: 0, bounds: null, skippedReason: 'blocked_by_constraint' }
  }

  const tR = pixels[seedPx]!
  const tG = pixels[seedPx + 1]!
  const tB = pixels[seedPx + 2]!
  const tA = pixels[seedPx + 3]!

  const { r: rR, g: rG, b: rB, a: rA } = input.replacement
  const paintSampler = input.paintSampler ?? null

  // No-op early return: replacement within tolerance of target. Skipped
  // for gradient fills because each pixel may sample a different color
  // — checking only the seed-sampled value would either falsely no-op
  // or fail to no-op when the user expects it. Solid fills keep the
  // fast path.
  if (paintSampler === null &&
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
    if (lockedPixels !== null && lockedPixels[idx] === 1) return false
    if (!isPixelAllowedByConstraint(constraint, idx)) return false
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
      if (lockedPixels !== null && lockedPixels[leftIdx] === 1) break
      if (!isPixelAllowedByConstraint(constraint, leftIdx)) break
      if (!channelsWithinTolerance(pixels, leftIdx * 4, tR, tG, tB, tA, tolerance)) break
      xl--
    }
    // Walk right to find the end of the run.
    let xr = seedX
    while (xr + 1 < width) {
      const rightIdx = idx + ((xr + 1) - seedX)
      if (visited[rightIdx] === 1) break
      if (lockedPixels !== null && lockedPixels[rightIdx] === 1) break
      if (!isPixelAllowedByConstraint(constraint, rightIdx)) break
      if (!channelsWithinTolerance(pixels, rightIdx * 4, tR, tG, tB, tA, tolerance)) break
      xr++
    }

    // Paint the run, mark visited, capture dirty bounds, and gate against
    // `maxPixels`. Crossing the cap aborts cleanly.
    for (let x = xl; x <= xr; x++) {
      const runIdx = y * width + x
      const px = runIdx * 4
      if (paintSampler !== null) {
        const c = paintSampler(x, y)
        pixels[px] = c.r
        pixels[px + 1] = c.g
        pixels[px + 2] = c.b
        pixels[px + 3] = c.a
      } else {
        pixels[px] = rR
        pixels[px + 1] = rG
        pixels[px + 2] = rB
        pixels[px + 3] = rA
      }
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
          if (lockedPixels !== null && lockedPixels[idx] === 1) continue
          if (!isPixelAllowedByConstraint(constraint, idx)) continue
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

      // Budget enforcement: edge-expand and speckle-fill MUST NOT silently
      // commit a partial polish pass. If applying every collected
      // candidate would push past `maxPixels`, abort the entire algorithm
      // with `max_pixels_exceeded`. The engine wrapper runs us on a
      // working copy so no pixels are committed when this fires — the
      // caller sees `budget_exceeded` and the layer is unchanged.
      if (changedPixelCount + tail > maxPixels) {
        return {
          changedPixelCount: 0, bounds: null,
          skippedReason: 'max_pixels_exceeded',
        }
      }

      for (let i = 0; i < tail; i++) {
        const idx = queue[i]!
        const px = idx * 4
        const xx = idx - Math.floor(idx / width) * width
        const yy = Math.floor(idx / width)
        if (paintSampler !== null) {
          const c = paintSampler(xx, yy)
          pixels[px] = c.r
          pixels[px + 1] = c.g
          pixels[px + 2] = c.b
          pixels[px + 3] = c.a
        } else {
          pixels[px] = rR
          pixels[px + 1] = rG
          pixels[px + 2] = rB
          pixels[px + 3] = rA
        }
        visited[idx] = 1
        if (xx < minX) minX = xx
        if (xx > maxX) maxX = xx
        if (yy < minY) minY = yy
        if (yy > maxY) maxY = yy
        changedPixelCount++
      }
    }
  }

  // Final speckle-fill pass. Walks the dirty bounds and absorbs
  // unfilled pixels that have ≥ N filled neighbors AND match the
  // target color under a forgiving tolerance. The point of this pass
  // is to recover false positives from {@link lineGapClose} — bright
  // pixels at inside corners of the line that the heuristic locked
  // even though they turned out to be interior. We therefore ignore
  // `lockedPixels` here: being surrounded by fill is independent
  // proof that the lock was wrong. The constraint mask and color
  // tolerance still apply, so this pass cannot eat actual line ink
  // (whose colour is far from target) and respects user-supplied
  // region limits.
  const speckPasses = Math.max(0, Math.floor(input.speckleFill ?? 0))
  if (speckPasses > 0 && changedPixelCount > 0) {
    const speckTol = clampTolerance(
      input.speckleFillTolerance ?? DEFAULT_SPECKLE_FILL_TOLERANCE,
    )
    const speckMin = Math.max(1, Math.min(8,
      Math.floor(input.speckleFillNeighbors ?? DEFAULT_SPECKLE_FILL_NEIGHBORS)))

    for (let pass = 0; pass < speckPasses; pass++) {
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
          if (!isPixelAllowedByConstraint(constraint, idx)) continue
          // Count filled (visited) 8-way neighbors.
          let filled = 0
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue
              const nx = x + dx
              const ny = y + dy
              if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
              if (visited[ny * width + nx] === 1) filled++
            }
          }
          if (filled < speckMin) continue
          // Forgiving color match against target — protects the line.
          if (!channelsWithinTolerance(pixels, idx * 4, tR, tG, tB, tA, speckTol)) continue
          push(idx)
        }
      }

      if (tail === 0) break

      // Same explicit budget rule as edge-expand: never partially commit.
      if (changedPixelCount + tail > maxPixels) {
        return {
          changedPixelCount: 0, bounds: null,
          skippedReason: 'max_pixels_exceeded',
        }
      }

      for (let i = 0; i < tail; i++) {
        const idx = queue[i]!
        const px = idx * 4
        const xx = idx - Math.floor(idx / width) * width
        const yy = Math.floor(idx / width)
        if (paintSampler !== null) {
          const c = paintSampler(xx, yy)
          pixels[px] = c.r
          pixels[px + 1] = c.g
          pixels[px + 2] = c.b
          pixels[px + 3] = c.a
        } else {
          pixels[px] = rR
          pixels[px + 1] = rG
          pixels[px + 2] = rB
          pixels[px + 3] = rA
        }
        visited[idx] = 1
        if (xx < minX) minX = xx
        if (xx > maxX) maxX = xx
        if (yy < minY) minY = yy
        if (yy > maxY) maxY = yy
        changedPixelCount++
      }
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

/**
 * Pre-fill helper: walk the layer and lock off bright pixels that are
 * surrounded by dark neighbors. The result is a 1-byte-per-pixel mask
 * suitable to pass as {@link FillAlgorithmInput.lockedPixels}.
 *
 * Heuristic: a pixel is "dark" if every RGB channel is below
 * `darkThreshold`. A bright pixel becomes locked when at least
 * `darkNeighborCount` of its 8 cardinal+diagonal neighbors are dark or
 * already-locked. Successive passes can chain through already-locked
 * pixels, which closes 2-pixel-wide gaps; a single pass handles
 * isolated 1-pixel dots inside a line.
 *
 * Out-of-bounds neighbors are treated as bright (i.e. they don't
 * contribute to the dark count). This means edge pixels are never
 * accidentally locked just because the document ends next to them.
 */
export const computeLineGapMask = (
  pixels: Uint8Array, width: number, height: number, opts?: {
    readonly passes?: number
    readonly darkThreshold?: number
    readonly darkNeighborCount?: number
  },
): Uint8Array => {
  const passes = Math.max(1, Math.floor(opts?.passes ?? 1))
  const darkThreshold = clampTolerance(opts?.darkThreshold ?? DEFAULT_LINE_GAP_DARK_THRESHOLD)
  const darkNeighborCount = Math.max(0, Math.floor(opts?.darkNeighborCount ?? DEFAULT_LINE_GAP_DARK_NEIGHBORS))
  const total = width * height
  const isDark = new Uint8Array(total)
  for (let i = 0; i < total; i++) {
    const px = i * 4
    if (pixels[px]! < darkThreshold &&
        pixels[px + 1]! < darkThreshold &&
        pixels[px + 2]! < darkThreshold) {
      isDark[i] = 1
    }
  }
  const locked = new Uint8Array(total)
  for (let pass = 0; pass < passes; pass++) {
    // Snapshot the lock state at the start of each pass. Using a frozen
    // view for the neighbor count keeps the heuristic stable: without
    // it, pixels just locked at low (x,y) bleed into the count for
    // pixels at higher (x,y) within the same pass, which cascades the
    // lock through any bright region (so even pixels far from a line
    // edge would lock after one sweep). Multi-pass propagation is the
    // intended way to chain across wider gaps.
    const snapshot = pass === 0 ? null : new Uint8Array(locked)
    let added = 0
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x
        if (isDark[idx] === 1 || locked[idx] === 1) continue
        let count = 0
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue
            const nx = x + dx
            const ny = y + dy
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
            const ni = ny * width + nx
            if (isDark[ni] === 1) { count++; continue }
            if (snapshot !== null && snapshot[ni] === 1) count++
          }
        }
        if (count >= darkNeighborCount) {
          locked[idx] = 1
          added++
        }
      }
    }
    if (added === 0) break
  }
  return locked
}
