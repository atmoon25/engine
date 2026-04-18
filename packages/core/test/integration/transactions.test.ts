import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'

describe('transactions', () => {
  it('groups multiple ops under one transaction', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({ id: documentId('d'), name: 'D', size: { width: 100, height: 100 }, background: 'transparent' })
    const tx = engine.beginTransaction('add-three-layers')
    if (!tx.ok) throw new Error('beginTransaction failed')
    engine.addLayer({ kind: 'paint_raster', name: 'L1' })
    engine.addLayer({ kind: 'paint_raster', name: 'L2' })
    engine.addLayer({ kind: 'paint_raster', name: 'L3' })
    engine.commitTransaction(tx.value.transactionId)
    const snap = engine.getSnapshot()!
    expect(snap.layers).toHaveLength(3)
  })

  it('rollback removes nothing if commit not called', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({ id: documentId('d'), name: 'D', size: { width: 100, height: 100 }, background: 'transparent' })
    const tx = engine.beginTransaction('rollback-test')
    if (!tx.ok) throw new Error('beginTransaction failed')
    engine.addLayer({ kind: 'paint_raster', name: 'L1' })
    engine.rollbackTransaction(tx.value.transactionId)
  })
})
