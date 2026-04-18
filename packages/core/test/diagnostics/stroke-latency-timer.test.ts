import { describe, it, expect } from 'vitest'
import { StrokeLatencyTimer } from '../../src/diagnostics/stroke-latency-timer.js'

describe('StrokeLatencyTimer', () => {
  it('starts empty', () => {
    const t = new StrokeLatencyTimer()
    const s = t.stats()
    expect(s.sampledStrokes).toBe(0)
    expect(s.worstMs).toBe(0)
  })

  it('tracks latest, worst and p95', () => {
    const t = new StrokeLatencyTimer()
    for (let i = 0; i < 10; i++) t.record(5)
    for (let i = 0; i < 10; i++) t.record(40)
    const s = t.stats()
    expect(s.worstMs).toBe(40)
    expect(s.lastLatencyMs).toBe(40)
    expect(s.sampledStrokes).toBe(20)
    // p95 of a 20-element sample with half at 40 should land on 40.
    expect(s.p95Ms).toBe(40)
  })

  it('reset zeros state', () => {
    const t = new StrokeLatencyTimer()
    t.record(10)
    t.reset()
    expect(t.stats().sampledStrokes).toBe(0)
    expect(t.stats().worstMs).toBe(0)
  })

  it('ignores invalid inputs', () => {
    const t = new StrokeLatencyTimer()
    t.record(Number.NaN)
    t.record(-1)
    t.record(Number.POSITIVE_INFINITY)
    expect(t.stats().sampledStrokes).toBe(0)
  })
})
