import type { ResolvedRasterConstraint } from '../types/constraint.js'

/**
 * Per-pixel allowance check for a resolved constraint. Hot path used by
 * fill traversal and per-pixel masked composite.
 *
 * `pixelIndex` must be `y * width + x` against the constraint's own
 * dimensions (which the engine guarantees match the document at op
 * start). No bounds checking — callers feeding out-of-range indexes
 * are a programmer error.
 */
export const isPixelAllowedByConstraint = (
  constraint: ResolvedRasterConstraint,
  pixelIndex: number,
): boolean => {
  if (constraint.kind === 'none') return true
  if (constraint.kind === 'alpha-lock') {
    // v1 stub. The resolver returns `unsupported_feature` before any
    // operation reaches this evaluator with `alpha-lock`, so this branch
    // exists only for type completeness.
    return true
  }
  const allowedByMask = constraint.data[pixelIndex] === 1
  return constraint.mode === 'inside' ? allowedByMask : !allowedByMask
}

/**
 * Coordinate-space convenience. Out-of-bounds points always return
 * `false` — there is no document pixel to write there.
 *
 * `width` / `height` parameters are the document dimensions; in v1 they
 * are guaranteed equal to the constraint's own dimensions but the
 * argument is kept explicit because callers usually have these values
 * already in hand.
 */
export const isPointAllowedByConstraint = (
  constraint: ResolvedRasterConstraint,
  x: number,
  y: number,
  width: number,
  height: number,
): boolean => {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  if (xi < 0 || yi < 0 || xi >= width || yi >= height) return false
  if (constraint.kind === 'none') return true
  if (constraint.kind === 'alpha-lock') return true
  return isPixelAllowedByConstraint(constraint, yi * constraint.width + xi)
}
