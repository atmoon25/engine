import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'

const brush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 10, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

describe('engine lifecycle', () => {
  it('creates a document and adds a layer', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    const created = engine.createDocument({
      id: documentId('d1'), name: 'D', size: { width: 100, height: 100 },
      background: 'transparent',
    })
    expect(created.ok).toBe(true)
    const layer = engine.addLayer({ kind: 'paint_raster', name: 'L1' })
    expect(layer.ok).toBe(true)
    if (layer.ok) {
      const set = engine.setActiveLayer(layer.value.layerId)
      expect(set.ok).toBe(true)
    }
  })

  it('rejects double createDocument', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({ id: documentId('d1'), name: 'D', size: { width: 10, height: 10 }, background: 'transparent' })
    const r = engine.createDocument({ id: documentId('d2'), name: 'D2', size: { width: 10, height: 10 }, background: 'transparent' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_state')
  })

  it('register brush and round-trip getBrush', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    const r = engine.registerBrush(brush)
    expect(r.ok).toBe(true)
    expect(engine.getBrush('b1')?.id).toBe('b1')
    expect(engine.getBrush('nope')).toBeNull()
  })

  it('rejects invalid brush', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    const r = engine.registerBrush({ ...brush, stamp: { size: -1, opacity: 1 } })
    expect(r.ok).toBe(false)
  })
})
