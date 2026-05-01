/**
 * Phase 3 — watercolor paper / surface texture integration.
 *
 * Covers:
 *  - Paper textures register against the dedicated paper registry, not
 *    the brush registry.
 *  - The Phase 3 stroke gate accepts a watercolor stroke whose layer
 *    requests a registered paper id with non-zero `paperGrainStrength`
 *    only when the renderer advertises
 *    `supportsWatercolorPaperTexture`.
 *  - `paperId: 'none'` and `paperGrainStrength: 0` short-circuit the
 *    gate so the Phase 1 / 2 / 2B baseline behaves unchanged on
 *    renderers that do not advertise paper support.
 *  - Document-fixed sampling: two strokes that overlap on the canvas
 *    see the same paperId / paperScale on every emitted splat batch.
 *  - Brush-texture mapping changes do not change the paper texture
 *    parameters delivered to the renderer.
 *  - Paper texture composes with existing Phase 1 PaintSource and Phase
 *    2 brush-texture watercolor flows.
 *  - `'none'` is rejected as a register key so layers that opt out by
 *    sentinel cannot accidentally have a real paper bound under it.
 */

import { describe, expect, it } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { createWetSimulationModule } from '../../src/modules/wet-simulation-module.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import { beginEvent, moveEvent, endEvent } from '../helpers/input-fixtures.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { WATERCOLOR_PAPER_NONE } from '../../src/types/wet-sim.js'

const SIZE = 64

const WATERCOLOR_BRUSH: BrushDefinition = {
  id: 'wc-paper-test', name: 'Watercolor Paper Test',
  stamp: { size: 6, opacity: 1 },
  path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
  material: { family: 'watercolor', params: { pigmentKS: 'custom-rgb' } },
}

