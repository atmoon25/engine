import { describe, it, expect } from 'vitest'
import { HistoryStore } from '../../src/history/store.js'
import { layerId } from '../../src/types/ids.js'
import type { HistoryPayload } from '../../src/types/history.js'

const makePayload = (bytes: number): HistoryPayload => ({
  kind: 'paint_raster_tile_delta',
  data: {
    layerId: layerId('L'),
    tiles: [{ tileX: 0, tileY: 0, tileSize: 0, pixels: new Uint8Array(bytes) }],
  },
})

describe('HistoryStore', () => {
  it('records and undoes one entry at a time', () => {
    const store = new HistoryStore({ maxBytes: 1024 })
    store.record({
      kind: 'stroke',
      affectedLayerIds: [layerId('L')],
      undoPayload: makePayload(10),
      redoPayload: makePayload(10),
      approxBytes: 20,
    })
    expect(store.hasUndo()).toBe(true)
    expect(store.hasRedo()).toBe(false)
    store.undo()
    expect(store.hasUndo()).toBe(false)
    expect(store.hasRedo()).toBe(true)
    store.redo()
    expect(store.hasUndo()).toBe(true)
    expect(store.hasRedo()).toBe(false)
  })

  it('clears redo stack on new record', () => {
    const store = new HistoryStore()
    store.record({ kind: 'a', affectedLayerIds: [], undoPayload: makePayload(1), redoPayload: makePayload(1), approxBytes: 1 })
    store.undo()
    store.record({ kind: 'b', affectedLayerIds: [], undoPayload: makePayload(1), redoPayload: makePayload(1), approxBytes: 1 })
    expect(store.hasRedo()).toBe(false)
  })

  it('groups transaction entries on commit', () => {
    const store = new HistoryStore()
    const tx = store.beginTransaction('group')
    store.record({ kind: 'a', affectedLayerIds: [], undoPayload: makePayload(1), redoPayload: makePayload(1), approxBytes: 1 })
    store.record({ kind: 'b', affectedLayerIds: [], undoPayload: makePayload(1), redoPayload: makePayload(1), approxBytes: 1 })
    store.commitTransaction(tx)
    expect(store.size()).toBe(2)
  })

  it('evicts oldest entries when over byte budget', () => {
    const store = new HistoryStore({ maxBytes: 10 })
    for (let i = 0; i < 5; i++) {
      store.record({ kind: 'k', affectedLayerIds: [], undoPayload: makePayload(4), redoPayload: makePayload(4), approxBytes: 4 })
    }
    expect(store.byteUsage()).toBeLessThanOrEqual(10)
  })

  it('blocks undo/redo while in a transaction', () => {
    const store = new HistoryStore()
    store.record({ kind: 'a', affectedLayerIds: [], undoPayload: makePayload(1), redoPayload: makePayload(1), approxBytes: 1 })
    store.beginTransaction('t')
    expect(store.undo()).toBeNull()
    expect(store.redo()).toBeNull()
  })
})
