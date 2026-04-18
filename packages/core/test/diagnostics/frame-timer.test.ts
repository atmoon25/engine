import { describe, it, expect } from 'vitest'
import { FrameTimer } from '../../src/diagnostics/frame-timer.js'

describe('FrameTimer', () => {
  it('returns zeroed stats with no samples', () => {
    const t = new FrameTimer()
    const s = t.stats()
    expect(s.sampledFrames).toBe(0)
    expect(s.averageMs).toBe(0)
    expect(s.p95Ms).toBe(0)
    expect(s.lastFrameMs).toBe(0)
    expect(s.longestFrameMs).toBe(0)
  })

  it('records and computes average and p95', () => {
    const t = new FrameTimer()
    for (let i = 0; i < 100; i++) t.record(16)
    t.record(50) // a slow frame — lifts p95
    const s = t.stats()
    expect(s.sampledFrames).toBe(101)
    expect(s.averageMs).toBeGreaterThan(16)
    expect(s.averageMs).toBeLessThan(17)
    expect(s.p95Ms).toBeGreaterThanOrEqual(16)
    expect(s.longestFrameMs).toBe(50)
    expect(s.lastFrameMs).toBe(50)
  })

  it('rejects non-finite and negative values', () => {
    const t = new FrameTimer()
    t.record(Number.NaN)
    t.record(Number.POSITIVE_INFINITY)
    t.record(-5)
    expect(t.stats().sampledFrames).toBe(0)
  })

  it('window bounds memory — at most 120 samples retained', () => {
    const t = new FrameTimer()
    for (let i = 0; i < 500; i++) t.record(10 + (i % 5))
    expect(t.stats().sampledFrames).toBe(120)
  })

  it('reset clears all state', () => {
    const t = new FrameTimer()
    for (let i = 0; i < 20; i++) t.record(20)
    t.reset()
    const s = t.stats()
    expect(s.sampledFrames).toBe(0)
    expect(s.longestFrameMs).toBe(0)
  })
})