const ROUGH_PAPER_RGBA = (() => {
  // 4×4 height-map: alternating peaks and valleys so a wet-sim shader
  // sample sees real variation. Test only inspects the bytes the engine
  // forwards to the renderer; no GPU is involved.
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
  readonly supportsWatercolorPaperTexture?: boolean
  readonly paperId?: string
  readonly registerPaper?: boolean
  readonly paperGrainStrength?: number
}

const setup = (opts: SetupOpts = {}) => {
  const renderer = new MockRenderer({
    supportsConstrainedWetStrokes: true,
    ...(opts.supportsWatercolorPaperTexture !== undefined
      ? { supportsWatercolorPaperTexture: opts.supportsWatercolorPaperTexture }
      : {}),
  })
  const wetSim = createWetSimulationModule()
  const engine = createDrawingEngine({ renderer, modules: [wetSim] })
  const created = engine.createDocument({
    id: documentId('d'), name: 'D',
    size: { width: SIZE, height: SIZE }, background: 'transparent',
  })
  if (!created.ok) throw new Error('createDocument failed')

  const paperId = opts.paperId ?? 'rough-300-test'
  if (opts.registerPaper !== false && paperId !== WATERCOLOR_PAPER_NONE) {
    const reg = engine.registerPaperTexture(paperId, ROUGH_PAPER_RGBA)
    if (!reg.ok) throw new Error(`registerPaperTexture failed: ${reg.error.message}`)
  }

  const brush: BrushDefinition = {
    ...WATERCOLOR_BRUSH,
    material: {
      family: 'watercolor',
      params: {
        pigmentKS: 'custom-rgb',
      },
    },
  }
  engine.registerBrush(brush)

  const lr = engine.addLayer({
    kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    materialParams: {
      paperId, paperScale: 1.5, absorbency: 0.6,
      paperGrainStrength: opts.paperGrainStrength ?? 0.5,
    },
  })
  if (!lr.ok) throw new Error('addLayer failed')
  return { engine, renderer, wetSim, layerId: lr.value.layerId, brush, paperId }
}

const drawStroke = (
  engine: ReturnType<typeof setup>['engine'],
  brushId: string,
  layerId: ReturnType<typeof setup>['layerId'],
  from: { x: number; y: number },
  to: { x: number; y: number },
) => {
  const begin = engine.beginStroke({
    brushId, toolMode: 'draw', layerId,
    paint: { kind: 'solid', color: { r: 0.2, g: 0.3, b: 0.6, a: 1 } },
  }, beginEvent(from.x, from.y, 0))
  if (!begin.ok) return begin
  engine.appendInput(begin.value.strokeId,
    moveEvent([{ x: to.x, y: to.y, t: 5 }]))
  engine.finalizeStroke(begin.value.strokeId, endEvent(to.x, to.y, 10))
  return begin
}

describe('watercolor — Phase 3 paper-texture registry', () => {
  it('routes registerPaperTexture to the paper API and not the brush API', () => {
    const { renderer } = setup()
    const papers = renderer.getPaperRegistrations()
    expect(papers.length).toBe(1)
    expect(papers[0]!.paperId).toBe('rough-300-test')
    expect(renderer.getPaperTextureCount()).toBe(1)
    // Brush-texture API must NOT have been called for paper.
    const brushCalls = renderer.calls.filter(c => c.startsWith('registerBrushTexture:'))
    expect(brushCalls).toEqual([])
  })

  it("rejects registerPaperTexture('none') so the disable sentinel cannot be shadowed", () => {
    const renderer = new MockRenderer({})
    const engine = createDrawingEngine({
      renderer, modules: [createWetSimulationModule()],
    })
    const created = engine.createDocument({
      id: documentId('d-sentinel'), name: 'D', size: { width: 4, height: 4 },
      background: 'transparent',
    })
    expect(created.ok).toBe(true)
    const r = engine.registerPaperTexture(WATERCOLOR_PAPER_NONE, ROUGH_PAPER_RGBA)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error.code).toBe('invalid_argument')
      expect(r.error.message).toMatch(/none/i)
    }
  })

  it('takes a defensive copy of the source bytes', () => {
    const renderer = new MockRenderer({})
    const engine = createDrawingEngine({
      renderer, modules: [createWetSimulationModule()],
    })
    engine.createDocument({
      id: documentId('d-copy'), name: 'D', size: { width: 4, height: 4 },
      background: 'transparent',
    })
    const pixels = new Uint8Array(4 * 4 * 4).fill(128)
    const src = { kind: 'rgba' as const, width: 4, height: 4, pixels }
    engine.registerPaperTexture('cp', src)
    // Mutate the original buffer after register; the renderer's
    // recorded copy must not change.
    pixels.fill(0)
    const recorded = renderer.getPaperRegistrations()[0]!.source
    expect(recorded.kind).toBe('rgba')
    if (recorded.kind !== 'rgba') return
    expect(recorded.pixels.every(b => b === 128)).toBe(true)
  })

  it('releasePaperTexture removes the entry', () => {
    const { engine, renderer, paperId } = setup()
    expect(renderer.getPaperTextureCount()).toBe(1)
    const rel = engine.releasePaperTexture(paperId)
    expect(rel.ok).toBe(true)
    expect(renderer.getPaperTextureCount()).toBe(0)
  })
})

