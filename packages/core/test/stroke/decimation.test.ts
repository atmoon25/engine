import { describe, it, expect } from 'vitest'
import {
  decimateSample, decimateRun, perpendicularDeviation,
} from '../../src/stroke/decimation.js'

const pt = (x: number, y: number) => ({ x, y, timestamp: 0, pressure: 0.5 })

describe('decimateSample', () => {
  it('emits when there is no prior kept sample', () => {
    expect(decimateSample(null, pt(0, 0), { minDistance: 1, colinearTolerance: 0 })).toBe('emit')
  })

  it('skips samples within minDistance of the previous kept one', () => {
    const prev = pt(0, 0)
    expect(decimateSample(prev, pt(0.2, 0), { minDistance: 1, colinearTolerance: 0 })).toBe('skip')
    expect(decimateSample(prev, pt(1.0, 0), { minDistance: 1, colinearTolerance: 0 })).toBe('emit')
  })
})

describe('perpendicularDeviation', () => {
  it('is zero for perfectly colinear points', () => {
    expect(perpendicularDeviation(pt(0, 0), pt(5, 0), pt(10, 0))).toBeCloseTo(0, 6)
  })

  it('measures cross-track distance for off-line points', () => {
    expect(perpendicularDeviation(pt(0, 0), pt(5, 3), pt(10, 0))).toBeCloseTo(3, 6)
  })

  it('falls back to distance-from-start when start and end coincide', () => {
    expect(perpendicularDeviation(pt(0, 0), pt(3, 4), pt(0, 0))).toBeCloseTo(5, 6)
  })
})

describe('decimateRun', () => {
  it('keeps short runs unchanged', () => {
    const run = [pt(0, 0), pt(1, 1)]
    expect(decimateRun(run, { minDistance: 0.5, colinearTolerance: 0.1 })).toHaveLength(2)
  })

  it('drops colinear mid-points when deviation is below tolerance', () => {
    const run = [pt(0, 0), pt(1, 0), pt(2, 0), pt(3, 0)]
    const out = decimateRun(run, { minDistance: 10, colinearTolerance: 0.01 })
    expect(out).toHaveLength(2)
    expect(out[0]).toEqual(run[0])
    expect(out[1]).toEqual(run[3])
  })

  it('keeps curvature changes beyond tolerance', () => {
    const run = [pt(0, 0), pt(1, 2), pt(2, 0)]
    const out = decimateRun(run, { minDistance: 10, colinearTolerance: 0.1 })
    expect(out).toHaveLength(3)
  })

  it('keeps widely-spaced colinear points because distance gates them', () => {
    const run = [pt(0, 0), pt(10, 0), pt(20, 0)]
    const out = decimateRun(run, { minDistance: 5, colinearTolerance: 0.01 })
    expect(out).toHaveLength(3)
  })
})
