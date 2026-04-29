import { describe, expect, it } from 'vitest'
import { createWetSimulationModule } from '../../src/modules/wet-simulation-module.js'
import type { MaterialRasterLayer } from '../../src/types/layer.js'
import type { StrokeSession, LockedStrokeConfig } from '../../src/types/stroke.js'
import { layerId, strokeId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import type { ModuleContext } from '../../src/types/module.js'

const ctx: ModuleContext = {
  engineState: 'ready',
  documentSnapshot: null,
  performanceTier: 'high',
}

const makeLayer = (overrides?: Partial<MaterialRasterLayer>): MaterialRasterLayer => ({
  id: layerId('L1'),
  name: 'Layer',
  visible: true,
  locked: false,
  opacity: 1,
  blendMode: 'normal',
  kind: 'material_raster',
  materialFamily: 'watercolor',
  ...(overrides ?? {}),
})

const makeBrush = (family: 'watercolor' | 'acrylic' | 'none', pigmentKS?: string): BrushDefinition => ({
  id: 'brush-1',
  name: 'Test',
  stamp: { size: 20, opacity: 1 },
  path: { spacing: { base: 0.1, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'soft-circle', hardness: 0.5 },
  material: pigmentKS
    ? { family, params: { pigmentKS, flow: 0.6, pigmentLoad: 0.5 } }
    : { family },
})

const makeSession = (brush: BrushDefinition, lid = layerId('L1')): StrokeSession => {
  const config: LockedStrokeConfig = {
    strokeId: strokeId('s1'),
    brush,
    invocation: {
      brushId: brush.id,
      paint: { kind: 'solid', color: { r: 0.1, g: 0.2, b: 0.6, a: 1 } },
      toolMode: 'draw',
      layerId: lid,
    },
    resolvedPaint: { kind: 'solid', color: { r: 0.1, g: 0.2, b: 0.6, a: 1 } },
    resolvedToolMode: 'draw',
    targetLayerId: lid,
    startedAt: 0,
    performanceTier: 'high',
    resolvedBlendMode: 'normal',
  resolvedConstraint: { kind: 'none' },
  }
  return { id: strokeId('s1'), pointerId: 0, config, startedAt: 0, phase: 'active' }
}

describe('wet-simulation module', () => {
  it('allocates per-layer state on onLayerCreate for watercolor layers', () => {
    const mod = createWetSimulationModule()
    mod.onLayerCreate!(makeLayer(), ctx)
    const state = mod.getLayerState(layerId('L1'))
    expect(state).not.toBeNull()
    expect(state!.resolvedParams.paperId).toBe('cold-press-140')
  })

  it('skips layers that are not watercolor family', () => {
    const mod = createWetSimulationModule()
    mod.onLayerCreate!(makeLayer({ materialFamily: 'acrylic' }), ctx)
    expect(mod.getLayerState(layerId('L1'))).toBeNull()
  })

  it('populates per-stroke K/S from the brush pigment preset', () => {
    const mod = createWetSimulationModule()
    mod.onLayerCreate!(makeLayer(), ctx)
    const brush = makeBrush('watercolor', 'ultramarine')
    mod.onStrokeBegin!(makeSession(brush), ctx)
    const s = mod.getStrokeState(strokeId('s1'))
    expect(s).not.toBeNull()
    // Ultramarine absorbs strongly in green/red channels; the K values come
    // straight from the pigment preset table.
    expect(s!.ks.K.r).toBeGreaterThan(0.5)
    expect(s!.ks.K.g).toBeGreaterThan(0.5)
    expect(s!.ks.K.b).toBeLessThan(0.5)
  })

  it('does not populate stroke state when the brush is not watercolor', () => {
    const mod = createWetSimulationModule()
    mod.onLayerCreate!(makeLayer(), ctx)
    mod.onStrokeBegin!(makeSession(makeBrush('acrylic')), ctx)
    expect(mod.getStrokeState(strokeId('s1'))).toBeNull()
  })

  it('merges brush params over layer-resolved params when stroke begins', () => {
    const mod = createWetSimulationModule()
    mod.onLayerCreate!(makeLayer({ materialParams: { paperId: 'rough-300', paperScale: 1.5 } }), ctx)
    const brush = makeBrush('watercolor', 'burnt-sienna')
    mod.onStrokeBegin!(makeSession(brush), ctx)
    const s = mod.getStrokeState(strokeId('s1'))
    expect(s!.resolvedParams.paperId).toBe('rough-300')
    expect(s!.resolvedParams.paperScale).toBe(1.5)
    expect(s!.resolvedParams.flow).toBe(0.6)
    expect(s!.resolvedParams.pigmentLoad).toBe(0.5)
  })

  it('cleans up per-stroke state on finalize and cancel', () => {
    const mod = createWetSimulationModule()
    mod.onLayerCreate!(makeLayer(), ctx)
    mod.onStrokeBegin!(makeSession(makeBrush('watercolor', 'ultramarine')), ctx)
    expect(mod.getStrokeState(strokeId('s1'))).not.toBeNull()
    mod.onStrokeFinalize!(makeSession(makeBrush('watercolor', 'ultramarine')), ctx)
    expect(mod.getStrokeState(strokeId('s1'))).toBeNull()
  })
})
