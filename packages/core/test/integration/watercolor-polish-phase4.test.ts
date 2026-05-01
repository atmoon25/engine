/**
 * Phase 4 — watercolor visual polish integration.
 *
 * Locks in the engine-level wiring for the two formerly-no-op resolver
 * fields that Phase 4 promotes to real shader inputs:
 *
 *  - `WatercolorLayerParams.absorbency` reaches the renderer on every
 *    `depositWetSplat` call. The wet-seed shader reads it to bias the
 *    R (standing water) vs G (paper-held moisture) channels of the
 *    seeded wetMap; the engine just forwards the resolved bag.
 *  - `WatercolorParams.dilution` reaches the renderer on every
 *    `tickWetSimulation` call. The wet-evaporate shader reads it to
 *    slow per-tick decay by up to 50% as dilution → 1.
 *
 * The renderer-side behaviour is shader-source-locked in
 * `wet-polish-phase4-shader.test.ts`; this file proves the engine
 * delivers the resolved values verbatim and that none of the prior
 * Phase 1/2/2B/3 contracts regressed.
 *
 * Phase 4 does NOT add new params, change the architecture, or touch
 * the PaintSource / brush-texture / paper-texture boundaries. Every
 * assertion here is about the existing resolver fields finally
 * reaching the shaders that should consume them.
 */

import { describe, expect, it } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { createWetSimulationModule } from '../../src/modules/wet-simulation-module.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId, layerId, strokeId } from '../../src/types/ids.js'
import {
  beginEvent, moveEvent, endEvent,
} from '../helpers/input-fixtures.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { resolveWatercolorParams, WATERCOLOR_DEFAULTS } from '../../src/materials/watercolor-params.js'

const SIZE = 64

const ROUGH_PAPER_RGBA = (() => {
  const pixels = new Uint8Array(4 * 4 * 4)
  for (let i = 0; i < 16; i++) {
    const h = (i % 2 === 0) ? 60 : 220
    pixels[i * 4] = h
    pixels[i * 4 + 1] = h
    pixels[i * 4 + 2] = h
    pixels[i * 4 + 3] = 255
  }
  return { kind: 'rgba' as const, width: 4, height: 4, pixels }
})()

type SetupOpts = {
  readonly absorbency?: number
  readonly dilution?: number
  readonly paperGrainStrength?: number
  readonly registerPaper?: boolean
}

const setup = (opts: SetupOpts = {}) => {
  const renderer = new MockRenderer({
    supportsConstrainedWetStrokes: true,
    supportsWatercolorPaperTexture: true,
  })
  const wetSim = createWetSimulationModule()
  const engine = createDrawingEngine({ renderer, modules: [wetSim] })
  const created = engine.createDocument({
    id: documentId('phase4'), name: 'D',
    size: { width: SIZE, height: SIZE }, background: 'transparent',
  })
  if (!created.ok) throw new Error('createDocument failed')

  if (opts.registerPaper !== false) {
    engine.registerPaperTexture('rough-300', ROUGH_PAPER_RGBA)
  }
  const brush: BrushDefinition = {
    id: 'phase4-brush', name: 'Phase 4 Brush',
    stamp: { size: 6, opacity: 1 },
    path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
    shape: { kind: 'circle' },
    material: {
      family: 'watercolor',
      params: {
        pigmentKS: 'custom-rgb',
        ...(opts.dilution !== undefined ? { dilution: opts.dilution } : {}),
      },
    },
  }
  engine.registerBrush(brush)

  const lr = engine.addLayer({
    kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    materialParams: {
      paperId: 'rough-300', paperScale: 1.5,
      paperGrainStrength: opts.paperGrainStrength ?? 0.4,
      ...(opts.absorbency !== undefined ? { absorbency: opts.absorbency } : {}),
    },
  })
  if (!lr.ok) throw new Error('addLayer failed')
  return { engine, renderer, wetSim, layerId: lr.value.layerId, brush }
}

const paint = (
  engine: ReturnType<typeof setup>['engine'],
  brushId: string,
  layerId: ReturnType<typeof setup>['layerId'],
  from: { x: number; y: number },
  to: { x: number; y: number },
) => {
  const begin = engine.beginStroke({
    brushId, toolMode: 'draw', layerId,
    paint: { kind: 'solid', color: { r: 0.3, g: 0.2, b: 0.6, a: 1 } },
  }, beginEvent(from.x, from.y, 0))
  if (!begin.ok) throw new Error('beginStroke failed')
  engine.appendInput(begin.value.strokeId, moveEvent([{ x: to.x, y: to.y, t: 5 }]))
  engine.finalizeStroke(begin.value.strokeId, endEvent(to.x, to.y, 10))
  return begin.value.strokeId
}

