import { describe, it, expect } from 'vitest'
import { evaluateCurve } from '../../src/stroke/curve.js'

describe('evaluateCurve', () => {
  it('returns 0 for an empty curve', () => {
    expect(evaluateCurve([], 0.5)).toBe(0)
  })

  it('returns the single point for a singleton curve', () => {
    expect(evaluateCurve([{ input: 0.3, output: 0.7 }], 0.1)).toBe(0.7)
    expect(evaluateCurve([{ input: 0.3, output: 0.7 }], 1)).toBe(0.7)
  })

  it('clamps to endpoints outside the domain', () => {
    const pts = [
      { input: 0, output: 0.2 },
      { input: 1, output: 0.9 },
    ]
    expect(evaluateCurve(pts, -1)).toBeCloseTo(0.2)
    expect(evaluateCurve(pts, 2)).toBeCloseTo(0.9)
  })

  it('linearly interpolates between adjacent points', () => {
    const pts = [
      { input: 0, output: 0 },
      { input: 1, output: 2 },
    ]
    expect(evaluateCurve(pts, 0.5)).toBeCloseTo(1)
    expect(evaluateCurve(pts, 0.25)).toBeCloseTo(0.5)
  })

  it('selects the right segment in a multi-point curve', () => {
    const pts = [
      { input: 0, output: 0 },
      { input: 0.5, output: 1 },
      { input: 1, output: 0 },
    ]
    expect(evaluateCurve(pts, 0.25)).toBeCloseTo(0.5)
    expect(evaluateCurve(pts, 0.5)).toBeCloseTo(1)
    expect(evaluateCurve(pts, 0.75)).toBeCloseTo(0.5)
  })

  it('handles zero-width spans gracefully', () => {
    const pts = [
      { input: 0, output: 0 },
      { input: 0.5, output: 1 },
      { input: 0.5, output: 0.5 },
      { input: 1, output: 0 },
    ]
    // At exactly the repeated input we fall through to the later segment,
    // so evaluation must still terminate and return a finite number.
    const v = evaluateCurve(pts, 0.5)
    expect(Number.isFinite(v)).toBe(true)
  })
})
