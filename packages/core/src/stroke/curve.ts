import type { BrushDynamicsCurvePoint } from '../types/brush.js'

/**
 * Linear-interpolate a sorted list of (input, output) control points at the
 * given x. Values outside the domain clamp to the first/last point so curves
 * cannot produce surprises at saturating inputs like pressure = 0 or 1.
 */
export const evaluateCurve = (
  points: readonly BrushDynamicsCurvePoint[],
  x: number,
): number => {
  const n = points.length
  if (n === 0) return 0
  if (n === 1) return points[0]!.output
  if (x <= points[0]!.input) return points[0]!.output
  if (x >= points[n - 1]!.input) return points[n - 1]!.output
  for (let i = 1; i < n; i++) {
    const a = points[i - 1]!
    const b = points[i]!
    if (x <= b.input) {
      const span = b.input - a.input
      if (span <= 0) return b.output
      const t = (x - a.input) / span
      return a.output + (b.output - a.output) * t
    }
  }
  return points[n - 1]!.output
}