describe('Phase 4 — absorbency reaches the renderer', () => {
  it('layer absorbency = 0.85 forwards through to every wet-splat batch', () => {
    const { engine, renderer, brush, layerId } = setup({ absorbency: 0.85 })
    paint(engine, brush.id, layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    const log = renderer.getWetSplatLog()
    expect(log.length).toBeGreaterThan(0)
    for (const batch of log) {
      // The resolver promotes layer-scope absorbency through to the
      // resolved bag the renderer receives. If a future refactor
      // re-routes absorbency through brush-scope or drops it, this
      // assertion catches it before the shader silently runs at the
      // 0.5 default.
      expect(batch.params.absorbency).toBe(0.85)
    }
  })

  it('layer omitting absorbency falls back to the resolver default (0.5)', () => {
    const { engine, renderer, brush, layerId } = setup()
    paint(engine, brush.id, layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    const log = renderer.getWetSplatLog()
    expect(log.length).toBeGreaterThan(0)
    expect(log[0]!.params.absorbency).toBe(WATERCOLOR_DEFAULTS.absorbency)
    expect(WATERCOLOR_DEFAULTS.absorbency).toBe(0.5)
  })

  it('absorbency stays layer-exclusive — a brush authoring it has no effect', () => {
    // The resolver already enforces this (Phase 3 contract); Phase 4
    // depends on it for the "paper thirstiness is sheet-scope" mental
    // model. Pin it from the engine-level integration angle so a
    // future absorbency revamp can't silently flip it to brush-scope.
    const resolved = resolveWatercolorParams(
      { absorbency: 0.99 } as unknown as Parameters<typeof resolveWatercolorParams>[0],
      { absorbency: 0.2 },
    )
    expect(resolved.absorbency).toBe(0.2)
  })
})

describe('Phase 4 — dilution drives drying behaviour without changing deposit semantics', () => {
  it('brush dilution = 0.6 forwards through to every wet-splat batch', () => {
    // The renderer's `tickWetSimulation` reads `params.dilution` to
    // slow the evaporate decay. The engine already forwards the
    // resolved bag verbatim on every batch and on every tick (the
    // params struct is shared); the assertion is that the resolver
    // produced the brush-authored value, not the family default.
    const { engine, renderer, brush, layerId } = setup({ dilution: 0.6 })
    paint(engine, brush.id, layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    const log = renderer.getWetSplatLog()
    expect(log.length).toBeGreaterThan(0)
    expect(log[0]!.params.dilution).toBeCloseTo(0.6, 5)
  })

  it('dilution defaults preserve the legacy decay window (no silent shift)', () => {
    // WATERCOLOR_DEFAULTS.dilution is the value the family was tuned
    // around. If it drifts, every preset that omits `dilution`
    // silently changes drying speed. Guard against that here.
    expect(WATERCOLOR_DEFAULTS.dilution).toBe(0.3)
    const { engine, renderer, brush, layerId } = setup()
    paint(engine, brush.id, layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    expect(renderer.getWetSplatLog()[0]!.params.dilution).toBe(0.3)
  })
})

describe('Phase 4 — non-watercolor strokes are untouched', () => {
  it('an acrylic stroke produces no wet-splat batches (no absorbency / dilution path)', () => {
    const renderer = new MockRenderer({})
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    engine.createDocument({
      id: documentId('phase4-acrylic'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    const acrylic: BrushDefinition = {
      id: 'phase4-acrylic', name: 'Phase 4 Acrylic',
      stamp: { size: 6, opacity: 1 },
      path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
      shape: { kind: 'circle' },
      material: { family: 'acrylic' },
    }
    engine.registerBrush(acrylic)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'P', materialFamily: 'acrylic',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: acrylic.id, toolMode: 'draw', layerId: lr.value.layerId,
      paint: { kind: 'solid', color: { r: 0.5, g: 0.5, b: 0.5, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    engine.appendInput(begin.value.strokeId, moveEvent([{ x: 30, y: 10, t: 5 }]))
    engine.finalizeStroke(begin.value.strokeId, endEvent(30, 10, 10))
    expect(renderer.getWetSplatLog().length).toBe(0)
  })
})

describe('Phase 4 — Phase 1/2/2B/3 invariants still hold', () => {
  it('Phase 1: PaintSource still varies K per stamp under a paper-aware layer', () => {
    const { engine, renderer, brush, layerId } = setup({ absorbency: 0.7 })
    const begin = engine.beginStroke({
      brushId: brush.id, toolMode: 'draw', layerId,
      paint: {
        kind: 'linear-gradient',
        from: { x: 0, y: 0 }, to: { x: SIZE, y: 0 },
        stops: [
          { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
          { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
        ],
      },
      paintSamplingSpace: 'document',
    }, beginEvent(8, 16, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    engine.appendInput(begin.value.strokeId,
      moveEvent([{ x: 24, y: 16, t: 5 }, { x: 40, y: 16, t: 10 }, { x: 56, y: 16, t: 15 }]))
    engine.finalizeStroke(begin.value.strokeId, endEvent(56, 16, 20))
    const log = renderer.getWetSplatLog()
    expect(log.length).toBeGreaterThan(0)
    const ks = log.flatMap(b => b.splats.map(s => s.kmColor.r))
    expect(new Set(ks.map(k => Math.round(k * 1e5))).size).toBeGreaterThan(1)
    // Phase 4 wiring did not perturb paper params or absorbency
    // delivery on this Phase 1 path.
    expect(log[0]!.params.paperId).toBe('rough-300')
    expect(log[0]!.params.absorbency).toBe(0.7)
  })

  it('Phase 3: layer paperTooth and granulation still resolve under the new dilution / absorbency wiring', () => {
    const { engine, renderer, layerId } = setup({ absorbency: 0.6 })
    const setParams = engine.setLayerMaterialParams(layerId, {
      paperId: 'rough-300',
      paperScale: 1.5,
      absorbency: 0.6,
      paperGrainStrength: 0.4,
      paperTooth: 0.6,
      granulation: 0.55,
    })
    expect(setParams.ok).toBe(true)
    const brush: BrushDefinition = {
      id: 'phase4-tooth-gran', name: 'Phase 4 Tooth/Granulation',
      stamp: { size: 6, opacity: 1 },
      path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
      shape: { kind: 'circle' },
      material: {
        family: 'watercolor',
        params: {
          pigmentKS: 'custom-rgb',
          dilution: 0.4,
        },
      },
    }
    engine.registerBrush(brush)
    paint(engine, brush.id, layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    const log = renderer.getWetSplatLog()
    expect(log.length).toBeGreaterThan(0)
    const p = log[0]!.params
    expect(p.paperTooth).toBeCloseTo(0.6, 5)
    expect(p.granulation).toBeCloseTo(0.55, 5)
    expect(p.dilution).toBeCloseTo(0.4, 5)
    expect(p.absorbency).toBeCloseTo(0.6, 5)
  })
})

describe('Phase 4 — drying / quiescence pump tracks the dilution-coupled decay', () => {
  it('CPU-side wetnessMax decay matches the GPU-side dilution scale', () => {
    // The wet-simulation module's onTick mirrors the evaporate
    // shader's wetness decay so the rAF pump knows when to stop. Phase
    // 4 introduces a `mix(1.0, 0.5, dilution)` factor in the shader;
    // the module must apply the same factor or the pump cuts off
    // ticking while the GPU still has work, leaving washes "frozen
    // mid-drying". The mock renderer's tickWetSimulation is a no-op,
    // so this test exclusively exercises the module-side decay logic
    // and asserts the higher-dilution layer dries slower for the
    // same dryingRate.
    const ctx = {
      engineState: 'ready' as const,
      documentSnapshot: null,
      performanceTier: 'high' as const,
    }
    const renderer = new MockRenderer({})
    // Provide a tickWetSimulation no-op so the module's onTick
    // doesn't early-return. The CPU-side decay logic is what we're
    // verifying; the renderer call is a side effect we don't need.
    ;(renderer as unknown as { tickWetSimulation: () => void }).tickWetSimulation = () => {}

    const slowMod = createWetSimulationModule({ renderer })
    const fastMod = createWetSimulationModule({ renderer })
    const lid = layerId('L1')
    const baseLayer = {
      id: lid,
      name: 'L', visible: true, locked: false, opacity: 1,
      blendMode: 'normal' as const,
      kind: 'material_raster' as const,
      materialFamily: 'watercolor' as const,
    }
    type Layer = Parameters<NonNullable<typeof slowMod.onLayerCreate>>[0]
    slowMod.onLayerCreate?.(baseLayer as unknown as Layer, ctx)
    fastMod.onLayerCreate?.(baseLayer as unknown as Layer, ctx)

    const makeSession = (dilution: number) => ({
      id: strokeId('s1'),
      pointerId: 0,
      config: {
        strokeId: strokeId('s1'),
        brush: {
          id: 'b1', name: 'b',
          stamp: { size: 4, opacity: 1 },
          path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' as const } },
          shape: { kind: 'circle' as const },
          material: { family: 'watercolor' as const, params: { dilution, dryingRate: 0.4 } },
        },
        invocation: {
          brushId: 'b1', paint: { kind: 'solid' as const, color: { r: 1, g: 0, b: 0, a: 1 } },
          toolMode: 'draw' as const,
          layerId: lid,
        },
        resolvedPaint: { kind: 'solid' as const, color: { r: 1, g: 0, b: 0, a: 1 } },
        resolvedToolMode: 'draw' as const,
        targetLayerId: lid,
        startedAt: 0,
        performanceTier: 'high' as const,
        resolvedBlendMode: 'normal' as const,
        resolvedConstraint: { kind: 'none' as const },
      },
      startedAt: 0,
      phase: 'active' as const,
    })

    slowMod.onStrokeBegin?.(makeSession(0.9) as unknown as Parameters<NonNullable<typeof slowMod.onStrokeBegin>>[0], ctx)
    fastMod.onStrokeBegin?.(makeSession(0.0) as unknown as Parameters<NonNullable<typeof fastMod.onStrokeBegin>>[0], ctx)

    slowMod.onTick?.(1000, ctx)
    fastMod.onTick?.(1000, ctx)
    const slow = slowMod.getLayerState(lid)!
    const fast = fastMod.getLayerState(lid)!
    expect(slow.wetnessMax).toBeGreaterThan(fast.wetnessMax)
  })
})
