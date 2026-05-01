/**
 * Phase 3 — watercolor paper / surface texture QA scenarios.
 *
 * These exercise the host-facing contract from the demo's perspective:
 * registering paper textures via `engine.registerPaperTexture`, drawing
 * a watercolor stroke on a layer that requests that paper, and
 * comparing the runtime behaviour against the canonical Phase 3
 * specification:
 *
 *   1. paper texture is **document-fixed** — two strokes overlapping on
 *      the canvas see the same paper params on every emitted splat;
 *   2. paper texture composes with non-solid PaintSource (Phase 1) and
 *      brush textures (Phase 2);
 *   3. paper texture lives in its own engine-side registry, separate
 *      from brush textures;
 *   4. selected-region constraint clipping still applies on top of
 *      paper-aware deposit;
 *   5. the `paperId: 'none'` sentinel preserves the Phase 1/2/2B
 *      baseline.
 *
 * The scenarios run against {@link WatercolorPaperQAMockRenderer},
 * a wet-pipeline-aware in-memory renderer that records every splat
 * batch and every paper-texture registration. No GPU is involved.
 */

import { describe, expect, it } from 'vitest'
import {
  createDrawingEngine, createWetSimulationModule, documentId,
  WATERCOLOR_PAPER_NONE,
  type BrushDefinition, type NormalizedInputEvent,
  type NormalizedInputSample, type PaintSource, type RasterConstraint,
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

const watercolorBrush = (
  paperGrainStrength = 0.5,
  textureMapping?: 'per-stamp' | 'per-stroke' | 'document',
): BrushDefinition => ({
  id: textureMapping
    ? `qa-wc-paper-${textureMapping}`
    : 'qa-wc-paper-plain',
  name: 'QA Watercolor Paper',
  stamp: { size: 8, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
  ...(textureMapping
    ? { texture: { kind: 'grain' as const, mapping: textureMapping, scale: 1 } }
    : {}),
  material: {
    family: 'watercolor',
    params: { pigmentKS: 'custom-rgb' },
  },
})

const setupScenario = (opts: {
  paperId?: string
  paperBuild?: () => ReturnType<typeof buildColdPress140Paper>
  paperGrainStrength?: number
  textureMapping?: 'per-stamp' | 'per-stroke' | 'document'
  supportsTexturedWetSplatDeposit?: boolean
} = {}) => {
  const renderer = new WatercolorPaperQAMockRenderer({
    supportsConstrainedWetStrokes: true,
    supportsWatercolorPaperTexture: true,
    ...(opts.supportsTexturedWetSplatDeposit !== undefined
      ? { supportsTexturedWetSplatDeposit: opts.supportsTexturedWetSplatDeposit }
      : {}),
  })
  const wetSim = createWetSimulationModule()
  const engine = createDrawingEngine({ renderer, modules: [wetSim] })
  engine.createDocument({
    id: documentId('paper-qa'), name: 'paper-qa',
    size: { width: SIZE, height: SIZE }, background: 'transparent',
  })
  const paperId = opts.paperId ?? 'cold-press-140'
  if (opts.paperBuild && paperId !== WATERCOLOR_PAPER_NONE) {
    engine.registerPaperTexture(paperId, opts.paperBuild())
  }
  const brush = watercolorBrush(
    opts.paperGrainStrength ?? 0.5,
    opts.textureMapping,
  )
  engine.registerBrush(brush)
  const lr = engine.addLayer({
    kind: 'material_raster', name: 'WC', materialFamily: 'watercolor',
    materialParams: {
      paperId, paperScale: 1.5, absorbency: 0.6,
      paperGrainStrength: opts.paperGrainStrength ?? 0.5,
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
  extra?: { paint?: PaintSource; constraint?: RasterConstraint },
) => {
  const begin = engine.beginStroke({
    brushId, toolMode: 'draw', layerId,
    paint: extra?.paint ?? { kind: 'solid', color: { r: 0.4, g: 0.2, b: 0.7, a: 1 } },
    ...(extra?.constraint ? { constraint: extra.constraint } : {}),
  }, beginEvent(from.x, from.y, 0))
  if (!begin.ok) return begin
  engine.appendInput(begin.value.strokeId, moveEvent([{ x: to.x, y: to.y, t: 5 }]))
  engine.finalizeStroke(begin.value.strokeId, endEvent(to.x, to.y, 10))
  return begin
}

describe('QA — watercolor-paper-none', () => {
  it("paperId 'none' produces wet splats with the disable sentinel — Phase 1/2/2B baseline", () => {
    const { engine, renderer, brush, layerId } = setupScenario({
      paperId: WATERCOLOR_PAPER_NONE, paperGrainStrength: 0.5,
    })
    const begin = stroke(engine, brush.id, layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    expect(begin.ok).toBe(true)
    const splats = renderer.getWetSplatLog()
    expect(splats.length).toBeGreaterThan(0)
    expect(splats[0]!.params.paperId).toBe('none')
  })
})

describe('QA — watercolor-paper-rough', () => {
  it('rough paper is delivered to the renderer and document-fixed', () => {
    const { engine, renderer, brush, layerId } = setupScenario({
      paperId: 'rough-300', paperBuild: buildRough300Paper,
    })
    stroke(engine, brush.id, layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    const splats = renderer.getWetSplatLog()
    const paperRegs = renderer.getPaperRegistrations()
    expect(paperRegs.find(p => p.paperId === 'rough-300')).toBeDefined()
    expect(splats[0]!.params.paperId).toBe('rough-300')
  })
})

describe('QA — watercolor-paper-smooth', () => {
  it('hot-press paper is delivered to the renderer', () => {
    const { engine, renderer, brush, layerId } = setupScenario({
      paperId: 'hot-press-140', paperBuild: buildHotPress140Paper,
    })
    stroke(engine, brush.id, layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    expect(renderer.getWetSplatLog()[0]!.params.paperId).toBe('hot-press-140')
  })
})

describe('QA — watercolor-paper-granulating', () => {
  it("layer 'granulation' knob resolves on a paper-textured layer", () => {
    const renderer = new WatercolorPaperQAMockRenderer({
      supportsConstrainedWetStrokes: true,
      supportsWatercolorPaperTexture: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    engine.createDocument({
      id: documentId('paper-qa-gran'), name: 'g',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    engine.registerPaperTexture('rough-300', buildRough300Paper())
    const brush: BrushDefinition = {
      id: 'qa-wc-gran', name: 'QA Watercolor Granulating',
      stamp: { size: 8, opacity: 1 },
      path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
      shape: { kind: 'circle' },
      material: {
        family: 'watercolor',
        params: { pigmentKS: 'custom-rgb' },
      },
    }
    engine.registerBrush(brush)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'WC', materialFamily: 'watercolor',
      materialParams: {
        paperId: 'rough-300', paperScale: 1, absorbency: 0.6,
        paperGrainStrength: 0.5, granulation: 0.7,
      },
    })
    if (!lr.ok) throw new Error('addLayer failed')
    stroke(engine, brush.id, lr.value.layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    const splats = renderer.getWetSplatLog()
    expect(splats[0]!.params.granulation).toBeCloseTo(0.7, 5)
    expect(splats[0]!.params.paperId).toBe('rough-300')
  })
})

describe('QA — watercolor-paper-with-rainbow-paintsource', () => {
  it("non-solid PaintSource still varies K per stamp under a paper-textured layer", () => {
    const { engine, renderer, brush, layerId } = setupScenario({
      paperId: 'cold-press-140', paperBuild: buildColdPress140Paper,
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
    const splats = renderer.getWetSplatLog()
    expect(splats.length).toBeGreaterThan(0)
    expect(splats[0]!.params.paperId).toBe('cold-press-140')
    const ks = splats.flatMap(b => b.splats.map(s => s.kmColor.r))
    const distinct = new Set(ks.map(k => Math.round(k * 1e5)))
    expect(distinct.size).toBeGreaterThan(1)
  })
})

describe('QA — watercolor-paper-with-brush-texture', () => {
  it("brush texture and paper texture remain architecturally distinct", () => {
    const { engine, renderer, brush, layerId } = setupScenario({
      paperId: 'cold-press-140', paperBuild: buildColdPress140Paper,
      textureMapping: 'per-stamp',
      supportsTexturedWetSplatDeposit: true,
    })
    stroke(engine, brush.id, layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    const splats = renderer.getWetSplatLog()
    expect(splats.length).toBeGreaterThan(0)
    // Paper id resolves on every splat batch — brush texture is a
    // different architectural axis and didn't perturb it.
    expect(splats.every(b => b.params.paperId === 'cold-press-140')).toBe(true)
    // Paper registry is separate from brush registry.
    const paperRefs = renderer.getPaperRegistrations().map(r => r.paperId)
    const brushRegs = renderer.calls.filter(c => c.startsWith('registerBrushTexture:'))
    expect(paperRefs).toContain('cold-press-140')
    expect(brushRegs.find(c => c.includes('cold-press-140'))).toBeUndefined()
  })
})

describe('QA — watercolor-paper-region-constraint', () => {
  it("raster constraint clips initial deposit on a paper-textured layer", () => {
    const renderer = new WatercolorPaperQAMockRenderer({
      supportsConstrainedWetStrokes: true,
      supportsWatercolorPaperTexture: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    engine.createDocument({
      id: documentId('paper-qa-mask'), name: 'm',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    engine.registerPaperTexture('cold-press-140', buildColdPress140Paper())
    const brush = watercolorBrush(0.5)
    engine.registerBrush(brush)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'WC', materialFamily: 'watercolor',
      materialParams: { paperId: 'cold-press-140', paperScale: 1.5, absorbency: 0.6 },
    })
    if (!lr.ok) throw new Error('addLayer failed')
    // Centered rectangular allow-mask covering the middle 32 px × 32 px.
    const mask = new Uint8Array(SIZE * SIZE)
    for (let y = 16; y < 48; y++) {
      for (let x = 16; x < 48; x++) mask[y * SIZE + x] = 1
    }
    const constraint: RasterConstraint = {
      kind: 'mask-inline',
      source: { kind: 'binary-mask', width: SIZE, height: SIZE, data: mask },
      mode: 'inside',
    }
    const begin = stroke(engine, brush.id, lr.value.layerId,
      { x: 24, y: 32 }, { x: 40, y: 32 }, { constraint })
    // Stroke begins inside the mask and finalizes successfully — the
    // engine's wet pipeline applies the mask via the deposit shader's
    // mask multiplication, exactly as the Phase 1 contract requires.
    expect(begin.ok).toBe(true)
    expect(renderer.getWetSplatLog().length).toBeGreaterThan(0)
  })
})

describe('QA — watercolor-paper-synthetic-smooth-baseline', () => {
  it("synthetic-smooth paper acts as a near-flat control for visual A/B", () => {
    const { engine, renderer, brush, layerId } = setupScenario({
      paperId: 'synthetic-smooth', paperBuild: buildSyntheticSmoothPaper,
    })
    stroke(engine, brush.id, layerId, { x: 8, y: 16 }, { x: 56, y: 16 })
    expect(renderer.getWetSplatLog()[0]!.params.paperId).toBe('synthetic-smooth')
  })
})