describe('watercolor — Phase 3 capability gate', () => {
  it('rejects when the layer requests a registered paper without renderer capability', () => {
    const { engine, brush, layerId } = setup({
      supportsWatercolorPaperTexture: false,
      paperGrainStrength: 0.6,
    })
    const begin = engine.beginStroke({
      brushId: brush.id, toolMode: 'draw', layerId,
      paint: { kind: 'solid', color: { r: 0.5, g: 0.5, b: 0.5, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(begin.ok).toBe(false)
    if (begin.ok) return
    expect(begin.error.code).toBe('unsupported_feature')
    expect(begin.error.message).toMatch(/paper|supportsWatercolorPaperTexture/i)
  })

  it('accepts when the renderer advertises the capability', () => {
    const { engine, brush, layerId } = setup({
      supportsWatercolorPaperTexture: true,
      paperGrainStrength: 0.6,
    })
    const begin = engine.beginStroke({
      brushId: brush.id, toolMode: 'draw', layerId,
      paint: { kind: 'solid', color: { r: 0.5, g: 0.5, b: 0.5, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    engine.finalizeStroke(begin.value.strokeId, endEvent(10, 10, 5))
  })

  it("paperGrainStrength === 0 short-circuits the gate (Phase 1/2 baseline preserved)", () => {
    const { engine, brush, layerId } = setup({
      supportsWatercolorPaperTexture: false,
      paperGrainStrength: 0,
    })
    const begin = engine.beginStroke({
      brushId: brush.id, toolMode: 'draw', layerId,
      paint: { kind: 'solid', color: { r: 0.5, g: 0.5, b: 0.5, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(begin.ok).toBe(true)
  })

  it("paperId === 'none' short-circuits the gate even when paperGrainStrength > 0", () => {
    const { engine, brush, layerId } = setup({
      supportsWatercolorPaperTexture: false,
      paperId: WATERCOLOR_PAPER_NONE,
      registerPaper: false,
      paperGrainStrength: 0.8,
    })
    const begin = engine.beginStroke({
      brushId: brush.id, toolMode: 'draw', layerId,
      paint: { kind: 'solid', color: { r: 0.5, g: 0.5, b: 0.5, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(begin.ok).toBe(true)
  })

  it('unregistered paperId short-circuits the gate (no asset behind the id)', () => {
    // Layer references a paper id but the host never registered it.
    // The wet-sim shader will bind null and `u_paperReady` will be 0;
    // there's nothing to honour, so the engine accepts.
    const { engine, brush, layerId } = setup({
      supportsWatercolorPaperTexture: false,
      paperId: 'not-registered',
      registerPaper: false,
      paperGrainStrength: 0.5,
    })
    const begin = engine.beginStroke({
      brushId: brush.id, toolMode: 'draw', layerId,
      paint: { kind: 'solid', color: { r: 0.5, g: 0.5, b: 0.5, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(begin.ok).toBe(true)
  })

  // The next two cases pin the broader interpretation of the gate:
  // paper height is consumed by THREE shader paths (deposit grain in
  // `wet-deposit-frag`, capillary channelisation in `wet-capillary-frag`,
  // granulation sedimentation in `wet-edge-deposit-frag`). Treating
  // the gate as `paperGrainStrength > 0` only would silently drop
  // paperTooth / granulation effects on capability-less renderers;
  // the rejection must trip on ANY paper-driven knob.
  it("rejects when paperTooth > 0 with a registered paper but paperGrainStrength = 0", () => {
    const renderer = new MockRenderer({
      supportsConstrainedWetStrokes: true,
      supportsWatercolorPaperTexture: false,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    engine.createDocument({
      id: documentId('paper-tooth-gate'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    engine.registerPaperTexture('rough-300-test', ROUGH_PAPER_RGBA)
    const brush: BrushDefinition = {
      id: 'wc-paper-tooth', name: 'Watercolor Paper Tooth',
      stamp: { size: 6, opacity: 1 },
      path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
      shape: { kind: 'circle' },
      material: {
        family: 'watercolor',
        params: {
          pigmentKS: 'custom-rgb',
        },
      },
    }
    engine.registerBrush(brush)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
      materialParams: {
        paperId: 'rough-300-test', paperScale: 1.5, absorbency: 0.6,
        paperGrainStrength: 0, paperTooth: 0.7,
      },
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: brush.id, toolMode: 'draw', layerId: lr.value.layerId,
      paint: { kind: 'solid', color: { r: 0.5, g: 0.5, b: 0.5, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(begin.ok).toBe(false)
    if (begin.ok) return
    expect(begin.error.code).toBe('unsupported_feature')
    expect(begin.error.message).toMatch(/paperTooth/i)
  })

  it("rejects when granulation > 0 with a registered paper but paperGrainStrength = 0", () => {
    const renderer = new MockRenderer({
      supportsConstrainedWetStrokes: true,
      supportsWatercolorPaperTexture: false,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    engine.createDocument({
      id: documentId('paper-gran-gate'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    engine.registerPaperTexture('rough-300-test', ROUGH_PAPER_RGBA)
    const brush: BrushDefinition = {
      id: 'wc-paper-gran', name: 'Watercolor Paper Granulation',
      stamp: { size: 6, opacity: 1 },
      path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
      shape: { kind: 'circle' },
      material: {
        family: 'watercolor',
        params: {
          pigmentKS: 'custom-rgb',
        },
      },
    }
    engine.registerBrush(brush)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
      materialParams: {
        paperId: 'rough-300-test', paperScale: 1, absorbency: 0.6,
        paperGrainStrength: 0, granulation: 0.6,
      },
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: brush.id, toolMode: 'draw', layerId: lr.value.layerId,
      paint: { kind: 'solid', color: { r: 0.5, g: 0.5, b: 0.5, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(begin.ok).toBe(false)
    if (begin.ok) return
    expect(begin.error.code).toBe('unsupported_feature')
    expect(begin.error.message).toMatch(/granulation/i)
  })

  it("accepts when ALL paper knobs are zero even with a registered paper (full opt-out)", () => {
    const renderer = new MockRenderer({
      supportsConstrainedWetStrokes: true,
      supportsWatercolorPaperTexture: false,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    engine.createDocument({
      id: documentId('paper-allzero'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    engine.registerPaperTexture('rough-300-test', ROUGH_PAPER_RGBA)
    const brush: BrushDefinition = {
      id: 'wc-paper-allzero', name: 'Watercolor Paper All Zero',
      stamp: { size: 6, opacity: 1 },
      path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
      shape: { kind: 'circle' },
      material: {
        family: 'watercolor',
        params: {
          pigmentKS: 'custom-rgb',
        },
      },
    }
    engine.registerBrush(brush)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
      materialParams: {
        paperId: 'rough-300-test', paperScale: 1, absorbency: 0.6,
        paperGrainStrength: 0, paperTooth: 0, granulation: 0,
      },
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: brush.id, toolMode: 'draw', layerId: lr.value.layerId,
      paint: { kind: 'solid', color: { r: 0.5, g: 0.5, b: 0.5, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(begin.ok).toBe(true)
  })
})

describe('watercolor — Phase 3 document-fixed sampling', () => {
  it('two strokes overlapping on the canvas see the same paperId / paperScale', () => {
    const { engine, renderer, brush, layerId } = setup({
      supportsWatercolorPaperTexture: true,
      paperGrainStrength: 0.5,
    })
    drawStroke(engine, brush.id, layerId, { x: 16, y: 16 }, { x: 32, y: 16 })
    drawStroke(engine, brush.id, layerId, { x: 16, y: 16 }, { x: 32, y: 16 })
    const log = renderer.getWetSplatLog()
    expect(log.length).toBeGreaterThanOrEqual(2)
    const first = log[0]!
    const last = log[log.length - 1]!
    // Same paper id + scale on every batch — these are document/layer
    // properties, not stroke- or stamp-locals.
    expect(first.params.paperId).toBe(last.params.paperId)
    expect(first.params.paperScale).toBe(last.params.paperScale)
    expect(first.params.paperId).toBe('rough-300-test')
    expect(first.params.paperScale).toBe(1.5)
  })

  it("changing brush texture mapping does not change paper params delivered to the renderer", () => {
    // Per-stamp / document mappings need supportsTexturedWetSplatDeposit
    // because the brush carries a 'grain' texture; build the mock with
    // both capabilities so the gate accepts the strokes and we can
    // assert paper params remain stable across mapping changes.
    const renderer = new MockRenderer({
      supportsConstrainedWetStrokes: true,
      supportsTexturedWetSplatDeposit: true,
      supportsWatercolorPaperTexture: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d-mapping'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    if (!created.ok) throw new Error('createDocument failed')
    engine.registerPaperTexture('rough-300-test', ROUGH_PAPER_RGBA)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
      materialParams: {
        paperId: 'rough-300-test', paperScale: 1.5, absorbency: 0.6,
        paperGrainStrength: 0.5,
      },
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const layerId = lr.value.layerId
    // Same brush twice but with two different texture mappings — a
    // brush-side concern. Paper params live on the layer and must not
    // be perturbed by brush texture mapping changes.
    const brushPerStamp: BrushDefinition = {
      id: 'wc-paper-brush-per-stamp', name: 'Per-stamp',
      stamp: { size: 6, opacity: 1 },
      path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
      shape: { kind: 'circle' },
      texture: { kind: 'grain', mapping: 'per-stamp', scale: 1 },
      material: { family: 'watercolor', params: { pigmentKS: 'custom-rgb' } },
    }
    const brushDocument: BrushDefinition = {
      ...brushPerStamp,
      id: 'wc-paper-brush-document',
      name: 'Document',
      texture: { kind: 'grain', mapping: 'document', scale: 1 },
    }
    engine.registerBrush(brushPerStamp)
    engine.registerBrush(brushDocument)
    drawStroke(engine, brushPerStamp.id, layerId, { x: 16, y: 16 }, { x: 28, y: 16 })
    const logA = renderer.getWetSplatLog().slice()
    drawStroke(engine, brushDocument.id, layerId, { x: 16, y: 16 }, { x: 28, y: 16 })
    const logB = renderer.getWetSplatLog().slice(logA.length)
    const paperA = logA[0]!.params
    const paperB = logB[0]!.params
    expect(paperA.paperId).toBe(paperB.paperId)
    expect(paperA.paperScale).toBe(paperB.paperScale)
    expect(paperA.paperGrainStrength).toBe(paperB.paperGrainStrength)
  })
})

describe('watercolor — Phase 3 composition with existing flows', () => {
  it('paper texture coexists with non-solid PaintSource (Phase 1)', () => {
    const { engine, renderer, brush, layerId } = setup({
      supportsWatercolorPaperTexture: true,
      paperGrainStrength: 0.5,
    })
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
    }, beginEvent(10, 10, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    engine.appendInput(begin.value.strokeId,
      moveEvent([{ x: 30, y: 10, t: 5 }, { x: 50, y: 10, t: 10 }]))
    engine.finalizeStroke(begin.value.strokeId, endEvent(50, 10, 15))
    const log = renderer.getWetSplatLog()
    expect(log.length).toBeGreaterThan(0)
    expect(log[0]!.params.paperId).toBe('rough-300-test')
    // Non-solid paint produced varying K across stamps (regression).
    const ks = log.flatMap(b => b.splats.map(s => s.kmColor.r))
    const distinct = new Set(ks.map(k => Math.round(k * 1e6)))
    expect(distinct.size).toBeGreaterThan(1)
  })

  it('paper texture coexists with brush texture / custom-tip deposit (Phase 2)', () => {
    const renderer = new MockRenderer({
      supportsConstrainedWetStrokes: true,
      supportsTexturedWetSplatDeposit: true,
      supportsWatercolorPaperTexture: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d-papertex'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    if (!created.ok) throw new Error('createDocument failed')
    const reg = engine.registerPaperTexture('rough-300-test', ROUGH_PAPER_RGBA)
    expect(reg.ok).toBe(true)
    const brushTex: BrushDefinition = {
      id: 'wc-paper-grainy', name: 'Watercolor Paper + Grain',
      stamp: { size: 8, opacity: 1 },
      path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
      shape: { kind: 'circle' },
      texture: { kind: 'grain', mapping: 'per-stamp', scale: 1 },
      material: { family: 'watercolor', params: { pigmentKS: 'custom-rgb' } },
    }
    engine.registerBrush(brushTex)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
      materialParams: {
        paperId: 'rough-300-test', paperScale: 1.0, absorbency: 0.5,
        paperGrainStrength: 0.6,
      },
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: brushTex.id, toolMode: 'draw', layerId: lr.value.layerId,
      paint: { kind: 'solid', color: { r: 0.4, g: 0.2, b: 0.7, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    engine.appendInput(begin.value.strokeId,
      moveEvent([{ x: 30, y: 10, t: 5 }]))
    engine.finalizeStroke(begin.value.strokeId, endEvent(30, 10, 10))
    const log = renderer.getWetSplatLog()
    expect(log.length).toBeGreaterThan(0)
    expect(log[0]!.params.paperId).toBe('rough-300-test')
    expect(log[0]!.params.paperGrainStrength).toBeCloseTo(0.6, 5)
  })
})
