import { describe, it, expect } from 'vitest'
import { MemoryUsageTracker } from '../../src/diagnostics/memory-usage-tracker.js'

describe('MemoryUsageTracker', () => {
  it('sums all categories into totalBytes', () => {
    const m = new MemoryUsageTracker()
    m.setLayers(1000, 2)
    m.setActiveStroke(500)
    m.setScratchPool(250, 3)
    m.setBrushTextures(100, 1)
    m.setHistory(50)
    const s = m.snapshot()
    expect(s.totalBytes).toBe(1900)
    expect(s.layerCount).toBe(2)
    expect(s.scratchSlotCount).toBe(3)
    expect(s.brushTextureCount).toBe(1)
  })

  it('reset zeros everything', () => {
    const m = new MemoryUsageTracker()
    m.setLayers(100, 1)
    m.setHistory(200)
    m.reset()
    const s = m.snapshot()
    expect(s.totalBytes).toBe(0)
    expect(s.layerCount).toBe(0)
  })

  it('clamps negative inputs to zero', () => {
    const m = new MemoryUsageTracker()
    m.setLayers(-10, -5)
    m.setHistory(-1)
    const s = m.snapshot()
    expect(s.layerTextureBytes).toBe(0)
    expect(s.layerCount).toBe(0)
    expect(s.historyBytes).toBe(0)
  })
})
