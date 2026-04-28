/**
 * Pure pixel-level assertion helpers used by the PaintSource QA harness.
 *
 * Inputs are RGBA8 byte buffers in the engine's tile convention:
 *   - one byte per channel, four channels per pixel (R, G, B, A)
 *   - `tileSize × tileSize` pixels per tile
 *   - row 0 of the buffer is the FBO bottom row, i.e. doc-y =
 *     `tileSize - 1` for tile (0, 0). Helpers that take a binary mask
 *     buffer assume the mask is row-major top-down (doc-y = 0 at row 0)
 *     and translate row indices internally.
 *
 * Helpers are framework-free and side-effect-free so the runtime tests
 * (`*.test.ts`) can exercise them without spinning up an engine.
 */

export type FringeMetrics = {
  /** Number of non-transparent pixels considered. */
  readonly sampleCount: number
  /**
   * Worst observed `max(g, b) - r * 0.10` after byte-space rounding,
   * in [0..255]. Higher values indicate green/blue contamination.
   * Returns 0 when no pixels were sampled.
   */
  readonly maxFringeScore: number
  /** Number of pixels that exceed the fringe threshold. */
  readonly fringePixelCount: number
}

export type PreviewFinalParityMetrics = {
  /** Pixels that were non-transparent in the preview snapshot. */
  readonly comparedPixelCount: number
  /** Of those, how many disagree with the committed final tile. */
  readonly mismatchPixelCount: number
}

/**
 * Count pixels in the tile whose alpha byte is greater than zero.
 * Returns 0 for an all-transparent tile.
 */
export const countNonTransparentPixels = (
  tile: Uint8Array,
  tileSize: number,
): number => {
  const totalPixels = tileSize * tileSize
  let count = 0
  for (let i = 0; i < totalPixels; i++) {
    if ((tile[i * 4 + 3] ?? 0) > 0) count++
  }
  return count
}

/**
 * Translate a tile-local (col, fboRow) into a document-local (x, y)
 * pair. `tileX` and `tileY` are the integer tile coordinates the
 * engine emits in its preview / write callbacks.
 */
const docCoordsForTilePixel = (
  tileX: number,
  tileY: number,
  tileSize: number,
  col: number,
  fboRow: number,
): { x: number; y: number } => {
  const x = tileX * tileSize + col
  // FBO row 0 is the bottom of the tile; doc-y row 0 is the top.
  const y = tileY * tileSize + (tileSize - 1 - fboRow)
  return { x, y }
}

/**
 * Count non-transparent pixels in the tile that fall outside the
 * supplied binary mask. The mask is row-major top-down; bytes set to
 * 0 are blocked, anything else is allowed. Pixels outside the mask's
 * width × height bounds also count as outside.
 */
export const countPixelsOutsideMask = (
  tile: Uint8Array,
  tileSize: number,
  tileX: number,
  tileY: number,
  mask: Uint8Array,
  maskWidth: number,
  maskHeight: number,
): number => {
  let count = 0
  for (let row = 0; row < tileSize; row++) {
    for (let col = 0; col < tileSize; col++) {
      const idx = (row * tileSize + col) * 4
      const a = tile[idx + 3] ?? 0
      if (a === 0) continue
      const { x, y } = docCoordsForTilePixel(tileX, tileY, tileSize, col, row)
      if (x < 0 || y < 0 || x >= maskWidth || y >= maskHeight) {
        count++
        continue
      }
      const mb = mask[y * maskWidth + x] ?? 0
      if (mb === 0) count++
    }
  }
  return count
}

/**
 * Count non-transparent pixels in the tile that fall inside the
 * supplied binary mask. Mask convention matches
 * {@link countPixelsOutsideMask}.
 */
export const countPixelsInsideMask = (
  tile: Uint8Array,
  tileSize: number,
  tileX: number,
  tileY: number,
  mask: Uint8Array,
  maskWidth: number,
  maskHeight: number,
): number => {
  let count = 0
  for (let row = 0; row < tileSize; row++) {
    for (let col = 0; col < tileSize; col++) {
      const idx = (row * tileSize + col) * 4
      const a = tile[idx + 3] ?? 0
      if (a === 0) continue
      const { x, y } = docCoordsForTilePixel(tileX, tileY, tileSize, col, row)
      if (x < 0 || y < 0 || x >= maskWidth || y >= maskHeight) continue
      const mb = mask[y * maskWidth + x] ?? 0
      if (mb !== 0) count++
    }
  }
  return count
}

