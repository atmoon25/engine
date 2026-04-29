/**
 * Watercolor brush × PaintSource — Phase 1 integration tests.
 *
 * Covers:
 *  - Solid PaintSource still feeds the wet pipeline (regression).
 *  - Linear / radial / rainbow / procedural-pattern PaintSource each
 *    deposit per-stamp varying K through the wet-deposit pipeline.
 *  - paintSamplingSpace 'stamp' rejects with `unsupported_feature`.
 *  - Constraint check still rejects when the renderer doesn't
 *    advertise constrained-wet support — for both solid and gradient
 *    PaintSource (regression).
 *  - Constrained watercolor stroke against a wet-capable renderer
 *    succeeds and deposits splats (the renderer is responsible for
 *    masking pigment mass; the engine's role is to emit the splats).
 *  - Cancel cleans up wet state.
 */

import { describe, expect, it } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { createWetSimulationModule } from '../../src/modules/wet-simulation-module.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import { beginEvent, moveEvent, endEvent } from '../helpers/input-fixtures.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import type { PaintSource } from '../../src/types/fill.js'

const SIZE = 64

const WATERCOLOR_BRUSH: BrushDefinition = {
  id: 'wc-test', name: 'Watercolor Test',
  stamp: { size: 6, opacity: 1 },
  path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
  material: { family: 'watercolor', params: { pigmentKS: 'custom-rgb' } },
}

const setup = (opts?: { supportsConstrainedWetStrokes?: boolean }) => {
  const renderer = new MockRenderer({
    ...(opts?.supportsConstrainedWetStrokes !== undefined
      ? { supportsConstrainedWetStrokes: opts.supportsConstrainedWetStrokes }
      : {}),
  })
  const wetSim = createWetSimulationModule()
  const engine = createDrawingEngine({ renderer, modules: [wetSim] })
  const created = engine.createDocument({
    id: documentId('d'), name: 'D',
    size: { width: SIZE, height: SIZE }, background: 'transparent',
  })
  if (!created.ok) throw new Error('createDocument failed')
  engine.registerBrush(WATERCOLOR_BRUSH)
  const lr = engine.addLayer({
    kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
  })
  if (!lr.ok) throw new Error('addLayer failed')
  return { engine, renderer, wetSim, layerId: lr.value.layerId }
}

const drawShortStroke = (
  engine: ReturnType<typeof setup>['engine'],
  paint: PaintSource,
  paintSamplingSpace?: 'document' | 'stroke' | 'stamp',
) => {
  const ctx = setup()
  // Reuse the engine if supplied, otherwise produce one — the tests
  // below all want fresh engines so we always make a new one.
  void ctx
  return null
}
void drawShortStroke

