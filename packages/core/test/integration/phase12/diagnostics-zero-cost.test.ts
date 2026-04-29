import { describe, it, expect, vi } from 'vitest'
import { createDrawingEngine } from '../../../src/engine/create.js'
import { MockRenderer } from '../../helpers/mock-renderer.js'
import { documentId } from '../../../src/types/ids.js'
import { beginEvent, endEvent, moveEvent } from '../../helpers/input-fixtures.js'
import type { BrushDefinition } from '../../../src/types/brush.js'

const brush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 6, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

describe('Phase 13 — diagnostics opt-in is zero-cost when disabled', () => {
  it('does not emit any diagnostics events while disabled', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D', size: { width: 32, height: 32 }, background: 'transparent',
    })
    engine.registerBrush(brush)
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'P' })
    if (!lr.ok) throw new Error('add')

    const diagnostics = engine.getDiagnostics()
    expect(diagnostics.isEnabled()).toBe(false)
    const onFrame = vi.fn()
    const onLatency = vi.fn()
    diagnostics.on('frame', onFrame)
    diagnostics.on('stroke_latency', onLatency)

    const stroke = engine.beginStroke({
      brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: lr.value.layerId,
    }, beginEvent(0, 0, 0))
    if (!stroke.ok) throw new Error('begin')
    engine.appendInput(stroke.value.strokeId, moveEvent([{ x: 5, y: 0, t: 1 }]))
    engine.finalizeStroke(stroke.value.strokeId, endEvent(10, 0, 2))
    engine.requestRender()

    expect(onFrame).not.toHaveBeenCalled()
    expect(onLatency).not.toHaveBeenCalled()
  })

  it('begins emitting events once explicitly enabled', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D', size: { width: 32, height: 32 }, background: 'transparent',
    })
    engine.registerBrush(brush)
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'P' })
    if (!lr.ok) throw new Error('add')

    const diagnostics = engine.getDiagnostics()
    diagnostics.setEnabled(true)
    const onLatency = vi.fn()
    diagnostics.on('stroke_latency', onLatency)

    const stroke = engine.beginStroke({
      brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: lr.value.layerId,
    }, beginEvent(0, 0, 0))
    if (!stroke.ok) throw new Error('begin')
    engine.appendInput(stroke.value.strokeId, moveEvent([{ x: 5, y: 0, t: 1 }]))
    engine.finalizeStroke(stroke.value.strokeId, endEvent(10, 0, 2))
    expect(onLatency).toHaveBeenCalled()
  })
})
