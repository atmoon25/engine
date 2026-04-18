import type { ProcessedPoint } from './point-history.js'
import { hypot } from '../util/math.js'

export type DecimationDecision = 'emit' | 'skip'

export type DecimationOptions = {
  /** Minimum distance from the last kept point to keep a new one (document px). */
  readonly minDistance: number
  /** Max cross-track deviation from the straight line previous→current
   *  below which the mid point is considered colinear and gets skipped. */
  readonly colinearTolerance: number
}

/**
 * Returns 'skip' when the incoming sample is so close to the previous kept
 * sample that it would only produce near-duplicate stamps. The stamp
 * generator uses this to drop high-frequency noise on modern trackpads.
 */
export const decimateSample = (
  previousKept: ProcessedPoint | null,
  incoming: ProcessedPoint,
  opts: DecimationOptions,
): DecimationDecision => {
  if (!previousKept) return 'emit'
  const d = hypot(incoming.x - previousKept.x, incoming.y - previousKept.y)
  if (d < opts.minDistance) return 'skip'
  return 'emit'
}

/**
 * Deviation of point `mid` from the line segment `a→b`, measured in document
 * space. Used to collapse colinear runs in post-processing.
 */
export const perpendicularDeviation = (
  a: ProcessedPoint,
  mid: ProcessedPoint,
  b: ProcessedPoint,
): number => {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = hypot(dx, dy)
  if (len === 0) return hypot(mid.x - a.x, mid.y - a.y)
  const cross = Math.abs(dx * (a.y - mid.y) - (a.x - mid.x) * dy)
  return cross / len
}

/**
 * Prunes a point run by removing interior points that are approximately
 * colinear with their neighbors (Ramer–Douglas–Peucker on a fixed window).
 * Operates on a flat array for simplicity.
 */
export const decimateRun = (
  points: readonly ProcessedPoint[],
  opts: DecimationOptions,
): readonly ProcessedPoint[] => {
  if (points.length <= 2) return points
  const out: ProcessedPoint[] = []
  const first = points[0]
  if (!first) return points
  out.push(first)
  for (let i = 1; i < points.length - 1; i++) {
    const prev = out[out.length - 1]
    const cur = points[i]
    const next = points[i + 1]
    if (!prev || !cur || !next) continue
    const dev = perpendicularDeviation(prev, cur, next)
    const distFromPrev = hypot(cur.x - prev.x, cur.y - prev.y)
    if (dev > opts.colinearTolerance || distFromPrev >= opts.minDistance) {
      out.push(cur)
    }
  }
  const last = points[points.length - 1]
  if (last) out.push(last)
  return out
}
