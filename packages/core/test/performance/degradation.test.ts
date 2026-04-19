import { describe, it, expect } from 'vitest'
import { createPerformanceManager } from '../../src/performance/manager.js'

describe('PerformanceManager — degradation', () => {
  it('does not degrade under normal frame times', () => {
    const m = createPerformanceManager({ forcedTier: 'high' })
    for (let i = 0; i < 30; i++) m.recordFrameTime(16)
    expect(m.isDegraded()).toBe(false)
    expect(m.getFeatures().allowTextures).toBe(true)
  })

  it('flips into degraded state after a single slow frame', () => {
    const m = createPerformanceManager({ forcedTier: 'high' })
    m.recordFrameTime(40) // 40ms > default 33ms threshold
    expect(m.isDegraded()).toBe(true)
    const features = m.getFeatures()
    expect(features.allowTextures).toBe(false)
    expect(features.allowStampJitter).toBe(false)
    expect(features.minSpacingFactor).toBeGreaterThanOrEqual(0.12)
  })

  it('recovers after 3 consecutive fast frames', () => {
    const m = createPerformanceManager({ forcedTier: 'high' })
    m.recordFrameTime(50) // slow → degraded
    expect(m.isDegraded()).toBe(true)
    m.recordFrameTime(15)
    m.recordFrameTime(15)
    expect(m.isDegraded()).toBe(true) // not yet
    m.recordFrameTime(15)
    expect(m.isDegraded()).toBe(false)
    expect(m.getFeatures().allowTextures).toBe(true)
  })

  it('a mid frame in between does not reset the recovery streak prematurely', () => {
    const m = createPerformanceManager({ forcedTier: 'high' })
    m.recordFrameTime(40)
    m.recordFrameTime(15)
    m.recordFrameTime(15)
    m.recordFrameTime(25) // neither fast nor slow — keeps degradation state unchanged
    expect(m.isDegraded()).toBe(true)
    m.recordFrameTime(15)
    m.recordFrameTime(15)
    m.recordFrameTime(15)
    expect(m.isDegraded()).toBe(false)
  })

  it('subscribeDegradation notifies on transition', () => {
    const m = createPerformanceManager({ forcedTier: 'high' })
    const log: boolean[] = []
    m.subscribeDegradation(state => log.push(state.active))
    m.recordFrameTime(40)
    m.recordFrameTime(15)
    m.recordFrameTime(15)
    m.recordFrameTime(15)
    expect(log).toEqual([true, false])
  })

  it('custom degradation and recovery thresholds honoured', () => {
    const m = createPerformanceManager({
      forcedTier: 'high',
      degradationFrameMs: 50,
      recoveryFrameMs: 10,
      recoveryFrameCount: 2,
    })
    m.recordFrameTime(40) // below new threshold of 50
    expect(m.isDegraded()).toBe(false)
    m.recordFrameTime(60)
    expect(m.isDegraded()).toBe(true)
    m.recordFrameTime(8)
    m.recordFrameTime(8)
    expect(m.isDegraded()).toBe(false)
  })

  it('ignores wall-clock gaps longer than maxFrameMs (tab idle / inter-render pause)', () => {
    const m = createPerformanceManager({ forcedTier: 'high' })
    // Simulate seconds elapsing between two user-triggered renders — common
    // in the visual-tests panel, which only re-renders on preset change or
    // replay click. Without the cap this registers as one catastrophic frame
    // and permanently strips brush.texture from subsequent strokes.
    m.recordFrameTime(2000)
    expect(m.isDegraded()).toBe(false)
    expect(m.getFeatures().allowTextures).toBe(true)
  })

  it('respects custom maxFrameMs', () => {
    const m = createPerformanceManager({ forcedTier: 'high', maxFrameMs: 100 })
    m.recordFrameTime(150) // above cap — ignored
    expect(m.isDegraded()).toBe(false)
    m.recordFrameTime(60) // real slow frame, below cap, above degradation threshold
    expect(m.isDegraded()).toBe(true)
  })

  it('degraded features remain more conservative than the base tier', () => {
    const m = createPerformanceManager({ forcedTier: 'high' })
    const base = m.getBaseFeatures()
    m.recordFrameTime(60)
    const degraded = m.getFeatures()
    expect(degraded.maxStampsPerBatch).toBeLessThan(base.maxStampsPerBatch)
    expect(degraded.minSpacingFactor).toBeGreaterThan(base.minSpacingFactor)
    expect(degraded.smoothingQualityScale).toBeLessThanOrEqual(base.smoothingQualityScale)
  })
})

describe('PerformanceManager — memory-aware clamping', () => {
  it('low device memory shrinks maxStampsPerBatch', () => {
    const m = createPerformanceManager({
      forcedTier: 'high',
      signals: { hardwareConcurrency: 8, deviceMemoryGB: 2 },
    })
    const features = m.getFeatures()
    // High tier nominal is 4096 — 2GB cuts it in half or more.
    expect(features.maxStampsPerBatch).toBeLessThanOrEqual(2048)
    expect(features.maxStampsPerBatch).toBeGreaterThanOrEqual(256)
  })

  it('mid device memory applies smaller scale', () => {
    const m = createPerformanceManager({
      forcedTier: 'high',
      signals: { hardwareConcurrency: 8, deviceMemoryGB: 4 },
    })
    const features = m.getFeatures()
    expect(features.maxStampsPerBatch).toBeLessThan(4096)
    expect(features.maxStampsPerBatch).toBeGreaterThan(2048)
  })

  it('healthy device memory keeps nominal batch limit', () => {
    const m = createPerformanceManager({
      forcedTier: 'high',
      signals: { hardwareConcurrency: 8, deviceMemoryGB: 16 },
    })
    expect(m.getFeatures().maxStampsPerBatch).toBe(4096)
  })
})
