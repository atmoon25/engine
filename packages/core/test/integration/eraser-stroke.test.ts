import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { eraserPreset, pencilPreset } from '../../src/brush/presets.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import { beginEvent, moveEvent, endEvent } from '../helpers/input-fixtures.js'

describe('eraser shares the paint pipeline', () => {
  const setup = () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'),
      name: 'D',
      size: { width: 200, height: 200 },
      background: 'transparent',
    })
    engine.registerBrush(pencilPreset)
    engine.registerBrush(eraserPreset)
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')
    return { renderer, engine, layerId: lr.value.layerId }
  }

  it('produces destination-out blend mode in the locked config when erasing', () => {
    const { renderer, engine, layerId } = setup()
    const r = engine.beginStroke(
      { brushId: eraserPreset.id, color: { r: 0, g: 0, b: 0, a: 1 }, toolMode: 'erase', layerId },
      beginEvent(0, 0, 0),
    )
    if (!r.ok) throw new Error('beginStroke failed')
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 10, y: 0, t: 5 }]))
    engine.finalizeStroke(r.value.strokeId, endEvent(10, 0, 10))
    const log = renderer.getActiveConfigLog()
    expect(log).toHaveLength(1)
    expect(log[0]!.config.resolvedBlendMode).toBe('destination-out')
    expect(log[0]!.config.resolvedToolMode).toBe('erase')
  })

  it('paint stroke and erase stroke produce two distinct undo entries', () => {
    const { engine, layerId } = setup()
    // Paint stroke
    const a = engine.beginStroke(
      { brushId: pencilPreset.id, color: { r: 0, g: 0, b: 0, a: 1 }, toolMode: 'draw', layerId },
      beginEvent(0, 0, 0),
    )
    if (!a.ok) throw new Error('beginStroke (paint) failed')
    engine.appendInput(a.value.strokeId, moveEvent([{ x: 5, y: 0, t: 5 }]))
    engine.finalizeStroke(a.value.strokeId, endEvent(5, 0, 10))
    // Erase stroke
    const b = engine.beginStroke(
      { brushId: eraserPreset.id, color: { r: 0, g: 0, b: 0, a: 1 }, toolMode: 'erase', layerId },
      beginEvent(2, 0, 100),
    )
    if (!b.ok) throw new Error('beginStroke (erase) failed')
    engine.appendInput(b.value.strokeId, moveEvent([{ x: 8, y: 0, t: 105 }]))
    engine.finalizeStroke(b.value.strokeId, endEvent(8, 0, 110))

    // Two undo calls succeed independently — one entry per stroke.
    const u1 = engine.undo()
    expect(u1.ok).toBe(true)
    const u2 = engine.undo()
    expect(u2.ok).toBe(true)
    const u3 = engine.undo() // structural add_layer entry
    expect(u3.ok).toBe(true)
    const u4 = engine.undo() // nothing left
    expect(u4.ok).toBe(false)
  })

  it('erase stroke registers as a single undo + redo unit', () => {
    const { engine, layerId } = setup()
    const r = engine.beginStroke(
      { brushId: eraserPreset.id, color: { r: 0, g: 0, b: 0, a: 1 }, toolMode: 'erase', layerId },
      beginEvent(0, 0, 0),
    )
    if (!r.ok) throw new Error('beginStroke failed')
    engine.appendInput(r.value.strokeId, moveEvent([
      { x: 4, y: 0, t: 5 }, { x: 8, y: 0, t: 10 }, { x: 12, y: 0, t: 15 },
    ]))
    engine.finalizeStroke(r.value.strokeId, endEvent(12, 0, 20))
    expect(engine.undo().ok).toBe(true)
    expect(engine.redo().ok).toBe(true)
  })
})
