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
  engine.createDocument({ id: documentId('d'), name: 'D', size: { width: 100, height: 100 }, background: 'transparent' })
  engine.registerBrush(brush)
  return { engine, renderer }
}

describe('phase 8 — history coverage', () => {
  it('transaction rollback reverts layer-add side-effects', () => {
    const { engine } = makeEngine()
    const initial = engine.getSnapshot()!.layers.length
    const tx = engine.beginTransaction('add-batch')
    if (!tx.ok) throw new Error('tx')
    engine.addLayer({ kind: 'paint_raster', name: 'A' })
    engine.addLayer({ kind: 'paint_raster', name: 'B' })
    const beforeRollback = engine.getSnapshot()!.layers.length
    expect(beforeRollback).toBe(initial + 2)
    engine.rollbackTransaction(tx.value.transactionId)
    expect(engine.getSnapshot()!.layers.length).toBe(initial)
  })

  it('a new action after undo clears the redo stack', () => {
    const { engine } = makeEngine()
    const a = engine.addLayer({ kind: 'paint_raster', name: 'A' })
    if (!a.ok) throw new Error('a')
    expect(engine.undo().ok).toBe(true)
    // Undo made `redo` available.
    // Committing a new action must invalidate it.
    const b = engine.addLayer({ kind: 'paint_raster', name: 'B' })
    if (!b.ok) throw new Error('b')
    expect(engine.redo().ok).toBe(false)
  })

  it('undo and redo are blocked while a stroke is active', () => {
    const { engine } = makeEngine()
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('layer')
    const r = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: lr.value.layerId },
      beginEvent(0, 0, 0),
    )
    if (!r.ok) throw new Error('begin')
    const u = engine.undo()
    expect(u.ok).toBe(false)
    if (!u.ok) expect(u.error.code).toBe('blocked')
    const re = engine.redo()
    expect(re.ok).toBe(false)
    if (!re.ok) expect(re.error.code).toBe('blocked')
    engine.cancelStroke(r.value.strokeId)
  })

  it('eviction caps the undo stack when the maxEntries budget is exceeded', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer, history: { maxBytes: 1_000_000, maxEntries: 2 } })
    engine.createDocument({ id: documentId('d'), name: 'D', size: { width: 10, height: 10 }, background: 'transparent' })
    engine.addLayer({ kind: 'paint_raster', name: 'A' })
    engine.addLayer({ kind: 'paint_raster', name: 'B' })
    engine.addLayer({ kind: 'paint_raster', name: 'C' })
    // With maxEntries=2, the oldest (A) is evicted — only B and C remain.
    let count = 0
    while (engine.undo().ok) count++
    expect(count).toBe(2)
  })

  it('transaction commits merge operations into the undo stack in order', () => {
    const { engine } = makeEngine()
    const tx = engine.beginTransaction('batch')
    if (!tx.ok) throw new Error('tx')
    const a = engine.addLayer({ kind: 'paint_raster', name: 'A' })
    const b = engine.addLayer({ kind: 'paint_raster', name: 'B' })
    if (!a.ok || !b.ok) throw new Error('layers')
    engine.commitTransaction(tx.value.transactionId)
    expect(engine.getSnapshot()!.layers.length).toBe(2)
    // Undo pops the entries in reverse order (B first, then A).
    expect(engine.undo().ok).toBe(true)
    expect(engine.getSnapshot()!.layers.length).toBe(1)
    expect(engine.undo().ok).toBe(true)
    expect(engine.getSnapshot()!.layers.length).toBe(0)
  })

  it('finalized stroke creates exactly one history entry (the stroke boundary)', () => {
    const { engine } = makeEngine()
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('layer')
    const r = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: lr.value.layerId },
      beginEvent(0, 0, 0),
    )
    if (!r.ok) throw new Error('begin')
    // Many appends during the stroke — none should create history entries.
    for (let i = 1; i < 20; i++) {
      engine.appendInput(r.value.strokeId, moveEvent([{ x: i, y: 0, t: i }]))
    }
    engine.finalizeStroke(r.value.strokeId, endEvent(20, 0, 20))
    // One undo pops the stroke, one pops the add_layer. The third fails.
    expect(engine.undo().ok).toBe(true)
    expect(engine.undo().ok).toBe(true)
    expect(engine.undo().ok).toBe(false)
  })
})
