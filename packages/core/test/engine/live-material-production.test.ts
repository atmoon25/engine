import { describe, expect, it } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { createMaterialsModule } from '../../src/modules/materials-module.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { beginEvent, endEvent, moveEvent } from '../helpers/input-fixtures.js'

const solidBlue = { kind: 'solid' as const, color: { r: 0.05, g: 0.32, b: 0.8, a: 1 } }
const solidRed = { kind: 'solid' as const, color: { r: 0.9, g: 0.05, b: 0.02, a: 1 } }

const liveBrush = (
  family: 'acrylic' | 'oil',
  params: Readonly<Record<string, unknown>> = {},
): BrushDefinition => ({
  id: `${family}-brush`,
  name: `${family} brush`,
  stamp: { size: 20, opacity: 0.85 },
  path: { spacing: { base: 0.25, minDistance: 0.5 }, smoothing: { mode: 'none' } },
  shape: { kind: 'soft-circle', hardness: family === 'oil' ? 0.35 : 0.65 },
  composite: { strokeOpacity: 0.9 },
  material: { family, params },
})

const texturedAcrylicBrush: BrushDefinition = {
  ...liveBrush('acrylic', { flow: 0.7, load: 0.75, body: 0.55 }),
  id: 'textured-acrylic',
  texture: { kind: 'canvas', mapping: 'document', scale: 1.1 },
}

const setupEngine = (family: 'acrylic' | 'oil', brush: BrushDefinition = liveBrush(family)) => {
  const renderer = new MockRenderer()
  const materials = createMaterialsModule()
  const engine = createDrawingEngine({ renderer, modules: [materials], deterministicTick: true })
  const created = engine.createDocument({
    id: documentId(`live-${family}`),
    name: `Live ${family}`,
    size: { width: 128, height: 128 },
    background: 'transparent',
  })
  if (!created.ok) throw new Error(created.error.message)
  const registered = engine.registerBrush(brush)
  if (!registered.ok) throw new Error(registered.error.message)
  const layer = engine.addLayer({
    kind: 'material_raster',
    name: family,
    materialFamily: family,
    materialParams: { flow: 0.65, load: 0.8, body: 0.6 },
  })
  if (!layer.ok) throw new Error(layer.error.message)
  return { engine, renderer, materials, layerId: layer.value.layerId }
}

const runStroke = (
  setup: ReturnType<typeof setupEngine>,
  brushId: string,
  paint: typeof solidBlue | typeof solidRed = solidBlue,
) => {
  const begin = setup.engine.beginStroke({
    brushId,
    layerId: setup.layerId,
    toolMode: 'draw',
    paint,
  }, beginEvent(18, 64, 0))
  if (!begin.ok) throw new Error(begin.error.message)
  const moves = setup.engine.appendInput(begin.value.strokeId, moveEvent([
    { x: 36, y: 64, t: 4 },
    { x: 54, y: 64, t: 8 },
    { x: 72, y: 64, t: 12 },
    { x: 90, y: 64, t: 16 },
  ]))
  if (!moves.ok) throw new Error(moves.error.message)
  const finalized = setup.engine.finalizeStroke(begin.value.strokeId, endEvent(108, 64, 20))
  if (!finalized.ok) throw new Error(finalized.error.message)
  return begin.value.strokeId
}

const alphaSum = (tile: Uint8Array): number => {
  let sum = 0
  for (let i = 3; i < tile.length; i += 4) sum += tile[i] ?? 0
  return sum
}

