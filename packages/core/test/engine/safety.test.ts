import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId, layerId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { beginEvent, endEvent } from '../helpers/input-fixtures.js'

const brush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 10, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

const setup = () => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer })
  engine.createDocument({ id: documentId('d'), name: 'D', size: { width: 100, height: 100 }, background: 'transparent' })
  engine.registerBrush(brush)
  const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!lr.ok) throw new Error('addLayer failed')
  engine.setActiveLayer(lr.value.layerId)
  return { engine, renderer, layerId: lr.value.layerId }
}

describe('engine safety', () => {
  it('blocks undo while a stroke is active', () => {
    const { engine, layerId: lid } = setup()
    const r = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: lid },
      beginEvent(0, 0, 0),
    )
    expect(r.ok).toBe(true)
    const u = engine.undo()
    expect(u.ok).toBe(false)
    if (!u.ok) expect(u.error.code).toBe('blocked')
  })

  it('begin on locked layer is blocked', () => {
    const { engine, layerId: lid } = setup()
    engine.setLayerLocked(lid, true)
    const r = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: lid },
      beginEvent(0, 0, 0),
    )
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('blocked')
  })

  it('begin on missing layer is missing_target', () => {
    const { engine } = setup()
    const r = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layerId('NOPE') },
      beginEvent(0, 0, 0),
    )
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('missing_target')
  })

  it('cancel removes active stroke without recording a stroke history entry', () => {
    const { engine, layerId: lid } = setup()
    const r = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: lid },
      beginEvent(0, 0, 0),
    )
    if (!r.ok) throw new Error('begin failed')
    engine.cancelStroke(r.value.strokeId)
    // After cancel, the only undoable entry is the `add_layer` from setup.
    const first = engine.undo()
    expect(first.ok).toBe(true)
    const second = engine.undo()
    expect(second.ok).toBe(false)
  })

  it('finalize creates a stroke history entry and undoes back', () => {
    const { engine, renderer, layerId: lid } = setup()
    const r = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: lid },
      beginEvent(0, 0, 0),
    )
    if (!r.ok) throw new Error('begin failed')
    engine.appendInput(r.value.strokeId, {
      kind: 'move',
      samples: [
        { pointerId: 1, pointerType: 'mouse', phase: 'move', x: 10, y: 0, timestamp: 5, pressure: 0.5, tiltX: 0, tiltY: 0, isPrimary: true },
      ],
    })
    engine.finalizeStroke(r.value.strokeId, endEvent(10, 0, 10))
    const u = engine.undo()
    expect(u.ok).toBe(true)
    expect(renderer.calls).toContain('discardActiveStroke:' + r.value.strokeId)
  })
})
