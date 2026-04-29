/**
 * Watercolor brush × PaintSource — Phase 1 + Phase 2 + Phase 2B
 * integration tests.
 *
 * Covers:
 *  - Solid PaintSource still feeds the wet pipeline (regression).
 *  - Linear / radial / rainbow / procedural-pattern PaintSource each
 *    deposit per-stamp varying K through the wet-deposit pipeline.
 *  - paintSamplingSpace 'stamp' with non-solid PaintSource is gated
 *    on `supportsPerPixelWetPaintSourceDeposit`: rejects with
 *    `unsupported_feature` when the renderer doesn't advertise the
 *    capability, and is accepted (Phase 2B path with per-stamp
 *    pigment footprints) when it does.
 *  - Constraint check still rejects when the renderer doesn't
 *    advertise constrained-wet support — for both solid and gradient
 *    PaintSource (regression).
 *  - Constrained watercolor stroke against a wet-capable renderer
 *    succeeds and deposits splats (the renderer is responsible for
 *    masking pigment mass; the engine's role is to emit the splats).
 *  - Cancel cleans up wet state.
 *  - Phase 2: brush texture / custom-tip watercolor strokes accept on
 *    a renderer that advertises supportsTexturedWetSplatDeposit;
 *    reject otherwise. Constrained textured watercolor still works.
 *    Stamp path metadata reaches the renderer.
 *  - Phase 2B: when the renderer advertises
 *    `supportsPerPixelWetPaintSourceDeposit`, every splat in a
 *    non-solid + 'stamp' watercolor stroke carries a 32×32 RGBA
 *    pigment footprint with pigment that varies across the footprint;
 *    solid PaintSource and non-stamp sampling spaces continue to
 *    skip footprint allocation.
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

type SetupOpts = {
  readonly supportsConstrainedWetStrokes?: boolean
  readonly supportsTexturedWetSplatDeposit?: boolean
  /**
   * When true, the setup also advertises the textured wet-deposit
   * capability — the default for tests that exercise brush texture
   * / custom-tip behaviour. Defaults to true on the simple `setup()`
   * since most callers want tessellation to succeed; set false to
   * explicitly exercise the rejection path.
   */
}