describe('production live material stroke path', () => {
  it('deposits acrylic through material state and records undo/redo for visible and material channels', () => {
    const setup = setupEngine('acrylic', liveBrush('acrylic', { flow: 0.7, load: 0.8, body: 0.75 }))
    runStroke(setup, 'acrylic-brush')

    const state = setup.materials.getLayerState(setup.layerId)
    expect(state?.tileCount).toBeGreaterThan(0)
    const tile = state!.getTile(0, 0)!
    let mass = 0
    let height = 0
    let wetness = 0
    for (let i = 0; i < tile.mass.length; i++) {
      mass += tile.mass[i] ?? 0
      height += tile.height[i] ?? 0
      wetness += tile.wetness[i] ?? 0
    }
    expect(mass).toBeGreaterThan(0)
    expect(height).toBeGreaterThan(0)
    expect(wetness).toBeGreaterThan(0)
    const visibleAfter = setup.renderer.readLayerTile(setup.layerId, 0, 0, 128)
    expect(alphaSum(visibleAfter)).toBeGreaterThan(0)

    const undo = setup.engine.undo()
    expect(undo.ok).toBe(true)
    expect(setup.materials.getLayerState(setup.layerId)?.tileCount).toBe(0)
    expect(alphaSum(setup.renderer.readLayerTile(setup.layerId, 0, 0, 128))).toBe(0)

    const redo = setup.engine.redo()
    expect(redo.ok).toBe(true)
    expect(setup.materials.getLayerState(setup.layerId)?.tileCount).toBeGreaterThan(0)
    expect(alphaSum(setup.renderer.readLayerTile(setup.layerId, 0, 0, 128))).toBeGreaterThan(0)
  })

  it('uses the same material calculation for preview and final tile output', () => {
    const setup = setupEngine('oil', liveBrush('oil', { flow: 0.75, load: 0.85, body: 0.7 }))
    const strokeId = runStroke(setup, 'oil-brush')
    const finalTile = setup.renderer.readLayerTile(setup.layerId, 0, 0, 128)
    const previews = setup.renderer.getPreviewLog().filter(tile => tile.strokeId === strokeId)
    expect(previews.length).toBeGreaterThan(0)
    const lastPreview = previews[previews.length - 1]!
    expect(lastPreview.pixels).toEqual(finalTile)
  })

  it('preserves PaintSource as the only incoming color when brush texture breaks contact', () => {
    const setup = setupEngine('acrylic', texturedAcrylicBrush)
    runStroke(setup, 'textured-acrylic', solidRed)
    const tile = setup.renderer.readLayerTile(setup.layerId, 0, 0, 128)
    let sampled = 0
    for (let i = 0; i < tile.length; i += 4) {
      const a = (tile[i + 3] ?? 0) / 255
      if (a <= 0.1) continue
      const r = ((tile[i] ?? 0) / 255) / a
      const g = ((tile[i + 1] ?? 0) / 255) / a
      const b = ((tile[i + 2] ?? 0) / 255) / a
      expect(r).toBeGreaterThan(g)
      expect(r).toBeGreaterThan(b)
      sampled++
      if (sampled > 20) break
    }
    expect(sampled).toBeGreaterThan(0)
  })

  it('round-trips material state through rich export/import for future strokes', () => {
    const setup = setupEngine('oil', liveBrush('oil', { flow: 0.7, load: 0.9, body: 0.8 }))
    runStroke(setup, 'oil-brush')
    const before = setup.materials.getLayerState(setup.layerId)!
    const exported = setup.engine.exportRich()
    expect(exported.ok).toBe(true)
    if (!exported.ok) throw new Error(exported.error.message)

    const renderer2 = new MockRenderer()
    const materials2 = createMaterialsModule()
    const engine2 = createDrawingEngine({ renderer: renderer2, modules: [materials2], deterministicTick: true })
    const imported = engine2.importRich(exported.value)
    expect(imported.ok).toBe(true)
    const restored = materials2.getLayerState(setup.layerId)
    expect(restored?.tileCount).toBe(before.tileCount)
    expect(restored?.getTile(0, 0)?.height.some(value => value > 0)).toBe(true)
  })

  it('installs the official material module by default for matching live material layers', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    const created = engine.createDocument({
      id: documentId('no-materials-module'),
      name: 'No Materials',
      size: { width: 64, height: 64 },
      background: 'transparent',
    })
    expect(created.ok).toBe(true)
    expect(engine.registerBrush(liveBrush('oil')).ok).toBe(true)
    const layer = engine.addLayer({ kind: 'material_raster', name: 'Oil', materialFamily: 'oil' })
    if (!layer.ok) throw new Error(layer.error.message)
    const begin = engine.beginStroke({
      brushId: 'oil-brush',
      layerId: layer.value.layerId,
      toolMode: 'draw',
      paint: solidBlue,
    }, beginEvent(10, 10, 0))
    expect(begin.ok).toBe(true)
    if (begin.ok) engine.cancelStroke(begin.value.strokeId)
  })
})
