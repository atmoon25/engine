import { describe, it, expect } from 'vitest'
import { SnapshotStore } from '../../src/document/snapshot-store.js'
import { createLayer } from '../../src/document/layer-factory.js'
import { documentId } from '../../src/types/ids.js'

const baseDef = () => ({
  id: documentId('doc1'),
  name: 'Doc',
  size: { width: 100, height: 100 },
  background: 'transparent' as const,
})

describe('SnapshotStore', () => {
  it('starts with no layers and no active layer', () => {
    const store = new SnapshotStore(baseDef())
    const snap = store.getSnapshot()
    expect(snap.layers).toEqual([])
    expect(snap.activeLayerId).toBeNull()
  })

  it('addLayer appends and sets active when first', () => {
    const store = new SnapshotStore(baseDef())
    const layer = createLayer({ kind: 'paint_raster', name: 'L1' })
    store.addLayer(layer)
    const snap = store.getSnapshot()
    expect(snap.layers).toHaveLength(1)
    expect(snap.activeLayerId).toBe(layer.id)
    expect(snap.layerOrder).toEqual([layer.id])
  })

  it('removeLayer deletes and clears active when needed', () => {
    const store = new SnapshotStore(baseDef())
    const a = createLayer({ kind: 'paint_raster', name: 'A' })
    const b = createLayer({ kind: 'paint_raster', name: 'B' })
    store.addLayer(a); store.addLayer(b)
    store.setActiveLayer(b.id)
    const result = store.removeLayer(b.id)
    expect(result?.index).toBe(1)
    expect(store.getSnapshot().activeLayerId).toBe(a.id)
    expect(store.getSnapshot().layers).toHaveLength(1)
  })

  it('reorderLayer moves an id', () => {
    const store = new SnapshotStore(baseDef())
    const a = createLayer({ kind: 'paint_raster', name: 'A' })
    const b = createLayer({ kind: 'paint_raster', name: 'B' })
    const c = createLayer({ kind: 'paint_raster', name: 'C' })
    store.addLayer(a); store.addLayer(b); store.addLayer(c)
    const r = store.reorderLayer(a.id, 2)
    expect(r).toEqual({ fromIndex: 0, toIndex: 2 })
    expect(store.getSnapshot().layerOrder).toEqual([b.id, c.id, a.id])
  })

  it('setLayerProp updates immutably', () => {
    const store = new SnapshotStore(baseDef())
    const a = createLayer({ kind: 'paint_raster', name: 'A' })
    store.addLayer(a)
    const before = store.getSnapshot()
    store.setLayerProp(a.id, 'opacity', 0.5)
    const after = store.getSnapshot()
    expect(after).not.toBe(before)
    expect(after.layers[0]?.opacity).toBe(0.5)
    expect(before.layers[0]?.opacity).toBe(1)
  })

  it('setLayerMaterialParams updates only material raster layers', () => {
    const store = new SnapshotStore(baseDef())
    const paint = createLayer({ kind: 'paint_raster', name: 'paint' })
    const wet = createLayer({
      kind: 'material_raster',
      name: 'wet',
      materialFamily: 'watercolor',
      materialParams: { paperId: 'cold-press-140', paperGrainStrength: 0.5 },
    })
    store.addLayer(paint)
    store.addLayer(wet)

    expect(store.setLayerMaterialParams(paint.id, { paperId: 'rough-300' })).toBeNull()
    const result = store.setLayerMaterialParams(wet.id, {
      paperId: 'rough-300',
      paperGrainStrength: 0.85,
    })

    expect(result?.previous).toEqual({ paperId: 'cold-press-140', paperGrainStrength: 0.5 })
    expect(result?.next).toEqual({ paperId: 'rough-300', paperGrainStrength: 0.85 })
    const layer = store.getSnapshot().layers.find(l => l.id === wet.id)
    expect(layer?.kind).toBe('material_raster')
    if (layer?.kind === 'material_raster') {
      expect(layer.materialParams).toEqual({ paperId: 'rough-300', paperGrainStrength: 0.85 })
    }
  })
})