/**
 * Detect green/blue fringe on a solid-red PaintSource stroke. For
 * each non-transparent pixel we compute the worst over-budget byte
 * by which g or b exceeds the per-channel threshold
 * `max(2, r * 0.10)`. Anything above 0 is a fringe pixel.
 *
 * Premultiplied tiles satisfy R ≤ A; the absolute byte threshold
 * floor of 2 prevents tiny rounding artifacts on translucent edges
 * from registering as fringe.
 */
export const measureRedFringe = (tile: Uint8Array): FringeMetrics => {
  let sampleCount = 0
  let maxFringeScore = 0
  let fringePixelCount = 0
  for (let i = 0; i < tile.length; i += 4) {
    const a = tile[i + 3] ?? 0
    if (a === 0) continue
    sampleCount++
    const r = tile[i] ?? 0
    const g = tile[i + 1] ?? 0
    const b = tile[i + 2] ?? 0
    const threshold = Math.max(2, Math.floor(r * 0.10))
    const overG = g - threshold
    const overB = b - threshold
    const worst = Math.max(overG, overB)
    if (worst > 0) {
      fringePixelCount++
      if (worst > maxFringeScore) maxFringeScore = worst
    }
  }
  return { sampleCount, maxFringeScore, fringePixelCount }
}

/**
 * Compare a preview tile snapshot against the committed final tile.
 * Only pixels that were non-transparent in the preview are compared —
 * the engine guarantees preview and final share the same colored
 * bytes for those pixels.
 *
 * `tolerance` is the maximum allowed per-channel byte delta. 0
 * requires exact equality (mock renderer). A small tolerance lets
 * GPU renderers absorb texture-format rounding without false
 * negatives.
 */
export const comparePreviewToFinal = (
  preview: Uint8Array,
  final: Uint8Array,
  tolerance = 0,
): PreviewFinalParityMetrics => {
  let comparedPixelCount = 0
  let mismatchPixelCount = 0
  const len = Math.min(preview.length, final.length)
  for (let i = 0; i < len; i += 4) {
    const pa = preview[i + 3] ?? 0
    if (pa === 0) continue
    comparedPixelCount++
    const dr = Math.abs((preview[i] ?? 0) - (final[i] ?? 0))
    const dg = Math.abs((preview[i + 1] ?? 0) - (final[i + 1] ?? 0))
    const db = Math.abs((preview[i + 2] ?? 0) - (final[i + 2] ?? 0))
    const da = Math.abs(pa - (final[i + 3] ?? 0))
    if (dr > tolerance || dg > tolerance || db > tolerance || da > tolerance) {
      mismatchPixelCount++
    }
  }
  return { comparedPixelCount, mismatchPixelCount }
}

/**
 * Byte-equality test useful for undo / redo round-trip checks.
 * Returns `true` when `a.length === b.length` and every byte matches.
 */
export const tilesEqual = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return false
  }
  return true
}

/**
 * Premultiplied-alpha invariant: every per-pixel R/G/B byte must be
 * less than or equal to the alpha byte. The renderer's compositor
 * relies on this; preview-tile uploads that violate it cause the
 * pen-up brightness pop the harness exists to catch.
 *
 * Returns the number of violating pixels. A 1-byte slack absorbs
 * Math.round() differences between separate channels.
 */
export const countPremultiplicationViolations = (
  tile: Uint8Array,
  slack = 1,
): number => {
  let violations = 0
  for (let i = 0; i < tile.length; i += 4) {
    const a = tile[i + 3] ?? 0
    if (a === 0) continue
    const r = tile[i] ?? 0
    const g = tile[i + 1] ?? 0
    const b = tile[i + 2] ?? 0
    if (r > a + slack || g > a + slack || b > a + slack) violations++
  }
  return violations
}

/**
 * Sum the absolute per-channel byte delta across two equally sized
 * tiles. Useful for "are these two scenarios visibly different"
 * comparisons (sampling-space comparison scenarios). Returns 0 for
 * byte-identical tiles.
 */
export const totalAbsoluteByteDelta = (
  a: Uint8Array,
  b: Uint8Array,
): number => {
  if (a.length !== b.length) return Number.POSITIVE_INFINITY
  let sum = 0
  for (let i = 0; i < a.length; i++) {
    sum += Math.abs((a[i] ?? 0) - (b[i] ?? 0))
  }
  return sum
}
