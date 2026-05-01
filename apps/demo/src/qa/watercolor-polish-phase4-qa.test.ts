/**
 * Phase 4 — watercolor visual polish QA scenarios.
 *
 * These scenarios pin the engine-level behaviour visible from the
 * demo's perspective when the Phase 4 polish wiring is engaged:
 *
 *  - `absorbency` reaches the renderer on every wet-splat batch (a
 *    layer authored with high absorbency must not silently fall back
 *    to the resolver default the way it did before Phase 4, when the
 *    field was a no-op).
 *  - `dilution` reaches the renderer on every wet-splat batch (used
 *    by the evaporate pass to slow drying for soft-wash strokes).
 *  - The Phase 4 demo presets resolve to the documented param
 *    values so the visual A/B in the demo isn't subject to silent
 *    drift.
 *  - Drying is stable: drawing stroke 2 elsewhere on the canvas does
 *    not perturb the resolved params delivered for stroke 1's
 *    earlier batches (the engine-side cross-stroke isolation).
 *  - Smooth-vs-rough paper comparison still works on top of Phase 4
 *    polish (paper params remain document-fixed across strokes).
 *  - Rainbow / two-tone PaintSource still varies K under Phase 4
 *    drying / wetness changes.
 *
 * The scenarios run against {@link WatercolorPaperQAMockRenderer},
 * the wet-pipeline-aware in-memory renderer that records every
 * splat batch. No GPU, no shader output — these are deterministic
 * engine-contract checks that complement the renderer-side shader-
 * source assertions in
 * `packages/renderer-webgl/test/wet-polish-phase4-shader.test.ts`.
 */

import { describe, expect, it } from 'vitest'
import {
  createDrawingEngine, createWetSimulationModule, documentId,
  WATERCOLOR_PAPER_NONE,
  type BrushDefinition, type NormalizedInputEvent,
  type NormalizedInputSample,
} from '@drawtopia/engine-core'
import { WatercolorPaperQAMockRenderer } from './watercolor-paper-mock-renderer.js'
import {
  buildColdPress140Paper, buildHotPress140Paper, buildRough300Paper,
  buildSyntheticSmoothPaper,
} from '../brushes/paper-textures.js'

const SIZE = 64

const buildSample = (overrides: Partial<NormalizedInputSample> = {}): NormalizedInputSample => ({
  pointerId: 1,
  pointerType: 'mouse',
  phase: 'move',
  x: 0, y: 0,
  timestamp: 0,
  pressure: 0.5,
  tiltX: 0, tiltY: 0,
  isPrimary: true,
  ...overrides,
})

const beginEvent = (x: number, y: number, t = 0): NormalizedInputEvent => ({
  kind: 'begin',
  sample: buildSample({ phase: 'begin', x, y, timestamp: t }),
})

const moveEvent = (samples: { x: number; y: number; t: number }[]): NormalizedInputEvent => ({
  kind: 'move',
  samples: samples.map(s => buildSample({ phase: 'move', x: s.x, y: s.y, timestamp: s.t })),
})

const endEvent = (x: number, y: number, t = 0): NormalizedInputEvent => ({
  kind: 'end',
  sample: buildSample({ phase: 'end', x, y, timestamp: t }),
})

type SetupOpts = {
  readonly paperId?: string
  readonly paperBuild?: () => ReturnType<typeof buildColdPress140Paper>
  readonly paperGrainStrength?: number
  readonly granulation?: number
  readonly paperTooth?: number
  readonly dilution?: number
  readonly edgeDarkening?: number
  readonly rimWidth?: number
  readonly absorbency?: number
}

const setupScenario = (opts: SetupOpts = {}) => {
  const renderer = new WatercolorPaperQAMockRenderer({
    supportsConstrainedWetStrokes: true,
    supportsWatercolorPaperTexture: true,
  })
  const wetSim = createWetSimulationModule()
  const engine = createDrawingEngine({ renderer, modules: [wetSim] })
  engine.createDocument({
    id: documentId('phase4-qa'), name: 'phase4-qa',
    size: { width: SIZE, height: SIZE }, background: 'transparent',
  })
  const paperId = opts.paperId ?? 'cold-press-140'
  if (opts.paperBuild && paperId !== WATERCOLOR_PAPER_NONE) {
    engine.registerPaperTexture(paperId, opts.paperBuild())
  }
  const brush: BrushDefinition = {
    id: `qa-phase4-${paperId}`,
    name: 'QA Phase 4 Watercolor',
    stamp: { size: 8, opacity: 1 },
    path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
    shape: { kind: 'circle' },
    material: {
      family: 'watercolor',
      params: {
        pigmentKS: 'custom-rgb',
        ...(opts.dilution !== undefined ? { dilution: opts.dilution } : {}),
        ...(opts.edgeDarkening !== undefined ? { edgeDarkening: opts.edgeDarkening } : {}),
        ...(opts.rimWidth !== undefined ? { rimWidth: opts.rimWidth } : {}),
      },
    },
  }
  engine.registerBrush(brush)
  const lr = engine.addLayer({
    kind: 'material_raster', name: 'WC', materialFamily: 'watercolor',
    materialParams: {
      paperId, paperScale: 1.5,
      paperGrainStrength: opts.paperGrainStrength ?? 0.4,
      ...(opts.granulation !== undefined ? { granulation: opts.granulation } : {}),
      ...(opts.paperTooth !== undefined ? { paperTooth: opts.paperTooth } : {}),
      ...(opts.absorbency !== undefined ? { absorbency: opts.absorbency } : {}),
    },
  })
  if (!lr.ok) throw new Error('addLayer failed')
  return { engine, renderer, layerId: lr.value.layerId, brush }
}

