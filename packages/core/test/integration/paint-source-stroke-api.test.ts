import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { beginEvent } from '../helpers/input-fixtures.js'

const baseBrush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 6, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

const watercolorBrush: BrushDefinition = {
  ...baseBrush,
  id: 'wc', name: 'wc',
  material: { family: 'watercolor' },
}

const customShapeBrush: BrushDefinition = {
  ...baseBrush,
  id: 'cs', name: 'cs',
  shape: { kind: 'custom', assetRef: 'noop' },
}

const texturedBrush: BrushDefinition = {
  ...baseBrush,
  id: 'tx', name: 'tx',
  texture: { kind: 'grain', mapping: 'per-stroke' },
}

const acrylicTexturedBrush: BrushDefinition = {
  ...baseBrush,
  id: 'acrylic-tx', name: 'acrylic-tx',
  material: { family: 'acrylic' },
  texture: { kind: 'grain', mapping: 'per-stamp' },
}

const makeEngine = () => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer })
  engine.createDocument({
    id: documentId('d'), name: 'D', size: { width: 200, height: 200 }, background: 'transparent',
  })
  engine.registerBrush(baseBrush)
  engine.registerBrush(watercolorBrush)
  engine.registerBrush(customShapeBrush)
  engine.registerBrush(texturedBrush)
  engine.registerBrush(acrylicTexturedBrush)
  const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!lr.ok) throw new Error('setup')
  return { engine, renderer, layerId: lr.value.layerId }
}