const setup = (opts?: SetupOpts) => {
  const renderer = new MockRenderer({
    ...(opts?.supportsConstrainedWetStrokes !== undefined
      ? { supportsConstrainedWetStrokes: opts.supportsConstrainedWetStrokes }
      : {}),
    ...(opts?.supportsTexturedWetSplatDeposit !== undefined
      ? { supportsTexturedWetSplatDeposit: opts.supportsTexturedWetSplatDeposit }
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

const grainTexturedBrush = (id = 'wc-grain'): BrushDefinition => ({
  id, name: 'Watercolor Grain Test',
  stamp: { size: 8, opacity: 1 },
  path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
  texture: { kind: 'grain', mapping: 'per-stamp', scale: 1 },
  material: { family: 'watercolor', params: { pigmentKS: 'custom-rgb' } },
})

const customTipBrush = (id: string, assetRef: string): BrushDefinition => ({
  id, name: 'Watercolor Custom Tip',
  stamp: { size: 12, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'custom', assetRef },
  material: { family: 'watercolor', params: { pigmentKS: 'custom-rgb' } },
})

const customTextureBrush = (id: string, assetRef: string): BrushDefinition => ({
  id, name: 'Watercolor Custom Texture',
  stamp: { size: 8, opacity: 1 },
  path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
  texture: { kind: 'custom', assetRef, mapping: 'per-stamp', scale: 1 },
  material: { family: 'watercolor', params: { pigmentKS: 'custom-rgb' } },
})

const rollingTextureBrush: BrushDefinition = {
  id: 'wc-rolling', name: 'Rolling Watercolor',
  stamp: { size: 8, opacity: 1 },
  path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
  texture: { kind: 'grain', mapping: 'rolling', scale: 1 },
  material: { family: 'watercolor', params: { pigmentKS: 'custom-rgb' } },
}

const makeRgbaAsset = (size = 4): { kind: 'rgba'; width: number; height: number; pixels: Uint8Array } => {
  const pixels = new Uint8Array(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    pixels[i * 4] = 255
    pixels[i * 4 + 1] = 255
    pixels[i * 4 + 2] = 255
    pixels[i * 4 + 3] = 200 + (i % 56)
  }
  return { kind: 'rgba', width: size, height: size, pixels }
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
  it("rejects paintSamplingSpace 'stamp' with unsupported_feature for non-solid paint when renderer lacks per-pixel deposit", () => {
    // Default `setup()` does not advertise
    // `supportsPerPixelWetPaintSourceDeposit`, so Phase 2B's
    // capability gate kicks in. The error message names the
    // missing capability so the host knows this is a renderer
    // limitation rather than a permanent rejection.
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
    expect(begin.error.message).toMatch(/per-pixel|supportsPerPixelWetPaintSourceDeposit/i)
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

describe('watercolor brush × brush texture — Phase 2', () => {
  it('accepts watercolor + procedural grain texture when renderer advertises support', () => {
    const renderer = new MockRenderer({
      supportsTexturedWetSplatDeposit: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    engine.registerBrush(grainTexturedBrush())
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: 'wc-grain', toolMode: 'draw', layerId: lr.value.layerId,
      paint: { kind: 'solid', color: { r: 0.2, g: 0.3, b: 0.6, a: 1 } },
    }, beginEvent(10, 32, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    expect(engine.appendInput(begin.value.strokeId,
      moveEvent([{ x: 30, y: 32, t: 5 }, { x: 50, y: 32, t: 10 }])).ok).toBe(true)
    expect(engine.finalizeStroke(begin.value.strokeId, endEvent(50, 32, 15)).ok).toBe(true)
    const splats = renderer.getWetSplatLog().flatMap(b => b.splats)
    expect(splats.length).toBeGreaterThan(0)
    // Stamp path metadata is on every splat. The first stamp falls
    // back to (1, 0) tangent and zero distance; later stamps walk
    // along +x so cumulativeStrokeDistance is monotonically
    // non-decreasing and tangent.dx ≈ 1 once a segment has been
    // traversed.
    expect(splats[0]!.cumulativeStrokeDistance).toBeCloseTo(0, 5)
    expect(splats[0]!.tangent.dx).toBeCloseTo(1, 5)
    let prev = 0
    for (const s of splats) {
      expect(s.cumulativeStrokeDistance).toBeGreaterThanOrEqual(prev - 1e-6)
      prev = s.cumulativeStrokeDistance
    }
    expect(splats[splats.length - 1]!.cumulativeStrokeDistance).toBeGreaterThan(0)
  })

  it('rejects watercolor + brush texture when renderer lacks textured wet deposit', () => {
    const renderer = new MockRenderer({
      // supportsTexturedWetSplatDeposit defaults to undefined → false.
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    engine.registerBrush(grainTexturedBrush())
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: 'wc-grain', toolMode: 'draw', layerId: lr.value.layerId,
      paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
    }, beginEvent(10, 32, 0))
    expect(begin.ok).toBe(false)
    if (begin.ok) return
    expect(begin.error.code).toBe('unsupported_feature')
    expect(begin.error.message).toMatch(/textured wet|supportsTexturedWetSplatDeposit/i)
  })

  it('rejects watercolor + custom-tip when renderer lacks textured wet deposit', () => {
    const renderer = new MockRenderer({})
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    engine.registerBrushAsset({ ref: 'tip-asset', kind: 'shape', source: makeRgbaAsset() })
    engine.registerBrush(customTipBrush('wc-tip', 'tip-asset'))
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: 'wc-tip', toolMode: 'draw', layerId: lr.value.layerId,
      paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
    }, beginEvent(10, 32, 0))
    expect(begin.ok).toBe(false)
    if (begin.ok) return
    expect(begin.error.code).toBe('unsupported_feature')
    expect(begin.error.message).toMatch(/custom-tip|textured wet/i)
  })

  it('rejects watercolor + rolling texture mapping at lock time', () => {
    const renderer = new MockRenderer({
      supportsTexturedWetSplatDeposit: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    engine.registerBrush(rollingTextureBrush)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: 'wc-rolling', toolMode: 'draw', layerId: lr.value.layerId,
      paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
    }, beginEvent(10, 32, 0))
    expect(begin.ok).toBe(false)
    if (begin.ok) return
    expect(begin.error.code).toBe('unsupported_feature')
    expect(begin.error.message).toMatch(/rolling/i)
  })

  it('rejects watercolor + custom shape with missing asset', () => {
    const renderer = new MockRenderer({
      supportsTexturedWetSplatDeposit: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    engine.registerBrush(customTipBrush('wc-tip-missing', 'unregistered'))
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: 'wc-tip-missing', toolMode: 'draw', layerId: lr.value.layerId,
      paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
    }, beginEvent(10, 32, 0))
    expect(begin.ok).toBe(false)
    if (begin.ok) return
    expect(begin.error.code).toBe('missing_target')
  })

  it('accepts registered custom RGBA tip + watercolor + non-solid PaintSource', () => {
    const renderer = new MockRenderer({
      supportsTexturedWetSplatDeposit: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    engine.registerBrushAsset({ ref: 'tip-asset', kind: 'shape', source: makeRgbaAsset() })
    engine.registerBrush(customTipBrush('wc-tip', 'tip-asset'))
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: 'wc-tip', toolMode: 'draw', layerId: lr.value.layerId,
      paint: {
        kind: 'linear-gradient',
        from: { x: 0, y: 0 }, to: { x: SIZE, y: 0 },
        stops: [
          { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
          { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
        ],
      },
      paintSamplingSpace: 'document',
    }, beginEvent(8, 32, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    expect(engine.appendInput(begin.value.strokeId,
      moveEvent([{ x: 30, y: 32, t: 5 }, { x: 56, y: 32, t: 10 }])).ok).toBe(true)
    expect(engine.finalizeStroke(begin.value.strokeId, endEvent(56, 32, 15)).ok).toBe(true)
    const splats = renderer.getWetSplatLog().flatMap(b => b.splats)
    expect(splats.length).toBeGreaterThan(0)
    // Per-stamp K varies along the gradient — coverage shape didn't
    // collapse the non-solid PaintSource to a single representative
    // colour.
    const rs = splats.map(s => s.kmColor.r)
    const bs = splats.map(s => s.kmColor.b)
    const range = Math.max(
      Math.max(...rs) - Math.min(...rs),
      Math.max(...bs) - Math.min(...bs),
    )
    expect(range).toBeGreaterThan(0.05)
  })

  it('accepts registered custom RGBA texture asset for watercolor', () => {
    const renderer = new MockRenderer({
      supportsTexturedWetSplatDeposit: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    engine.registerBrushAsset({ ref: 'texture-asset', kind: 'texture', source: makeRgbaAsset(8) })
    engine.registerBrush(customTextureBrush('wc-tex-custom', 'texture-asset'))
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: 'wc-tex-custom', toolMode: 'draw', layerId: lr.value.layerId,
      paint: { kind: 'solid', color: { r: 0.2, g: 0.4, b: 0.7, a: 1 } },
    }, beginEvent(10, 32, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    expect(engine.appendInput(begin.value.strokeId,
      moveEvent([{ x: 30, y: 32, t: 5 }, { x: 50, y: 32, t: 10 }])).ok).toBe(true)
    expect(engine.finalizeStroke(begin.value.strokeId, endEvent(50, 32, 15)).ok).toBe(true)
    expect(renderer.getWetSplatLog().length).toBeGreaterThan(0)
  })

  it('constrained watercolor + brush texture still emits splats when both caps advertised', () => {
    const renderer = new MockRenderer({
      supportsConstrainedWetStrokes: true,
      supportsTexturedWetSplatDeposit: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    engine.registerBrush(grainTexturedBrush('wc-grain-constrained'))
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const mask = new Uint8Array(SIZE * SIZE)
    for (let y = 16; y <= 47; y++) {
      for (let x = 16; x <= 47; x++) mask[y * SIZE + x] = 1
    }
    const begin = engine.beginStroke({
      brushId: 'wc-grain-constrained', toolMode: 'draw', layerId: lr.value.layerId,
      paint: { kind: 'solid', color: { r: 0.2, g: 0.3, b: 0.6, a: 1 } },
      constraint: {
        kind: 'mask-inline',
        source: { kind: 'binary-mask', width: SIZE, height: SIZE, data: mask },
      },
    }, beginEvent(20, 20, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    expect(engine.appendInput(begin.value.strokeId,
      moveEvent([{ x: 30, y: 30, t: 5 }, { x: 40, y: 40, t: 10 }])).ok).toBe(true)
    expect(engine.finalizeStroke(begin.value.strokeId, endEvent(40, 40, 15)).ok).toBe(true)
    // Engine emitted splats — the renderer's wet-deposit shader is
    // responsible for both the brush-coverage modulation and the
    // mask multiplication.
    expect(renderer.getWetSplatLog().length).toBeGreaterThan(0)
  })

  it("Phase 2B stamp-sampling rejection message names per-pixel pigment deposit when capability is missing", () => {
    // Renderer advertises Phase 2 textured deposit but NOT Phase 2B
    // per-pixel pigment deposit. The engine should still reject
    // 'stamp' sampling for non-solid paint, naming the precise
    // capability the host needs to wire up.
    const renderer = new MockRenderer({
      supportsTexturedWetSplatDeposit: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    engine.registerBrush(WATERCOLOR_BRUSH)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: WATERCOLOR_BRUSH.id, toolMode: 'draw', layerId: lr.value.layerId,
      paint: {
        kind: 'rainbow-gradient',
        from: { x: 0, y: 0 }, to: { x: SIZE, y: 0 },
        alpha: 1,
      },
      paintSamplingSpace: 'stamp',
    }, beginEvent(2, 32, 0))
    expect(begin.ok).toBe(false)
    if (begin.ok) return
    expect(begin.error.code).toBe('unsupported_feature')
    expect(begin.error.message).toMatch(/per-pixel|supportsPerPixelWetPaintSourceDeposit/i)
  })
})

describe('watercolor brush × stamp-local PaintSource — Phase 2B', () => {
  it('accepts non-solid PaintSource + stamp sampling end-to-end when renderer advertises per-pixel deposit', () => {
    // End-to-end Phase 2B contract:
    //  - a renderer that advertises supportsPerPixelWetPaintSourceDeposit
    //    accepts watercolor + non-solid PaintSource + 'stamp' sampling,
    //  - every emitted WetSplatCommand carries a 32×32 RGBA8 pigment
    //    footprint (PIGMENT_FOOTPRINT_RESOLUTION),
    //  - the footprint pixel buffer has the expected byte length, and
    //  - left vs right columns of the centered stamp-local linear
    //    gradient differ as expected (blue → red along +x).
    // A renderer that does NOT advertise the capability still rejects
    // the same combination — the rejection covered by a separate
    // describe('watercolor brush × PaintSource — rejection') test.
    const renderer = new MockRenderer({
      supportsPerPixelWetPaintSourceDeposit: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    // Use a 20px stamp so the centered stamp-local gradient
    // (-10 .. +10 along x) spans the footprint.
    const brush: BrushDefinition = {
      ...WATERCOLOR_BRUSH,
      id: 'wc-phase2b-acceptance',
      stamp: { size: 20, opacity: 1 },
    }
    engine.registerBrush(brush)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: 'wc-phase2b-acceptance', toolMode: 'draw', layerId: lr.value.layerId,
      paint: {
        kind: 'linear-gradient',
        from: { x: -10, y: 0 }, to: { x: 10, y: 0 },
        stops: [
          { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
          { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
        ],
      },
      paintSamplingSpace: 'stamp',
    }, beginEvent(20, 32, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    expect(engine.appendInput(begin.value.strokeId,
      moveEvent([{ x: 30, y: 32, t: 5 }, { x: 40, y: 32, t: 10 }])).ok).toBe(true)
    expect(engine.finalizeStroke(begin.value.strokeId, endEvent(40, 32, 15)).ok).toBe(true)
    const splats = renderer.getWetSplatLog().flatMap(b => b.splats)
    expect(splats.length).toBeGreaterThan(0)
    // Every splat in a Phase 2B stroke carries a per-pixel pigment
    // footprint — the renderer reads it, the masked-source CPU
    // path is bypassed, and the wet pipeline still runs.
    for (const s of splats) {
      const fp = s.pigmentFootprint
      expect(fp).toBeDefined()
      if (!fp) continue
      // PIGMENT_FOOTPRINT_RESOLUTION is 32. Check explicitly so a
      // future bump to the constant is visible in the test diff
      // rather than being silently forgiven by importing the
      // constant.
      expect(fp.width).toBe(32)
      expect(fp.height).toBe(32)
      expect(fp.pixels.byteLength).toBe(32 * 32 * 4)
    }
    // Pigment varies left → right as the stamp-local gradient
    // expects: leftmost columns lean blue, rightmost columns lean
    // red. Sample mid-row at the leftmost / rightmost interior
    // pixels (column 1 and column 30) so the smoothstep at the
    // exact gradient endpoints doesn't dominate.
    const fp = splats[0]!.pigmentFootprint!
    const w = fp.width
    const midRow = Math.floor(fp.height / 2)
    const leftIdx = (midRow * w + 1) * 4
    const rightIdx = (midRow * w + (w - 2)) * 4
    const leftR = fp.pixels[leftIdx]!
    const leftB = fp.pixels[leftIdx + 2]!
    const rightR = fp.pixels[rightIdx]!
    const rightB = fp.pixels[rightIdx + 2]!
    expect(leftB).toBeGreaterThan(leftR + 50)
    expect(rightR).toBeGreaterThan(rightB + 50)
  })

  it('rejects watercolor + non-solid PaintSource + stamp sampling when renderer lacks per-pixel deposit', () => {
    // Phase 2B negative-path counterpart to the acceptance test
    // above. A renderer that advertises Phase 2 textured deposit
    // but NOT Phase 2B per-pixel deposit must still reject 'stamp'
    // sampling with non-solid paint, and the error message must
    // identify the missing capability so the host can wire it up.
    const renderer = new MockRenderer({
      supportsTexturedWetSplatDeposit: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    engine.registerBrush(WATERCOLOR_BRUSH)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: WATERCOLOR_BRUSH.id, toolMode: 'draw', layerId: lr.value.layerId,
      paint: {
        kind: 'linear-gradient',
        from: { x: -16, y: 0 }, to: { x: 16, y: 0 },
        stops: [
          { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
          { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
        ],
      },
      paintSamplingSpace: 'stamp',
    }, beginEvent(20, 32, 0))
    expect(begin.ok).toBe(false)
    if (begin.ok) return
    expect(begin.error.code).toBe('unsupported_feature')
    expect(begin.error.message).toMatch(/per-pixel|supportsPerPixelWetPaintSourceDeposit/i)
  })

  it("two-tone gradient + 'stamp' sampling produces distinct pigment across the footprint", () => {
    const renderer = new MockRenderer({
      supportsPerPixelWetPaintSourceDeposit: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    // Use a slightly larger stamp so the per-pixel sampling is visible
    // even after the engine downsamples to the 32×32 footprint.
    const brush: BrushDefinition = {
      ...WATERCOLOR_BRUSH,
      id: 'wc-twotone',
      stamp: { size: 20, opacity: 1 },
    }
    engine.registerBrush(brush)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: 'wc-twotone', toolMode: 'draw', layerId: lr.value.layerId,
      paint: {
        kind: 'linear-gradient',
        from: { x: -10, y: 0 }, to: { x: 10, y: 0 },
        stops: [
          { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
          { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
        ],
      },
      paintSamplingSpace: 'stamp',
    }, beginEvent(32, 32, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    expect(engine.finalizeStroke(begin.value.strokeId, endEvent(32, 32, 5)).ok).toBe(true)
    const splats = renderer.getWetSplatLog().flatMap(b => b.splats)
    expect(splats.length).toBeGreaterThan(0)
    // First splat: inspect the leftmost vs rightmost columns of its
    // footprint. Stamp-local two-tone gradient must show distinct
    // pigment zones — left side leans blue, right side leans red.
    const fp = splats[0]!.pigmentFootprint!
    expect(fp).toBeDefined()
    const w = fp.width
    const h = fp.height
    const midRow = Math.floor(h / 2)
    const leftIdx = (midRow * w + 1) * 4
    const rightIdx = (midRow * w + (w - 2)) * 4
    const leftB = fp.pixels[leftIdx + 2]!
    const leftR = fp.pixels[leftIdx]!
    const rightR = fp.pixels[rightIdx]!
    const rightB = fp.pixels[rightIdx + 2]!
    expect(leftB).toBeGreaterThan(leftR + 50)
    expect(rightR).toBeGreaterThan(rightB + 50)
  })

  it('rainbow gradient + stamp sampling reveals multiple pigment zones across the footprint', () => {
    const renderer = new MockRenderer({
      supportsPerPixelWetPaintSourceDeposit: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    const brush: BrushDefinition = {
      ...WATERCOLOR_BRUSH,
      id: 'wc-rainbow-stamp',
      stamp: { size: 24, opacity: 1 },
    }
    engine.registerBrush(brush)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: 'wc-rainbow-stamp', toolMode: 'draw', layerId: lr.value.layerId,
      paint: {
        kind: 'rainbow-gradient',
        from: { x: -12, y: 0 }, to: { x: 12, y: 0 },
        alpha: 1,
      },
      paintSamplingSpace: 'stamp',
    }, beginEvent(32, 32, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    expect(engine.finalizeStroke(begin.value.strokeId, endEvent(32, 32, 5)).ok).toBe(true)
    const splats = renderer.getWetSplatLog().flatMap(b => b.splats)
    expect(splats.length).toBeGreaterThan(0)
    const fp = splats[0]!.pigmentFootprint!
    expect(fp).toBeDefined()
    // A rainbow over a stamp footprint covers a wide hue range —
    // the (R, G, B) channels each have substantial dynamic range
    // when sampled across the row.
    const w = fp.width
    const midRow = Math.floor(fp.height / 2)
    const rs: number[] = []
    const gs: number[] = []
    const bs: number[] = []
    for (let x = 0; x < w; x++) {
      const i = (midRow * w + x) * 4
      rs.push(fp.pixels[i]!)
      gs.push(fp.pixels[i + 1]!)
      bs.push(fp.pixels[i + 2]!)
    }
    const range = (xs: number[]): number => Math.max(...xs) - Math.min(...xs)
    // Each channel should exhibit a wide swing; tighten the test
    // by requiring the maximum across-channel range is large.
    expect(Math.max(range(rs), range(gs), range(bs))).toBeGreaterThan(120)
  })

  it('combines per-pixel pigment with brush texture deposit when both capabilities advertised', () => {
    const renderer = new MockRenderer({
      supportsTexturedWetSplatDeposit: true,
      supportsPerPixelWetPaintSourceDeposit: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    const brush: BrushDefinition = {
      ...grainTexturedBrush('wc-grain-twotone'),
      stamp: { size: 20, opacity: 1 },
    }
    engine.registerBrush(brush)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: 'wc-grain-twotone', toolMode: 'draw', layerId: lr.value.layerId,
      paint: {
        kind: 'linear-gradient',
        from: { x: -10, y: 0 }, to: { x: 10, y: 0 },
        stops: [
          { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
          { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
        ],
      },
      paintSamplingSpace: 'stamp',
    }, beginEvent(32, 32, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    expect(engine.finalizeStroke(begin.value.strokeId, endEvent(32, 32, 5)).ok).toBe(true)
    // Brush texture (grain) controls deposit mass per pixel; the
    // pigment footprint controls per-pixel pigment K. Both reach
    // the renderer.
    const splats = renderer.getWetSplatLog().flatMap(b => b.splats)
    expect(splats.length).toBeGreaterThan(0)
    expect(splats[0]!.pigmentFootprint).toBeDefined()
  })

  it('omits pigmentFootprint for solid PaintSource even when capability advertised', () => {
    const renderer = new MockRenderer({
      supportsPerPixelWetPaintSourceDeposit: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    engine.registerBrush(WATERCOLOR_BRUSH)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: WATERCOLOR_BRUSH.id, toolMode: 'draw', layerId: lr.value.layerId,
      paint: { kind: 'solid', color: { r: 0.2, g: 0.4, b: 0.8, a: 1 } },
      paintSamplingSpace: 'stamp',
    }, beginEvent(20, 32, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    expect(engine.appendInput(begin.value.strokeId,
      moveEvent([{ x: 40, y: 32, t: 5 }])).ok).toBe(true)
    expect(engine.finalizeStroke(begin.value.strokeId, endEvent(40, 32, 10)).ok).toBe(true)
    const splats = renderer.getWetSplatLog().flatMap(b => b.splats)
    expect(splats.length).toBeGreaterThan(0)
    // Solid paint is spatially constant — no need to allocate a
    // footprint per stamp. The fast path through `kmColor` stays
    // intact.
    for (const s of splats) {
      expect(s.pigmentFootprint).toBeUndefined()
    }
  })

  it('omits pigmentFootprint for non-solid PaintSource with non-stamp sampling space', () => {
    // Phase 2B specifically targets `'stamp'` sampling because
    // per-stamp K is byte-stable for `'document'` and `'stroke'`
    // sampling. Even with the capability advertised the engine
    // should not pay the CPU rasterization cost when the stroke
    // wouldn't benefit from it.
    const renderer = new MockRenderer({
      supportsPerPixelWetPaintSourceDeposit: true,
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({ renderer, modules: [wetSim] })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    engine.registerBrush(WATERCOLOR_BRUSH)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke({
      brushId: WATERCOLOR_BRUSH.id, toolMode: 'draw', layerId: lr.value.layerId,
      paint: {
        kind: 'linear-gradient',
        from: { x: 0, y: 0 }, to: { x: SIZE, y: 0 },
        stops: [
          { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
          { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
        ],
      },
      paintSamplingSpace: 'document',
    }, beginEvent(2, 32, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    expect(engine.appendInput(begin.value.strokeId,
      moveEvent([{ x: 30, y: 32, t: 5 }])).ok).toBe(true)
    expect(engine.finalizeStroke(begin.value.strokeId, endEvent(30, 32, 10)).ok).toBe(true)
    const splats = renderer.getWetSplatLog().flatMap(b => b.splats)
    expect(splats.length).toBeGreaterThan(0)
    for (const s of splats) {
      expect(s.pigmentFootprint).toBeUndefined()
    }
    // Per-stamp K still varies because non-solid PaintSource is
    // sampled per stamp (Phase 1 behaviour).
    const rs = splats.map(s => s.kmColor.r)
    expect(Math.max(...rs) - Math.min(...rs)).toBeGreaterThan(0.05)
  })
})

describe('watercolor brush × Phase 2 — feature-flag interactions', () => {
  it('does not reject textured wet stroke when degraded mode would strip the texture', () => {
    // Phase 2 gate must mirror lock-time tier gating: when
    // `features.allowTextures` is false (degraded mode at any tier,
    // or low tier) the brush.texture is stripped at lock time, so
    // requiring `supportsTexturedWetSplatDeposit` from the renderer
    // would be a false-positive rejection — the wet pipeline never
    // sees the texture in that case.
    const renderer = new MockRenderer({
      // Phase 2 capability NOT advertised — would normally cause a
      // textured watercolor stroke to reject.
    })
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({
      renderer,
      modules: [wetSim],
      // Force tier 'high' so the wet pipeline still runs (low tier
      // bypasses wet-sim entirely and the gate doesn't fire).
      performance: { forcedTier: 'high', degradationFrameMs: 30 },
    })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    engine.registerBrush(grainTexturedBrush('wc-grain-degraded'))
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    // Drive the perf manager into degraded mode by recording one
    // slow frame above degradationFrameMs.
    const perf = engine.getPerformanceManager()
    perf.recordFrameTime(50)
    expect(perf.isDegraded()).toBe(true)
    expect(perf.getFeatures().allowTextures).toBe(false)
    // Begin stroke. The pre-lock gate should observe the same
    // `allowTextures: false` lock-config will see and skip the
    // capability check — the texture would be stripped anyway.
    const begin = engine.beginStroke({
      brushId: 'wc-grain-degraded', toolMode: 'draw', layerId: lr.value.layerId,
      paint: { kind: 'solid', color: { r: 0.2, g: 0.3, b: 0.6, a: 1 } },
    }, beginEvent(10, 32, 0))
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    engine.cancelStroke(begin.value.strokeId)
  })

  it('still rejects custom-tip watercolor in degraded mode (custom shape is not stripped)', () => {
    // Counterpart to the test above. `applyTierGating` strips
    // `brush.texture` when `allowTextures` is false but does NOT
    // strip `brush.shape.kind === 'custom'` — the custom-tip mask
    // survives degraded mode, so a renderer without
    // `supportsTexturedWetSplatDeposit` must still reject.
    const renderer = new MockRenderer({})
    const wetSim = createWetSimulationModule()
    const engine = createDrawingEngine({
      renderer,
      modules: [wetSim],
      performance: { forcedTier: 'high', degradationFrameMs: 30 },
    })
    const created = engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    engine.registerBrushAsset({ ref: 'tip-asset', kind: 'shape', source: makeRgbaAsset() })
    engine.registerBrush(customTipBrush('wc-tip-degraded', 'tip-asset'))
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    engine.getPerformanceManager().recordFrameTime(50)
    expect(engine.getPerformanceManager().isDegraded()).toBe(true)
    const begin = engine.beginStroke({
      brushId: 'wc-tip-degraded', toolMode: 'draw', layerId: lr.value.layerId,
      paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
    }, beginEvent(10, 32, 0))
    expect(begin.ok).toBe(false)
    if (begin.ok) return
    expect(begin.error.code).toBe('unsupported_feature')
    expect(begin.error.message).toMatch(/custom-tip|textured wet/i)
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
