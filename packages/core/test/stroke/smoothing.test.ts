import { describe, it, expect } from 'vitest'
import { applySmoothing } from '../../src/stroke/smoothing.js'

describe('applySmoothing', () => {
  it('none returns the raw point', () => {
    const r = applySmoothing('none', { x: 5, y: 7, timestamp: 1, pressure: 0.5 }, null, undefined)
    expect(r.point).toEqual({ x: 5, y: 7, timestamp: 1, pressure: 0.5 })
  })

  it('ema with no previous returns raw', () => {
    const r = applySmoothing('ema', { x: 5, y: 7, timestamp: 1, pressure: 0.5 }, null, { mode: 'ema', amount: 0.5 })
    expect(r.point.x).toBe(5)
  })

  it('ema averages toward the previous point', () => {
    const prev = { x: 0, y: 0, timestamp: 0, pressure: 0 }
    const next = { x: 10, y: 0, timestamp: 10, pressure: 1 }
    const r = applySmoothing('ema', next, prev, { mode: 'ema', amount: 0.5 })
    expect(r.point.x).toBeCloseTo(5, 6)
  })

  it('warns on unsupported modes', () => {
    const r = applySmoothing('catmull', { x: 0, y: 0, timestamp: 0, pressure: 0 }, null, { mode: 'catmull' })
    expect(r.warning?.code).toBe('unsupported_feature')
  })

  it('amount=0 short-circuits to raw passthrough', () => {
    const prev = { x: 0, y: 0, timestamp: 0, pressure: 0 }
    const next = { x: 10, y: 10, timestamp: 5, pressure: 1 }
    const r = applySmoothing('ema', next, prev, { mode: 'ema', amount: 0 })
    expect(r.point).toEqual(next)
  })

  it('amount>=1 still progresses toward the raw sample (does not freeze)', () => {
    const prev = { x: 0, y: 0, timestamp: 0, pressure: 0 }
    const next = { x: 10, y: 0, timestamp: 5, pressure: 1 }
    const r = applySmoothing('ema', next, prev, { mode: 'ema', amount: 1 })
    expect(r.point.x).toBeGreaterThan(0)
    expect(r.point.x).toBeLessThan(10)
  })

  it('pressure is smoothed together with position', () => {
    const prev = { x: 0, y: 0, timestamp: 0, pressure: 0.2 }
    const next = { x: 10, y: 0, timestamp: 1, pressure: 0.8 }
    const r = applySmoothing('ema', next, prev, { mode: 'ema', amount: 0.5 })
    expect(r.point.pressure).toBeCloseTo(0.5, 3)
  })

  it('timestamp tracks raw sample even when position lags', () => {
    const prev = { x: 0, y: 0, timestamp: 0, pressure: 0 }
    const next = { x: 100, y: 0, timestamp: 42, pressure: 1 }
    const r = applySmoothing('ema', next, prev, { mode: 'ema', amount: 0.9 })
    expect(r.point.timestamp).toBe(42)
  })
})