describe('watercolor brush × PaintSource — solid (regression)', () => {
  it('accepts solid PaintSource and emits wet splats with per-stroke K/S', () => {
    const { engine, renderer, layerId } = setup()
    const begin = engine.beginStroke({
      brushId: WATERCOLOR_BRUSH.id, toolMode: 'draw', layerId,
      paint: { kind: 'solid', color: { r: 0.1, g: 0.2, b: 0.6, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    expect(engine.appendInput(begin.value.strokeId,
      moveEvent([{ x: 30, y: 10, t: 5 }, { x: 50, y: 10, t: 10 }])).ok).toBe(true)
    expect(engine.finalizeStroke(begin.value.strokeId, endEvent(50, 10, 15)).ok).toBe(true)
    const splats = renderer.getWetSplatLog()
    // At least one batch of splats was deposited.
    expect(splats.length).toBeGreaterThan(0)
    // Solid PaintSource means every splat in the stroke shares the
    // same per-stroke K (within float tolerance).
    const allKR = splats.flatMap(s => s.splats.map(sp => sp.kmColor.r))
    expect(allKR.length).toBeGreaterThan(1)
    for (let i = 1; i < allKR.length; i++) {
      expect(allKR[i]).toBeCloseTo(allKR[0]!, 6)
    }
  })

  it('does not write through the masked-source CPU preview path for solid watercolor', () => {
    const { engine, renderer, layerId } = setup()
    const begin = engine.beginStroke({
      brushId: WATERCOLOR_BRUSH.id, toolMode: 'draw', layerId,
      paint: { kind: 'solid', color: { r: 0.5, g: 0.5, b: 0.5, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    expect(engine.appendInput(begin.value.strokeId,
      moveEvent([{ x: 30, y: 10, t: 5 }])).ok).toBe(true)
    engine.finalizeStroke(begin.value.strokeId, endEvent(30, 10, 10))
    // Wet pipeline owns the deposit — no PaintSource preview tiles.
    expect(renderer.getPreviewLog().length).toBe(0)
    expect(renderer.getWetSplatLog().length).toBeGreaterThan(0)
  })
})

describe('watercolor brush × PaintSource — gradient / rainbow / pattern', () => {
  const NON_SOLID_PAINTS: { name: string; paint: PaintSource }[] = [
    {
      name: 'linear-gradient',
      paint: {
        kind: 'linear-gradient',
        from: { x: 0, y: 0 }, to: { x: SIZE, y: 0 },
        stops: [
          { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
          { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
        ],
      },
    },
    {
      name: 'radial-gradient',
      paint: {
        kind: 'radial-gradient',
        center: { x: SIZE / 2, y: SIZE / 2 }, radius: SIZE / 2,
        stops: [
          { offset: 0, color: { r: 1, g: 1, b: 0, a: 1 } },
          { offset: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
        ],
      },
    },
    {
      name: 'rainbow-gradient',
      paint: {
        kind: 'rainbow-gradient',
        from: { x: 0, y: 0 }, to: { x: SIZE, y: 0 },
        alpha: 1,
      },
    },
    {
      name: 'procedural-pattern',
      paint: {
        kind: 'procedural-pattern',
        pattern: 'stripes',
        foreground: { r: 1, g: 0, b: 0, a: 1 },
        background: { r: 0, g: 0, b: 1, a: 1 },
        size: 6,
        spacing: 12,
      },
    },
  ]

  for (const { name, paint } of NON_SOLID_PAINTS) {
    it(`${name} — emits per-stamp varying K through the wet pipeline`, () => {
      const { engine, renderer, layerId } = setup()
      const begin = engine.beginStroke({
        brushId: WATERCOLOR_BRUSH.id, toolMode: 'draw', layerId,
        paint,
        paintSamplingSpace: 'document',
      }, beginEvent(2, 32, 0))
      expect(begin.ok).toBe(true)
      if (!begin.ok) return
      expect(engine.appendInput(begin.value.strokeId,
        moveEvent([{ x: 30, y: 32, t: 5 }, { x: 60, y: 32, t: 10 }])).ok).toBe(true)
      expect(engine.finalizeStroke(begin.value.strokeId, endEvent(60, 32, 15)).ok).toBe(true)
      const allSplats = renderer.getWetSplatLog().flatMap(b => b.splats)
      expect(allSplats.length).toBeGreaterThan(2)
      // Per-stamp sampling means at least two stamps have visibly
      // different K — the spec forbids collapsing to a single
      // representative color.
      const kRange = (xs: number[]): number =>
        Math.max(...xs) - Math.min(...xs)
      const rs = allSplats.map(s => s.kmColor.r)
      const gs = allSplats.map(s => s.kmColor.g)
      const bs = allSplats.map(s => s.kmColor.b)
      const maxRange = Math.max(kRange(rs), kRange(gs), kRange(bs))
      expect(maxRange).toBeGreaterThan(0.05)
    })
  }

  it('rainbow-gradient with stroke-space sampling varies along path even for stationary x', () => {
    // A stroke that walks along the y axis still advances cumulative
    // path distance; rainbow + stroke sampling must therefore yield
    // distinct hues even though every stamp shares document x.
    const { engine, renderer, layerId } = setup()
    const begin = engine.beginStroke({
      brushId: WATERCOLOR_BRUSH.id, toolMode: 'draw', layerId,
      paint: {
        kind: 'rainbow-gradient',
        from: { x: 0, y: 0 }, to: { x: 80, y: 0 },
        alpha: 1,
      },
      paintSamplingSpace: 'stroke',
    }, beginEvent(32, 5, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    expect(engine.appendInput(begin.value.strokeId,
      moveEvent([{ x: 32, y: 30, t: 10 }, { x: 32, y: 55, t: 20 }])).ok).toBe(true)
    expect(engine.finalizeStroke(begin.value.strokeId, endEvent(32, 55, 25)).ok).toBe(true)
    const allSplats = renderer.getWetSplatLog().flatMap(b => b.splats)
    expect(allSplats.length).toBeGreaterThan(2)
    const rs = allSplats.map(s => s.kmColor.r)
    const bs = allSplats.map(s => s.kmColor.b)
    const range = Math.max(
      Math.max(...rs) - Math.min(...rs),
      Math.max(...bs) - Math.min(...bs),
    )
    expect(range).toBeGreaterThan(0.05)
  })
})

describe('watercolor brush × PaintSource — rejection', () => {
  it("rejects paintSamplingSpace 'stamp' with unsupported_feature for non-solid paint", () => {
    const { engine, layerId } = setup()
    const begin = engine.beginStroke({
      brushId: WATERCOLOR_BRUSH.id, toolMode: 'draw', layerId,
      paint: {
        kind: 'linear-gradient',
        from: { x: 0, y: 0 }, to: { x: SIZE, y: 0 },
        stops: [
          { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
          { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
        ],
      },
      paintSamplingSpace: 'stamp',
    }, beginEvent(2, 32, 0))
    expect(begin.ok).toBe(false)
    if (begin.ok) return
    expect(begin.error.code).toBe('unsupported_feature')
    // Error message must call out the deferred phase so callers know
    // it's a known limitation, not a permanent rejection.
    expect(begin.error.message).toMatch(/Phase 2|brush texture/i)
  })

  it("accepts paintSamplingSpace 'stamp' for SOLID paint (sampling space is moot)", () => {
    const { engine, layerId } = setup()
    const begin = engine.beginStroke({
      brushId: WATERCOLOR_BRUSH.id, toolMode: 'draw', layerId,
      paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
      paintSamplingSpace: 'stamp',
    }, beginEvent(2, 32, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    engine.cancelStroke(begin.value.strokeId)
  })
})

describe('watercolor brush × PaintSource × constraint', () => {
  const centerRectMask = (): Uint8Array => {
    const data = new Uint8Array(SIZE * SIZE)
    for (let y = 16; y <= 47; y++) {
      for (let x = 16; x <= 47; x++) {
        data[y * SIZE + x] = 1
      }
    }
    return data
  }

  it('refuses constrained watercolor + solid PaintSource when renderer lacks wet-mask support', () => {
    const { engine, layerId } = setup({ supportsConstrainedWetStrokes: false })
    const begin = engine.beginStroke({
      brushId: WATERCOLOR_BRUSH.id, toolMode: 'draw', layerId,
      paint: { kind: 'solid', color: { r: 0.1, g: 0.2, b: 0.6, a: 1 } },
      constraint: {
        kind: 'mask-inline',
        source: { kind: 'binary-mask', width: SIZE, height: SIZE, data: centerRectMask() },
      },
    }, beginEvent(20, 20, 0))
    expect(begin.ok).toBe(false)
    if (begin.ok) return
    expect(begin.error.code).toBe('unsupported_feature')
  })

  it('refuses constrained watercolor + gradient PaintSource when renderer lacks wet-mask support', () => {
    const { engine, layerId } = setup({ supportsConstrainedWetStrokes: false })
    const begin = engine.beginStroke({
      brushId: WATERCOLOR_BRUSH.id, toolMode: 'draw', layerId,
      paint: {
        kind: 'linear-gradient',
        from: { x: 0, y: 0 }, to: { x: SIZE, y: 0 },
        stops: [
          { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
          { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
        ],
      },
      paintSamplingSpace: 'document',
      constraint: {
        kind: 'mask-inline',
        source: { kind: 'binary-mask', width: SIZE, height: SIZE, data: centerRectMask() },
      },
    }, beginEvent(20, 20, 0))
    expect(begin.ok).toBe(false)
    if (begin.ok) return
    expect(begin.error.code).toBe('unsupported_feature')
  })

  it('accepts constrained watercolor + gradient PaintSource when renderer advertises wet-mask support', () => {
    const { engine, renderer, layerId } = setup({ supportsConstrainedWetStrokes: true })
    const begin = engine.beginStroke({
      brushId: WATERCOLOR_BRUSH.id, toolMode: 'draw', layerId,
      paint: {
        kind: 'linear-gradient',
        from: { x: 0, y: 0 }, to: { x: SIZE, y: 0 },
        stops: [
          { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
          { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
        ],
      },
      paintSamplingSpace: 'document',
      constraint: {
        kind: 'mask-inline',
        source: { kind: 'binary-mask', width: SIZE, height: SIZE, data: centerRectMask() },
      },
    }, beginEvent(20, 20, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    expect(engine.appendInput(begin.value.strokeId,
      moveEvent([{ x: 30, y: 30, t: 5 }, { x: 40, y: 40, t: 10 }])).ok).toBe(true)
    expect(engine.finalizeStroke(begin.value.strokeId, endEvent(40, 40, 15)).ok).toBe(true)
    // The engine emitted splats; clipping inside the mask is the
    // renderer's job (wet-deposit shader multiplies the mask into
    // pigment mass), and the engine's contract is fulfilled by
    // simply forwarding the splats.
    expect(renderer.getWetSplatLog().length).toBeGreaterThan(0)
  })
})

describe('watercolor brush × PaintSource — cancel cleans up wet state', () => {
  it('cancelStroke discards wet layer state for both solid and gradient paints', () => {
    for (const paint of [
      { kind: 'solid' as const, color: { r: 0, g: 0, b: 0, a: 1 } },
      {
        kind: 'rainbow-gradient' as const,
        from: { x: 0, y: 0 }, to: { x: SIZE, y: 0 },
        alpha: 1,
      },
    ]) {
      const { engine, renderer, layerId } = setup()
      const begin = engine.beginStroke({
        brushId: WATERCOLOR_BRUSH.id, toolMode: 'draw', layerId,
        paint,
        ...(paint.kind === 'rainbow-gradient' ? { paintSamplingSpace: 'document' as const } : {}),
      }, beginEvent(10, 10, 0))
      expect(begin.ok).toBe(true)
      if (!begin.ok) continue
      expect(engine.appendInput(begin.value.strokeId,
        moveEvent([{ x: 20, y: 20, t: 5 }])).ok).toBe(true)
      expect(engine.cancelStroke(begin.value.strokeId).ok).toBe(true)
      // discardWetLayer was called → wet layer state cleared.
      expect(renderer.calls.some(c => c.startsWith('discardWetLayer'))).toBe(true)
    }
  })
})
