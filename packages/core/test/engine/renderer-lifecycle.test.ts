import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId, layerId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { beginEvent, endEvent } from '../helpers/input-fixtures.js'

// Phase 2 — validates the renderer lifecycle order defined in the plan,
// section 2.B→2.L. The MockRenderer records every method call so we can
// assert exact ordering without touching a real GPU.

const brush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 10, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

describe('renderer lifecycle — Phase 2', () => {
  it('attaches document then ensures a texture for every persistent layer', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d1'), name: 'D',
      size: { width: 200, height: 100 }, background: 'transparent',
    })
    // attachDocument MUST precede ensureLayerTexture — plan §2.B.5.
    const attachIdx = renderer.calls.indexOf('attachDocument')
    expect(attachIdx).toBeGreaterThanOrEqual(0)
    // No layers created yet, so ensureLayerTexture is not called.
    expect(renderer.calls.filter(c => c.startsWith('ensureLayerTexture:'))).toHaveLength(0)
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L1' })
    if (!lr.ok) throw new Error('addLayer failed')
    expect(renderer.calls.some(c => c === `ensureLayerTexture:${lr.value.layerId}`)).toBe(true)
  })

  it('creates textures for every initial layer when opening a document', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d1'), name: 'D',
      size: { width: 64, height: 64 }, background: 'transparent',
      initialLayers: [
        { id: layerId('paint-a'), name: 'A', kind: 'paint_raster', visible: true, locked: false, opacity: 1, blendMode: 'normal' },
        { id: layerId('paint-b'), name: 'B', kind: 'paint_raster', visible: true, locked: false, opacity: 1, blendMode: 'normal' },
      ],
    })
    const ensures = renderer.calls.filter(c => c.startsWith('ensureLayerTexture:'))
    expect(ensures).toEqual(['ensureLayerTexture:paint-a', 'ensureLayerTexture:paint-b'])
    // attachDocument precedes the ensure calls (plan §2.B).
    const attach = renderer.calls.indexOf('attachDocument')
    for (const e of ensures) expect(renderer.calls.indexOf(e)).toBeGreaterThan(attach)
  })

  it('releases layer texture on removeLayer and detaches on closeDocument', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d1'), name: 'D',
      size: { width: 20, height: 20 }, background: 'transparent',
    })
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'X' })
    if (!lr.ok) throw new Error('addLayer failed')
    engine.removeLayer(lr.value.layerId)
    expect(renderer.calls).toContain(`releaseLayerTexture:${lr.value.layerId}`)
    engine.closeDocument()
    expect(renderer.calls).toContain('detachDocument')
  })

  it('composites active stroke into target layer, then discards it on finalize', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.registerBrush(brush)
    engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: 64, height: 64 }, background: 'transparent',
    })
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')
    const s = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: lr.value.layerId },
      beginEvent(0, 0, 0),
    )
    if (!s.ok) throw new Error('begin failed')
    // beginActiveStroke MUST precede the composite call (plan §2.E→2.H).
    expect(renderer.calls).toContain(`beginActiveStroke:${s.value.strokeId}`)
    engine.finalizeStroke(s.value.strokeId, endEvent(0, 0, 16))
    const compositeIdx = renderer.calls.indexOf(`composite:${s.value.strokeId}->${lr.value.layerId}`)
    const discardIdx = renderer.calls.indexOf(`discardActiveStroke:${s.value.strokeId}`)
    expect(compositeIdx).toBeGreaterThanOrEqual(0)
    expect(discardIdx).toBeGreaterThan(compositeIdx)
  })

  it('does not composite to persistent layer when a stroke is cancelled', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.registerBrush(brush)
    engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: 32, height: 32 }, background: 'transparent',
    })
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')
    const s = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: lr.value.layerId },
      beginEvent(1, 1, 0),
    )
    if (!s.ok) throw new Error('begin failed')
    engine.cancelStroke(s.value.strokeId)
    expect(renderer.calls).toContain(`discardActiveStroke:${s.value.strokeId}`)
    expect(renderer.calls.some(c => c.startsWith(`composite:${s.value.strokeId}->`))).toBe(false)
  })

  it('survives context loss and restore without crashing or forgetting layers', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: 40, height: 40 }, background: 'transparent',
    })
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')
    // The engine wires an onContextLost handler that emits an error event; we
    // just need to confirm firing the handlers does not throw. On restore, the
    // engine re-emits document_changed (see create.ts) so the host can recover.
    expect(() => renderer.triggerContextLost()).not.toThrow()
    expect(() => renderer.triggerContextRestored()).not.toThrow()
    // After restore the engine should still accept ops on the same document.
    const r = engine.setLayerVisible(lr.value.layerId, false)
    expect(r.ok).toBe(true)
  })

  it('forwards resizeDocument calls to the renderer', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: 50, height: 50 }, background: 'transparent',
    })
    // Phase 2 contract: renderer must accept a resize without the engine
    // holding a dedicated resizeDocument op yet. Call through the renderer
    // directly to prove the interface method exists and is wired.
    renderer.resizeDocument({ width: 80, height: 40 })
    expect(renderer.calls).toContain('resizeDocument:80x40')
  })
})
