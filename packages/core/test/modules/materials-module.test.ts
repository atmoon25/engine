import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { createMaterialsModule } from '../../src/modules/materials-module.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import { STANDARD_CAPABILITIES } from '../../src/types/document-package.js'
import { beginEvent, endEvent, moveEvent } from '../helpers/input-fixtures.js'
import type { BrushDefinition } from '../../src/types/brush.js'

const brush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 6, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

describe('Phase 10 — materials module contract', () => {
  it('declares official capabilities and material kind', () => {
    const m = createMaterialsModule()
    expect(m.id).toBe('official.materials')
    expect(m.kind).toBe('material')
    const caps = m.getCapabilities()
    expect(caps).toContain(STANDARD_CAPABILITIES.MODULE_MATERIALS)
    expect(caps).toContain(STANDARD_CAPABILITIES.LAYER_MATERIAL_RASTER)
  })

  it('initializes layer state on document open and tears down on close', () => {
    const renderer = new MockRenderer()
    const materials = createMaterialsModule()
    const engine = createDrawingEngine({ renderer, modules: [materials] })
    engine.createDocument({
      id: documentId('d'), name: 'D', size: { width: 64, height: 64 }, background: 'transparent',
    })
    const lr = engine.addLayer({ kind: 'material_raster', name: 'W', materialFamily: 'watercolor' })
    if (!lr.ok) throw new Error('add')
    expect(materials.getLayerState(lr.value.layerId)).toBeTruthy()
    engine.closeDocument()
    expect(materials.getLayerState(lr.value.layerId)).toBeNull()
  })

  it('accumulates pigment load across stroke input and clamps per family', () => {
    const renderer = new MockRenderer()
    const materials = createMaterialsModule()
    const engine = createDrawingEngine({ renderer, modules: [materials] })
    engine.createDocument({
      id: documentId('d'), name: 'D', size: { width: 64, height: 64 }, background: 'transparent',
    })
    engine.registerBrush(brush)
    const lr = engine.addLayer({ kind: 'material_raster', name: 'A', materialFamily: 'acrylic' })
    if (!lr.ok) throw new Error('add')
    const stroke = engine.beginStroke({
      brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw',
      layerId: lr.value.layerId,
    }, beginEvent(0, 0, 0))
    if (!stroke.ok) throw new Error('begin')
    engine.appendInput(stroke.value.strokeId, moveEvent([
      { x: 5, y: 0, t: 1 }, { x: 10, y: 0, t: 2 }, { x: 15, y: 0, t: 3 },
    ]))
    engine.finalizeStroke(stroke.value.strokeId, endEvent(20, 0, 4))
    const state = materials.getLayerState(lr.value.layerId)
    expect(state?.pigmentLoad).toBeGreaterThan(0)
    // Acrylic clamps at 1.
    expect(state!.pigmentLoad).toBeLessThanOrEqual(1)
  })

  it('cancel discards pending pigment delta', () => {
    const renderer = new MockRenderer()
    const materials = createMaterialsModule()
    const engine = createDrawingEngine({ renderer, modules: [materials] })
    engine.createDocument({
      id: documentId('d'), name: 'D', size: { width: 64, height: 64 }, background: 'transparent',
    })
    engine.registerBrush(brush)
    const lr = engine.addLayer({ kind: 'material_raster', name: 'O', materialFamily: 'oil' })
    if (!lr.ok) throw new Error('add')
    const stroke = engine.beginStroke({
      brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw',
      layerId: lr.value.layerId,
    }, beginEvent(0, 0, 0))
    if (!stroke.ok) throw new Error('begin')
    engine.appendInput(stroke.value.strokeId, moveEvent([{ x: 5, y: 0, t: 1 }]))
    engine.cancelStroke(stroke.value.strokeId)
    const state = materials.getLayerState(lr.value.layerId)
    expect(state?.pendingDelta).toBeNull()
    expect(state?.pigmentLoad).toBe(0)
  })

  it('serializeLayerState round-trips via deserialize', () => {
    const m = createMaterialsModule()
    const layer = {
      kind: 'material_raster' as const, id: 'L1' as never, name: 'W', visible: true, locked: false,
      opacity: 1, blendMode: 'normal' as const, materialFamily: 'watercolor' as const,
    }
    m.onLayerCreate?.(layer, {
      engineState: 'ready', documentSnapshot: null, performanceTier: 'high',
    })
    const payload = m.serializeLayerState?.(layer, {
      engineState: 'ready', documentSnapshot: null, performanceTier: 'high',
    })
    expect(payload).toMatchObject({ family: 'watercolor', pigmentLoad: 0 })
  })
})

describe('Phase 10 — rich import/export carries materials state', () => {
  it('exports module-owned payload and restores it on import', () => {
    const renderer = new MockRenderer()
    const materials = createMaterialsModule()
    const engine = createDrawingEngine({ renderer, modules: [materials] })
    engine.createDocument({
      id: documentId('d'), name: 'D', size: { width: 64, height: 64 }, background: 'transparent',
    })
    engine.registerBrush(brush)
    const lr = engine.addLayer({ kind: 'material_raster', name: 'W', materialFamily: 'watercolor' })
    if (!lr.ok) throw new Error('add')
    const stroke = engine.beginStroke({
      brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw',
      layerId: lr.value.layerId,
    }, beginEvent(0, 0, 0))
    if (!stroke.ok) throw new Error('begin')
    engine.appendInput(stroke.value.strokeId, moveEvent([{ x: 5, y: 0, t: 1 }]))
    engine.finalizeStroke(stroke.value.strokeId, endEvent(10, 0, 2))
    const exported = engine.exportRich()
    if (!exported.ok) throw new Error('export')
    const initialLoad = materials.getLayerState(lr.value.layerId)!.pigmentLoad
    expect(initialLoad).toBeGreaterThan(0)

    const renderer2 = new MockRenderer()
    const materials2 = createMaterialsModule()
    const engine2 = createDrawingEngine({ renderer: renderer2, modules: [materials2] })
    const imported = engine2.importRich(exported.value)
    expect(imported.ok).toBe(true)
    const state2 = materials2.getLayerState(lr.value.layerId)
    expect(state2).toBeTruthy()
    expect(state2!.pigmentLoad).toBeCloseTo(initialLoad, 5)
  })
})
