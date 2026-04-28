import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { beginEvent, endEvent, moveEvent } from '../helpers/input-fixtures.js'

const brush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 6, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

const makeEngine = () => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer })
  engine.createDocument({
    id: documentId('d'), name: 'D', size: { width: 200, height: 200 }, background: 'transparent',
  })
  engine.registerBrush(brush)
  const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!lr.ok) throw new Error('setup')
  return { engine, renderer, layerId: lr.value.layerId }
}

describe('phase 5 — stroke lifecycle invariants', () => {
  it('finalize composites to the persistent layer AND pushes exactly one history entry', () => {
    const { engine, renderer, layerId } = makeEngine()
    const r = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId },
      beginEvent(0, 0, 0),
    )
    if (!r.ok) throw new Error('begin')
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 10, y: 0, t: 5 }]))
    engine.finalizeStroke(r.value.strokeId, endEvent(20, 0, 10))
    // Renderer observed the composite call exactly once for this stroke.
    const composites = renderer.calls.filter(c => c.startsWith(`composite:${r.value.strokeId}->`))
    expect(composites.length).toBe(1)
    // Undo pops the single stroke entry (add_layer history still sits below).
    expect(engine.undo().ok).toBe(true)
    // A second undo pops the add_layer — nothing beyond.
    expect(engine.undo().ok).toBe(true)
    expect(engine.undo().ok).toBe(false)
  })

  it('cancel discards the active visual, writes no composite, and produces no history entry', () => {
    const { engine, renderer, layerId } = makeEngine()
    // Establish a known baseline: one stroke finalized → 1 stroke entry + 1 add_layer.
    const warmup = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId },
      beginEvent(0, 0, 0),
    )
    if (!warmup.ok) throw new Error('begin')
    engine.finalizeStroke(warmup.value.strokeId, endEvent(1, 0, 2))
    const compositesBefore = renderer.calls.filter(c => c.startsWith('composite:')).length
    // Now start a stroke and cancel it.
    const r = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId },
      beginEvent(50, 50, 10),
    )
    if (!r.ok) throw new Error('begin2')
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 60, y: 50, t: 11 }]))
    engine.cancelStroke(r.value.strokeId)
    // No new composite call.
    const compositesAfter = renderer.calls.filter(c => c.startsWith('composite:')).length
    expect(compositesAfter).toBe(compositesBefore)
    // Renderer saw discardActiveStroke for the cancelled stroke.
    expect(renderer.calls.some(c => c === `discardActiveStroke:${r.value.strokeId}`)).toBe(true)
    // Undo/redo behavior: popping the warmup stroke + add_layer is all that exists.
    expect(engine.undo().ok).toBe(true) // stroke
    expect(engine.undo().ok).toBe(true) // add_layer
    expect(engine.undo().ok).toBe(false)
  })

  it('beginStroke is rejected for locked layers', () => {
    const { engine, layerId } = makeEngine()
    expect(engine.setLayerLocked(layerId, true).ok).toBe(true)
    const r = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId },
      beginEvent(0, 0, 0),
    )
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('blocked')
  })

  it('beginStroke targeting a group layer returns invalid_state', () => {
    const { engine } = makeEngine()
    const group = engine.addLayer({ kind: 'group', name: 'G' })
    if (!group.ok) throw new Error('group')
    const r = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: group.value.layerId },
      beginEvent(0, 0, 0),
    )
    expect(r.ok).toBe(false)
  })
})
