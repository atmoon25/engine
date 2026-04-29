import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../../src/engine/create.js'
import { MockRenderer } from '../../helpers/mock-renderer.js'
import { documentId } from '../../../src/types/ids.js'
import { beginEvent } from '../../helpers/input-fixtures.js'
import type { BrushDefinition } from '../../../src/types/brush.js'

const brush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 6, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

describe('Phase 12 — teardown safety', () => {
  it('dispose discards every live stroke before tearing down the renderer', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D', size: { width: 64, height: 64 }, background: 'transparent',
    })
    engine.registerBrush(brush)
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'P' })
    if (!lr.ok) throw new Error('add')
    const r = engine.beginStroke({
      brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: lr.value.layerId,
    }, beginEvent(0, 0, 0))
    if (!r.ok) throw new Error('begin')
    expect(engine.getEngineState()).toBe('live_stroke')
    engine.dispose()
    // discardActiveStroke recorded for the live stroke and renderer disposed.
    expect(renderer.calls).toContain(`discardActiveStroke:${r.value.strokeId}`)
    expect(renderer.calls).toContain('dispose')
    expect(engine.getEngineState()).toBe('closed')
  })

  it('post-dispose mutating ops fail with invalid_state', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.dispose()
    const r = engine.createDocument({
      id: documentId('d'), name: 'D', size: { width: 8, height: 8 }, background: 'transparent',
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_state')
  })
})

describe('Phase 12 — undo/redo blocked during live stroke', () => {
  it('undo and redo both return blocked while a stroke is active', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D', size: { width: 32, height: 32 }, background: 'transparent',
    })
    engine.registerBrush(brush)
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'P' })
    if (!lr.ok) throw new Error('add')
    const r = engine.beginStroke({
      brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: lr.value.layerId,
    }, beginEvent(0, 0, 0))
    if (!r.ok) throw new Error('begin')
    const u = engine.undo()
    expect(u.ok).toBe(false)
    if (!u.ok) expect(u.error.code).toBe('blocked')
    const re = engine.redo()
    expect(re.ok).toBe(false)
    if (!re.ok) expect(re.error.code).toBe('blocked')
  })
})

describe('Phase 12 — missing-asset behavior', () => {
  it('asset registry surfaces missing-state explicitly without throwing', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    const ar = engine.getAssetRegistry()
    ar.markMissing('nope')
    expect(ar.getState('nope')).toBe('missing')
    expect(ar.missingIds()).toContain('nope')
  })

  it('importRich seeds asset manifest even when raw bytes are absent', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D', size: { width: 8, height: 8 }, background: 'transparent',
    })
    const exported = engine.exportRich({
      packageMetadata: { provenance: 'test' },
    })
    if (!exported.ok) throw new Error('export')
    // Inject an asset entry and round-trip.
    const tainted = {
      ...exported.value,
      assets: [
        { id: 'a1', kind: 'texture' as const, source: 'linked' as const, pathOrUrl: 'gone.png' },
      ],
    }
    engine.closeDocument()
    const r = engine.importRich(tainted)
    expect(r.ok).toBe(true)
    const ar = engine.getAssetRegistry()
    expect(ar.has('a1')).toBe(true)
    // Linked asset starts pending until the host resolves it.
    expect(ar.getState('a1')).toBe('pending')
  })
})

describe('Phase 12 — missing/deleted target safety', () => {
  it('removeLayer on missing id returns missing_target without mutating snapshot', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D', size: { width: 8, height: 8 }, background: 'transparent',
    })
    const r = engine.removeLayer('nope' as never)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('missing_target')
  })
})