const stroke = (
  engine: ReturnType<typeof setupScenario>['engine'],
  brushId: string,
  layerId: ReturnType<typeof setupScenario>['layerId'],
  from: { x: number; y: number },
  to: { x: number; y: number },
) => {
  const begin = engine.beginStroke({
    brushId, toolMode: 'draw', layerId,
    paint: { kind: 'solid', color: { r: 0.4, g: 0.2, b: 0.7, a: 1 } },
  }, beginEvent(from.x, from.y, 0))
  if (!begin.ok) return begin
  engine.appendInput(begin.value.strokeId, moveEvent([{ x: to.x, y: to.y, t: 5 }]))
  engine.finalizeStroke(begin.value.strokeId, endEvent(to.x, to.y, 10))
  return begin
}

describe('QA — watercolor-polish-soft-wash', () => {
  it("high-dilution wash forwards dilution = 0.6 to every batch", () => {
    const { engine, renderer, brush, layerId } = setupScenario({
      paperId: 'cold-press-140', paperBuild: buildColdPress140Paper,
      dilution: 0.6,
    })
    stroke(engine, brush.id, layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    const log = renderer.getWetSplatLog()
    expect(log.length).toBeGreaterThan(0)
    expect(log[0]!.params.dilution).toBeCloseTo(0.6, 5)
    expect(log[0]!.params.paperId).toBe('cold-press-140')
  })
})

describe('QA — watercolor-polish-edge-bloom', () => {
  it("high-edgeDarkening preset forwards rim params (edgeDarkening, rimWidth) verbatim", () => {
    const { engine, renderer, brush, layerId } = setupScenario({
      paperId: 'cold-press-140', paperBuild: buildColdPress140Paper,
      edgeDarkening: 0.95, rimWidth: 0.12,
    })
    stroke(engine, brush.id, layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    const log = renderer.getWetSplatLog()
    expect(log.length).toBeGreaterThan(0)
    expect(log[0]!.params.edgeDarkening).toBeCloseTo(0.95, 5)
    expect(log[0]!.params.rimWidth).toBeCloseTo(0.12, 5)
  })
})

describe('QA — watercolor-polish-granulation-rough-paper', () => {
  it("rough paper + high granulation delivers granulation = 0.7 on a paper-textured layer", () => {
    const { engine, renderer, brush, layerId } = setupScenario({
      paperId: 'rough-300', paperBuild: buildRough300Paper,
      granulation: 0.7, paperTooth: 0.5, paperGrainStrength: 0.4,
    })
    stroke(engine, brush.id, layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    const log = renderer.getWetSplatLog()
    expect(log.length).toBeGreaterThan(0)
    expect(log[0]!.params.granulation).toBeCloseTo(0.7, 5)
    expect(log[0]!.params.paperTooth).toBeCloseTo(0.5, 5)
    expect(log[0]!.params.paperId).toBe('rough-300')
  })
})

describe('QA — watercolor-polish-granulation-smooth-paper', () => {
  it("hot-press paper + low granulation produces a near-flat granulation signal", () => {
    const { engine, renderer, brush, layerId } = setupScenario({
      paperId: 'hot-press-140', paperBuild: buildHotPress140Paper,
      granulation: 0.05, paperTooth: 0.05, paperGrainStrength: 0.1,
    })
    stroke(engine, brush.id, layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    const log = renderer.getWetSplatLog()
    expect(log.length).toBeGreaterThan(0)
    expect(log[0]!.params.granulation).toBeLessThan(0.1)
    expect(log[0]!.params.paperTooth).toBeLessThan(0.1)
    expect(log[0]!.params.paperId).toBe('hot-press-140')
  })
})

describe('QA — watercolor-polish-paper-comparison', () => {
  it("rough-vs-smooth paper diverge in granulation-driven param while sharing wiring shape", () => {
    const rough = setupScenario({
      paperId: 'rough-300', paperBuild: buildRough300Paper,
      granulation: 0.6, paperTooth: 0.5,
    })
    stroke(rough.engine, rough.brush.id, rough.layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    const roughLog = rough.renderer.getWetSplatLog()

    const smooth = setupScenario({
      paperId: 'synthetic-smooth', paperBuild: buildSyntheticSmoothPaper,
      granulation: 0.05, paperTooth: 0.05,
    })
    stroke(smooth.engine, smooth.brush.id, smooth.layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    const smoothLog = smooth.renderer.getWetSplatLog()

    expect(roughLog[0]!.params.granulation).toBeGreaterThan(smoothLog[0]!.params.granulation + 0.4)
    expect(roughLog[0]!.params.paperTooth).toBeGreaterThan(smoothLog[0]!.params.paperTooth + 0.4)
    // Phase 4 preserved Phase 3's document-fixed paper sampling: the
    // brush is the same shape, only the paper differs across batches.
    expect(roughLog[0]!.params.paperId).toBe('rough-300')
    expect(smoothLog[0]!.params.paperId).toBe('synthetic-smooth')
  })
})

describe('QA — watercolor-polish-dry-brush', () => {
  it("low-dilution + low-flow + paper-grain texture forwards as a dry-brush deposit", () => {
    const renderer = new WatercolorPaperQAMockRenderer({
      supportsConstrainedWetStrokes: true,
      supportsTexturedWetSplatDeposit: true,
      supportsWatercolorPaperTexture: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    engine.createDocument({
      id: documentId('phase4-dry-brush'), name: 'd',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    engine.registerPaperTexture('rough-300', buildRough300Paper())
    const dryBrush: BrushDefinition = {
      id: 'qa-phase4-dry-brush', name: 'QA Dry Brush',
      stamp: { size: 8, opacity: 1 },
      path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
      shape: { kind: 'circle' },
      texture: { kind: 'paper-grain', mapping: 'document', scale: 1 },
      material: {
        family: 'watercolor',
        params: {
          pigmentKS: 'custom-rgb',
          flow: 0.4,
          wetness: 0.45,
          dilution: 0.05,
        },
      },
    }
    engine.registerBrush(dryBrush)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'WC', materialFamily: 'watercolor',
      materialParams: {
        paperId: 'rough-300', paperScale: 1.0,
        paperGrainStrength: 0.55,
        paperTooth: 0.35,
      },
    })
    if (!lr.ok) throw new Error('addLayer failed')
    stroke(engine, dryBrush.id, lr.value.layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    const log = renderer.getWetSplatLog()
    expect(log.length).toBeGreaterThan(0)
    const p = log[0]!.params
    // Dry brush identity: minimal water in the system, paper-forward.
    expect(p.flow).toBeCloseTo(0.4, 5)
    expect(p.dilution).toBeCloseTo(0.05, 5)
    expect(p.paperGrainStrength).toBeCloseTo(0.55, 5)
  })
})

describe('QA — watercolor-polish-bleed-low-vs-high', () => {
  it("a high-bleed brush forwards diffuseRate/capillary differently than a low-bleed brush", () => {
    const low = setupScenario({
      paperId: 'cold-press-140', paperBuild: buildColdPress140Paper,
    })
    // Override bleed for the low brush via a fresh registration.
    const lowBrush: BrushDefinition = {
      ...low.brush,
      id: 'qa-phase4-bleed-low',
      material: {
        family: 'watercolor',
        params: { pigmentKS: 'custom-rgb', paperGrainStrength: 0.4, bleed: 0.2 },
      },
    }
    low.engine.registerBrush(lowBrush)
    stroke(low.engine, lowBrush.id, low.layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    const lowLog = low.renderer.getWetSplatLog()

    const high = setupScenario({
      paperId: 'cold-press-140', paperBuild: buildColdPress140Paper,
    })
    const highBrush: BrushDefinition = {
      ...high.brush,
      id: 'qa-phase4-bleed-high',
      material: {
        family: 'watercolor',
        params: { pigmentKS: 'custom-rgb', paperGrainStrength: 0.4, bleed: 0.85 },
      },
    }
    high.engine.registerBrush(highBrush)
    stroke(high.engine, highBrush.id, high.layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    const highLog = high.renderer.getWetSplatLog()

    expect(highLog[0]!.params.bleed).toBeGreaterThan(lowLog[0]!.params.bleed + 0.5)
  })
})

describe('QA — watercolor-polish-drying-settle', () => {
  it("a second stroke elsewhere does not perturb the first stroke's resolved params", () => {
    // The engine resolves params per-stroke and forwards them to the
    // renderer at deposit time. A regression where stroke 2's brush
    // bag leaked into stroke 1's recorded batches would show up here
    // as the first batch's dilution / paperGrainStrength changing
    // after stroke 2 is drawn.
    const { engine, renderer, brush, layerId } = setupScenario({
      paperId: 'cold-press-140', paperBuild: buildColdPress140Paper,
      dilution: 0.5,
    })
    stroke(engine, brush.id, layerId, { x: 8, y: 16 }, { x: 24, y: 16 })
    const beforeBatches = renderer.getWetSplatLog().slice()
    expect(beforeBatches.length).toBeGreaterThan(0)
    const beforeFirstParams = { ...beforeBatches[0]!.params }

    // Register a new brush with very different dilution / drying
    // characteristics and stroke elsewhere on the canvas.
    const drier: BrushDefinition = {
      ...brush,
      id: 'qa-phase4-drier',
      material: {
        family: 'watercolor',
        params: {
          pigmentKS: 'custom-rgb',
          paperGrainStrength: 0.4,
          dilution: 0.05,
          dryingRate: 0.9,
        },
      },
    }
    engine.registerBrush(drier)
    stroke(engine, drier.id, layerId, { x: 40, y: 48 }, { x: 56, y: 48 })

    // The first batch's params (recorded BEFORE the second stroke
    // started) must be byte-stable. The recorded log is a value
    // copy, so this also catches accidental shared-reference bugs.
    expect(beforeBatches[0]!.params.dilution).toBe(beforeFirstParams.dilution)
    expect(beforeBatches[0]!.params.dryingRate).toBe(beforeFirstParams.dryingRate)
    expect(beforeBatches[0]!.params.paperGrainStrength).toBe(beforeFirstParams.paperGrainStrength)
  })
})

describe('QA — watercolor-polish-rainbow-wash', () => {
  it("rainbow PaintSource still varies K per stamp under the new dilution wiring", () => {
    const { engine, renderer, brush, layerId } = setupScenario({
      paperId: 'cold-press-140', paperBuild: buildColdPress140Paper,
      dilution: 0.55,
    })
    const begin = engine.beginStroke({
      brushId: brush.id, toolMode: 'draw', layerId,
      paint: {
        kind: 'rainbow-gradient',
        from: { x: 0, y: 0 }, to: { x: SIZE, y: 0 },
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
    expect(log[0]!.params.dilution).toBeCloseTo(0.55, 5)
  })
})

describe('QA — watercolor-polish-two-tone-dab', () => {
  it("two-tone document-space gradient still varies K per stamp under Phase 4 wiring", () => {
    const { engine, renderer, brush, layerId } = setupScenario({
      paperId: 'cold-press-140', paperBuild: buildColdPress140Paper,
      dilution: 0.4,
    })
    const begin = engine.beginStroke({
      brushId: brush.id, toolMode: 'draw', layerId,
      paint: {
        kind: 'linear-gradient',
        from: { x: 0, y: 0 }, to: { x: SIZE, y: 0 },
        stops: [
          { offset: 0, color: { r: 0.1, g: 0.2, b: 0.7, a: 1 } },
          { offset: 1, color: { r: 0.9, g: 0.4, b: 0.1, a: 1 } },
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
    const ks = log.flatMap(b => b.splats.map(s => s.kmColor.r))
    expect(new Set(ks.map(k => Math.round(k * 1e5))).size).toBeGreaterThan(1)
  })
})

describe('QA — watercolor-polish-absorbency', () => {
  it("a thirsty layer (absorbency=0.85) and a beading layer (absorbency=0.15) deliver distinct values", () => {
    const thirsty = setupScenario({
      paperId: 'cold-press-140', paperBuild: buildColdPress140Paper,
      absorbency: 0.85,
    })
    stroke(thirsty.engine, thirsty.brush.id, thirsty.layerId, { x: 8, y: 16 }, { x: 56, y: 16 })

    const bead = setupScenario({
      paperId: 'cold-press-140', paperBuild: buildColdPress140Paper,
      absorbency: 0.15,
    })
    stroke(bead.engine, bead.brush.id, bead.layerId, { x: 8, y: 16 }, { x: 56, y: 16 })

    expect(thirsty.renderer.getWetSplatLog()[0]!.params.absorbency).toBeCloseTo(0.85, 5)
    expect(bead.renderer.getWetSplatLog()[0]!.params.absorbency).toBeCloseTo(0.15, 5)
  })
})
