import { describe, it, expect } from 'vitest'
import { createPerformanceManager } from '../../src/performance/manager.js'

describe('PerformanceManager', () => {
  it('starts at the classifyTier-derived tier by default', () => {
    const m = createPerformanceManager({
      signals: {
        hardwareConcurrency: 1,
        gpu: { renderer: 'llvmpipe' },
      },
    })
    expect(m.getTier()).toBe('low')
  })

  it('honours forcedTier over auto-detection', () => {
    const m = createPerformanceManager({
      forcedTier: 'high',
      signals: { hardwareConcurrency: 1, gpu: { renderer: 'llvmpipe' } },
    })
    expect(m.getTier()).toBe('high')
  })

  it('exposes feature flags matching the current tier', () => {
    const m = createPerformanceManager({ forcedTier: 'low' })
    expect(m.getFeatures().allowTextures).toBe(false)
  })

  it('notifies subscribers when tier changes via setTier', () => {
    const m = createPerformanceManager({ forcedTier: 'high' })
    const log: string[] = []
    const off = m.subscribe(t => log.push(t))
    m.setTier('low')
    m.setTier('low') // no-op
    expect(log).toEqual(['low'])
    off()
    m.setTier('medium')
    expect(log).toEqual(['low'])
  })

  it('downgrades based on sustained slow frame timings', () => {
    const m = createPerformanceManager({
      signals: {
        hardwareConcurrency: 8, deviceMemoryGB: 16,
        gpu: { renderer: 'Apple M1 Max', maxTextureSize: 16384 },
      },
    })
    expect(m.getTier()).toBe('high')
    for (let i = 0; i < 60; i++) m.recordFrameTime(80)
    expect(m.getTier()).toBe('low')
  })

  it('does not upgrade solely based on frame timing', () => {
    const m = createPerformanceManager({
      signals: { hardwareConcurrency: 1, gpu: { renderer: 'llvmpipe' } },
    })
    expect(m.getTier()).toBe('low')
    for (let i = 0; i < 200; i++) m.recordFrameTime(8)
    expect(m.getTier()).toBe('low')
  })
})
