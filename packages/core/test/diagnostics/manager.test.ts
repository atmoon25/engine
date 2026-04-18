import { describe, it, expect } from 'vitest'
import { DiagnosticsManager } from '../../src/diagnostics/manager.js'

describe('DiagnosticsManager', () => {
  it('is disabled by default and drops recordings silently', () => {
    const m = new DiagnosticsManager()
    expect(m.isEnabled()).toBe(false)
    m.recordFrame(20)
    m.recordStrokeLatency(10)
    expect(m.frameTimer.stats().sampledFrames).toBe(0)
    expect(m.strokeLatency.stats().sampledStrokes).toBe(0)
  })

  it('enabling begins recording and emits enabled event', () => {
    const m = new DiagnosticsManager()
    const seen: string[] = []
    m.on('enabled', () => seen.push('enabled'))
    m.setEnabled(true)
    expect(seen).toEqual(['enabled'])
    m.recordFrame(20)
    expect(m.frameTimer.stats().sampledFrames).toBe(1)
  })

  it('disable resets internal timers and emits disabled event', () => {
    const m = new DiagnosticsManager()
    m.setEnabled(true)
    m.recordFrame(20)
    const seen: string[] = []
    m.on('disabled', () => seen.push('disabled'))
    m.setEnabled(false)
    expect(seen).toEqual(['disabled'])
    expect(m.frameTimer.stats().sampledFrames).toBe(0)
  })

  it('emits frame events only while enabled', () => {
    const m = new DiagnosticsManager()
    let frames = 0
    m.on('frame', () => frames++)
    m.recordFrame(16) // disabled → dropped
    expect(frames).toBe(0)
    m.setEnabled(true)
    m.recordFrame(16)
    m.recordFrame(20)
    expect(frames).toBe(2)
  })

  it('degradation events fire only while enabled', () => {
    const m = new DiagnosticsManager()
    const payloads: unknown[] = []
    m.on('degradation', p => payloads.push(p))
    m.emitDegradation({ active: true, reason: 'slow_frames', averageFrameMs: 40 })
    expect(payloads.length).toBe(0)
    m.setEnabled(true)
    m.emitDegradation({ active: true, reason: 'slow_frames', averageFrameMs: 40 })
    expect(payloads.length).toBe(1)
  })

  it('listener unsubscribe removes the handler', () => {
    const m = new DiagnosticsManager()
    m.setEnabled(true)
    let count = 0
    const off = m.on('frame', () => count++)
    m.recordFrame(10)
    off()
    m.recordFrame(10)
    expect(count).toBe(1)
  })

  it('snapshot returns all three timer snapshots + enabled', () => {
    const m = new DiagnosticsManager()
    m.setEnabled(true)
    m.recordFrame(12)
    m.recordStrokeLatency(3)
    m.memory.setLayers(1000, 2)
    const s = m.snapshot()
    expect(s.enabled).toBe(true)
    expect(s.frame.sampledFrames).toBe(1)
    expect(s.strokeLatency.sampledStrokes).toBe(1)
    expect(s.memory.layerCount).toBe(2)
  })
})
