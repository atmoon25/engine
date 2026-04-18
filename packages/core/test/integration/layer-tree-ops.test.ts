import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'

const makeEngine = () => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer })
  engine.createDocument({
    id: documentId('d'), name: 'D', size: { width: 100, height: 100 }, background: 'transparent',
  })
  return { engine, renderer }
}

describe('phase 7 — layer tree baseline ops', () => {
  it('setLayerBlendMode flips the layer blend and records structural history', () => {
    const { engine } = makeEngine()
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')
    const before = engine.getSnapshot()!.layers[0]!.blendMode
    expect(before).toBe('normal')
    const r = engine.setLayerBlendMode(lr.value.layerId, 'multiply')
    expect(r.ok).toBe(true)
    expect(engine.getSnapshot()!.layers[0]!.blendMode).toBe('multiply')
    // Undo restores the prior blend mode via the set_blend delta.
    expect(engine.undo().ok).toBe(true)
    expect(engine.getSnapshot()!.layers[0]!.blendMode).toBe('normal')
    expect(engine.redo().ok).toBe(true)
    expect(engine.getSnapshot()!.layers[0]!.blendMode).toBe('multiply')
  })

  it('setLayerName round-trips through undo/redo', () => {
    const { engine } = makeEngine()
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'Original' })
    if (!lr.ok) throw new Error('addLayer failed')
    expect(engine.setLayerName(lr.value.layerId, 'Renamed').ok).toBe(true)
    expect(engine.getSnapshot()!.layers[0]!.name).toBe('Renamed')
    engine.undo()
    expect(engine.getSnapshot()!.layers[0]!.name).toBe('Original')
    engine.redo()
    expect(engine.getSnapshot()!.layers[0]!.name).toBe('Renamed')
  })

  it('setLayerName rejects empty strings', () => {
    const { engine } = makeEngine()
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')
    const r = engine.setLayerName(lr.value.layerId, '')
    expect(r.ok).toBe(false)
  })

  it('addLayer can nest a child under a group', () => {
    const { engine } = makeEngine()
    const g = engine.addLayer({ kind: 'group', name: 'G' })
    if (!g.ok) throw new Error('group')
    const child = engine.addLayer({ kind: 'paint_raster', name: 'C', parentGroupId: g.value.layerId })
    if (!child.ok) throw new Error('child')
    const snap = engine.getSnapshot()!
    const group = snap.layers.find(l => l.id === g.value.layerId)!
    expect(group.kind === 'group' && group.children.includes(child.value.layerId)).toBe(true)
    // The child is NOT at top-level layerOrder — it lives inside the group.
    expect(snap.layerOrder.includes(child.value.layerId)).toBe(false)
  })

  it('addLayer rejects a non-group parentGroupId', () => {
    const { engine } = makeEngine()
    const paint = engine.addLayer({ kind: 'paint_raster', name: 'P' })
    if (!paint.ok) throw new Error('paint')
    const bad = engine.addLayer({ kind: 'paint_raster', name: 'Child', parentGroupId: paint.value.layerId })
    expect(bad.ok).toBe(false)
  })

  it('moveLayer relocates a layer between group and top level and round-trips through undo', () => {
    const { engine } = makeEngine()
    const paint = engine.addLayer({ kind: 'paint_raster', name: 'P' })
    const group = engine.addLayer({ kind: 'group', name: 'G' })
    if (!paint.ok || !group.ok) throw new Error('setup')
    // Move paint into group
    const moved = engine.moveLayer(paint.value.layerId, group.value.layerId, 0)
    expect(moved.ok).toBe(true)
    let snap = engine.getSnapshot()!
    expect(snap.layerOrder.includes(paint.value.layerId)).toBe(false)
    const g0 = snap.layers.find(l => l.id === group.value.layerId)!
    expect(g0.kind === 'group' && g0.children[0] === paint.value.layerId).toBe(true)
    // Undo restores paint to its previous top-level slot
    expect(engine.undo().ok).toBe(true)
    snap = engine.getSnapshot()!
    expect(snap.layerOrder.includes(paint.value.layerId)).toBe(true)
    const g1 = snap.layers.find(l => l.id === group.value.layerId)!
    expect(g1.kind === 'group' && g1.children.length === 0).toBe(true)
    // Redo moves it back into the group
    expect(engine.redo().ok).toBe(true)
    snap = engine.getSnapshot()!
    const g2 = snap.layers.find(l => l.id === group.value.layerId)!
    expect(g2.kind === 'group' && g2.children[0] === paint.value.layerId).toBe(true)
  })

  it('moveLayer rejects descent into own subtree', () => {
    const { engine } = makeEngine()
    const outer = engine.addLayer({ kind: 'group', name: 'Outer' })
    const inner = engine.addLayer({ kind: 'group', name: 'Inner' })
    if (!outer.ok || !inner.ok) throw new Error('setup')
    // Nest inner under outer first so outer's subtree contains inner.
    expect(engine.moveLayer(inner.value.layerId, outer.value.layerId, 0).ok).toBe(true)
    // Now try to move outer INTO inner — must reject because that would form a cycle.
    const bad = engine.moveLayer(outer.value.layerId, inner.value.layerId, 0)
    expect(bad.ok).toBe(false)
  })

  it('removeLayer blocks when the target is a non-empty group', () => {
    const { engine } = makeEngine()
    const group = engine.addLayer({ kind: 'group', name: 'G' })
    if (!group.ok) throw new Error('group')
    const child = engine.addLayer({ kind: 'paint_raster', name: 'C', parentGroupId: group.value.layerId })
    if (!child.ok) throw new Error('child')
    const r = engine.removeLayer(group.value.layerId)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('blocked')
  })

  it('reorderLayer works for children inside a group', () => {
    const { engine } = makeEngine()
    const group = engine.addLayer({ kind: 'group', name: 'G' })
    if (!group.ok) throw new Error('group')
    const a = engine.addLayer({ kind: 'paint_raster', name: 'A', parentGroupId: group.value.layerId })
    const b = engine.addLayer({ kind: 'paint_raster', name: 'B', parentGroupId: group.value.layerId })
    if (!a.ok || !b.ok) throw new Error('children')
    // Initially children are [A, B].
    const before = engine.getSnapshot()!.layers.find(l => l.id === group.value.layerId)
    expect(before?.kind === 'group' && before.children[0] === a.value.layerId).toBe(true)
    // Reorder A to index 1 — should become [B, A].
    expect(engine.reorderLayer(a.value.layerId, 1).ok).toBe(true)
    const after = engine.getSnapshot()!.layers.find(l => l.id === group.value.layerId)
    expect(after?.kind === 'group' && after.children[0] === b.value.layerId).toBe(true)
    expect(after?.kind === 'group' && after.children[1] === a.value.layerId).toBe(true)
  })

  it('add_layer delta round-trips parent+index on undo/redo', () => {
    const { engine } = makeEngine()
    const group = engine.addLayer({ kind: 'group', name: 'G' })
    if (!group.ok) throw new Error('group')
    const child = engine.addLayer({ kind: 'paint_raster', name: 'C', parentGroupId: group.value.layerId })
    if (!child.ok) throw new Error('child')
    // Undo the child-add — it disappears from the group's children.
    expect(engine.undo().ok).toBe(true)
    const afterUndo = engine.getSnapshot()!.layers.find(l => l.id === group.value.layerId)
    expect(afterUndo?.kind === 'group' && afterUndo.children.length === 0).toBe(true)
    // Redo re-adds the layer back inside the group at the same index.
    expect(engine.redo().ok).toBe(true)
    const afterRedo = engine.getSnapshot()!.layers.find(l => l.id === group.value.layerId)
    expect(afterRedo?.kind === 'group' && afterRedo.children[0] === child.value.layerId).toBe(true)
  })
})
