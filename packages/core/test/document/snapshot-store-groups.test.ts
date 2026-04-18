import { describe, it, expect } from 'vitest'
import { SnapshotStore } from '../../src/document/snapshot-store.js'
import { createLayer } from '../../src/document/layer-factory.js'
import { documentId, layerId } from '../../src/types/ids.js'

describe('snapshot-store group helpers', () => {
  it('placementOf returns null index for missing layers', () => {
    const s = new SnapshotStore({
      id: documentId('d'), name: 'D', size: { width: 10, height: 10 }, background: 'transparent',
    })
    expect(s.placementOf(layerId('ghost'))).toBeNull()
  })

  it('placementOf returns parent/index for nested children', () => {
    const s = new SnapshotStore({
      id: documentId('d'), name: 'D', size: { width: 10, height: 10 }, background: 'transparent',
    })
    const group = createLayer({ kind: 'group', name: 'G' })
    const paint = createLayer({ kind: 'paint_raster', name: 'P' })
    s.addLayer(group)
    s.addLayer(paint)
    s.moveLayer(paint.id, { parentGroupId: group.id, index: 0 })
    const p = s.placementOf(paint.id)
    expect(p).toEqual({ parentGroupId: group.id, index: 0 })
  })

  it('reorderLayerInParent handles in-group reorder without touching top-level order', () => {
    const s = new SnapshotStore({
      id: documentId('d'), name: 'D', size: { width: 10, height: 10 }, background: 'transparent',
    })
    const group = createLayer({ kind: 'group', name: 'G' })
    const a = createLayer({ kind: 'paint_raster', name: 'A' })
    const b = createLayer({ kind: 'paint_raster', name: 'B' })
    s.addLayer(group)
    s.addLayer(a)
    s.addLayer(b)
    s.moveLayer(a.id, { parentGroupId: group.id, index: 0 })
    s.moveLayer(b.id, { parentGroupId: group.id, index: 1 })
    const topOrderBefore = [...s.getSnapshot().layerOrder]
    s.reorderLayerInParent(a.id, 1)
    const g = s.getSnapshot().layers.find(l => l.id === group.id)
    expect(g?.kind === 'group' && g.children[0] === b.id).toBe(true)
    expect(s.getSnapshot().layerOrder).toEqual(topOrderBefore)
  })

  it('moveLayer returns null when moving into a non-group target', () => {
    const s = new SnapshotStore({
      id: documentId('d'), name: 'D', size: { width: 10, height: 10 }, background: 'transparent',
    })
    const a = createLayer({ kind: 'paint_raster', name: 'A' })
    const b = createLayer({ kind: 'paint_raster', name: 'B' })
    s.addLayer(a)
    s.addLayer(b)
    // Trying to parent a under b (which is a paint layer) is invalid.
    expect(s.moveLayer(a.id, { parentGroupId: b.id, index: 0 })).toBeNull()
  })
})