describe('PaintSource stroke API validation', () => {
  it('existing solid color stroke (no paint) keeps working', () => {
    const { engine, renderer, layerId } = makeEngine()
    const r = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0.2, g: 0.4, b: 0.6, a: 1 } }, toolMode: 'draw', layerId },
      beginEvent(10, 10, 0),
    )
    expect(r.ok).toBe(true)
    if (r.ok) {
      // Still routed through drawStamps, not the new preview API.
      const drawCalls = renderer.calls.filter(c => c.startsWith('drawStamps:'))
      expect(drawCalls.length).toBeGreaterThan(0)
      const previewCalls = renderer.calls.filter(c => c.startsWith('previewPaintSourceStrokeTiles:'))
      expect(previewCalls.length).toBe(0)
    }
  })

  it('non-solid paint routes through the masked-source preview API', () => {
    const { engine, renderer, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1',
      toolMode: 'draw',
      layerId,
      paint: {
        kind: 'linear-gradient',
        from: { x: 0, y: 0 }, to: { x: 100, y: 0 },
        stops: [
          { offset: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
          { offset: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
        ],
      },
    }, beginEvent(10, 10, 0))
    expect(r.ok).toBe(true)
    // Non-solid PaintSource strokes go through the masked-source CPU
    // path: no drawStamps, only preview tiles.
    const drawCalls = renderer.calls.filter(c => c.startsWith('drawStamps:'))
    expect(drawCalls.length).toBe(0)
    const previewCalls = renderer.calls.filter(c => c.startsWith('previewPaintSourceStrokeTiles:'))
    expect(previewCalls.length).toBeGreaterThan(0)
  })

  it('draw without paint rejects invalid_argument', () => {
    const { engine, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1',
      toolMode: 'draw',
      layerId,
    } as unknown as Parameters<typeof engine.beginStroke>[0], beginEvent(10, 10, 0))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('paint + erase rejects invalid_argument', () => {
    const { engine, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1',
      toolMode: 'erase',
      layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('solid paint + textured non-watercolor material brush is accepted (acrylic)', () => {
    // Regression: textured brushes with non-watercolor `material.family`
    // (acrylic, oil, smudge) used to ride the renderer-side stamp path
    // and just work. Under the canonical PaintSource model they route
    // through the masked-source CPU coverage path because of the
    // texture, but the engine must NOT reject them — only watercolor
    // has a non-stamp pipeline (K-M wet-sim) the masked-source path
    // can't replicate. Non-watercolor families are author-time labels
    // with no engine-side behavior, so masked-source compositing
    // renders them correctly.
    const { engine, renderer, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'acrylic-tx',
      toolMode: 'draw',
      layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    // Locked config carries resolvedBrushCoverage, proving masked-
    // source routing.
    const log = renderer.getActiveConfigLog()
    const cfg = log[log.length - 1]?.config
    expect(cfg?.resolvedBrushCoverage).toBeDefined()
    // Texture survived (it is part of the stroke's coverage shape).
    expect(cfg?.brush.texture?.kind).toBe('grain')
    engine.cancelStroke(r.value.strokeId)
  })

  it('non-solid paint + watercolor brush rejects unsupported_feature', () => {
    // Solid paint on a watercolor brush is allowed — it rides the
    // optimized stamp path and feeds the wet-sim pipeline. Non-solid
    // paint forces the masked-source CPU coverage path which can't
    // run the K-M wet pipeline, so the engine rejects up front.
    const { engine, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'wc',
      toolMode: 'draw',
      layerId,
      paint: {
        kind: 'linear-gradient',
        from: { x: 0, y: 0 }, to: { x: 100, y: 0 },
        stops: [
          { offset: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
          { offset: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
        ],
      },
    }, beginEvent(10, 10, 0))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('unsupported_feature')
  })

  it('paint + custom shape brush with missing asset rejects missing_target', () => {
    // 'cs' has shape.kind === 'custom' with assetRef = 'noop' which is
    // not registered. Custom shape is now SUPPORTED in principle, but
    // an unresolved assetRef must surface as missing_target so the
    // host can register the asset and retry.
    const { engine, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'cs',
      toolMode: 'draw',
      layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('missing_target')
  })

  it('paint + procedural grain texture brush is now supported', () => {
    // 'tx' uses texture.kind === 'grain', mapping 'per-stroke' — both
    // supported by the CPU coverage rasterizer. The stroke must accept
    // and the renderer must see a preview-tile push.
    const { engine, renderer, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'tx',
      toolMode: 'draw',
      layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(r.ok).toBe(true)
    const previewCalls = renderer.calls.filter(
      c => c.startsWith('previewPaintSourceStrokeTiles:'),
    )
    expect(previewCalls.length).toBeGreaterThan(0)
  })

  it('invalid paintSamplingSpace rejects invalid_argument', () => {
    const { engine, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1',
      toolMode: 'draw',
      layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      // @ts-expect-error — purposely invalid
      paintSamplingSpace: 'world',
    }, beginEvent(10, 10, 0))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('paintSamplingSpace requires paint', () => {
    const { engine, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1',
      toolMode: 'draw',
      layerId,
      paintSamplingSpace: 'document',
    } as unknown as Parameters<typeof engine.beginStroke>[0], beginEvent(10, 10, 0))
    expect(r.ok).toBe(false)
    // Only assert the code; the message may differ between legacy/new contract.
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('omitted color with paint does not throw and is accepted as transparent default', () => {
    const { engine, layerId } = makeEngine()
    // No `color` field at all — engine must NOT throw on `inv.color.r`.
    const r = engine.beginStroke({
      brushId: 'b1',
      toolMode: 'draw',
      layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    } as unknown as Parameters<typeof engine.beginStroke>[0],
      beginEvent(10, 10, 0))
    expect(r.ok).toBe(true)
  })

  it('omitted color without paint rejects invalid_argument under new contract', () => {
    const { engine, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1',
      toolMode: 'draw',
      layerId,
    } as unknown as Parameters<typeof engine.beginStroke>[0],
      beginEvent(10, 10, 0))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('malformed paint solid color returns invalid_argument (does not throw)', () => {
    const { engine, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1',
      // Non-finite channel — must be rejected cleanly.
      paint: { kind: 'solid', color: { r: NaN, g: 0, b: 0, a: 1 } as unknown as { r: number; g: number; b: number; a: number } },
      toolMode: 'draw',
      layerId,
    } as unknown as Parameters<typeof engine.beginStroke>[0],
      beginEvent(10, 10, 0))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('paint solid color of wrong type returns invalid_argument (does not throw)', () => {
    const { engine, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1',
      paint: { kind: 'solid', color: 'red' as unknown as { r: number; g: number; b: number; a: number } },
      toolMode: 'draw',
      layerId,
    } as unknown as Parameters<typeof engine.beginStroke>[0],
      beginEvent(10, 10, 0))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('all three sampling spaces accepted', () => {
    for (const space of ['document', 'stroke', 'stamp'] as const) {
      const { engine, layerId } = makeEngine()
      const r = engine.beginStroke({
        brushId: 'b1',
        toolMode: 'draw',
        layerId,
        paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
        paintSamplingSpace: space,
      }, beginEvent(10, 10, 0))
      expect(r.ok).toBe(true)
    }
  })
})
