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
  const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!lr.ok) throw new Error('setup')
  return { engine, renderer, layerId: lr.value.layerId }
}

describe('PaintSource stroke API validation', () => {
  it('existing solid color stroke (no paint) keeps working', () => {
    const { engine, renderer, layerId } = makeEngine()
    const r = engine.beginStroke(
      { brushId: 'b1', color: { r: 0.2, g: 0.4, b: 0.6, a: 1 }, toolMode: 'draw', layerId },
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

  it('paint: { kind: "solid" } works', () => {
    const { engine, renderer, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1',
      color: { r: 0, g: 0, b: 0, a: 0 },
      toolMode: 'draw',
      layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(r.ok).toBe(true)
    // PaintSource strokes do NOT call drawStamps and DO call the
    // preview API for the first stamp.
    const drawCalls = renderer.calls.filter(c => c.startsWith('drawStamps:'))
    expect(drawCalls.length).toBe(0)
    const previewCalls = renderer.calls.filter(c => c.startsWith('previewPaintSourceStrokeTiles:'))
    expect(previewCalls.length).toBeGreaterThan(0)
  })

  it('color + paint rejects invalid_argument', () => {
    const { engine, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1',
      color: { r: 1, g: 0, b: 0, a: 1 }, // <- non-default color while paint present
      toolMode: 'draw',
      layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('paint + erase rejects invalid_argument', () => {
    const { engine, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1',
      color: { r: 0, g: 0, b: 0, a: 0 },
      toolMode: 'erase',
      layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('paint + watercolor brush rejects unsupported_feature', () => {
    const { engine, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'wc',
      color: { r: 0, g: 0, b: 0, a: 0 },
      toolMode: 'draw',
      layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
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
      color: { r: 0, g: 0, b: 0, a: 0 },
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
      color: { r: 0, g: 0, b: 0, a: 0 },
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
      color: { r: 0, g: 0, b: 0, a: 0 },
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
      color: { r: 0, g: 0, b: 0, a: 1 },
      toolMode: 'draw',
      layerId,
      paintSamplingSpace: 'document',
    }, beginEvent(10, 10, 0))
    expect(r.ok).toBe(false)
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

  it('omitted color without paint keeps existing solid-color behavior', () => {
    const { engine, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1',
      toolMode: 'draw',
      layerId,
    } as unknown as Parameters<typeof engine.beginStroke>[0],
      beginEvent(10, 10, 0))
    expect(r.ok).toBe(true)
  })

  it('malformed color object returns invalid_argument (does not throw)', () => {
    const { engine, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1',
      // Non-finite channel — must be rejected cleanly.
      color: { r: NaN, g: 0, b: 0, a: 1 } as unknown as { r: number; g: number; b: number; a: number },
      toolMode: 'draw',
      layerId,
    } as unknown as Parameters<typeof engine.beginStroke>[0],
      beginEvent(10, 10, 0))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('color of wrong type returns invalid_argument (does not throw)', () => {
    const { engine, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1',
      color: 'red' as unknown as { r: number; g: number; b: number; a: number },
      toolMode: 'draw',
      layerId,
    } as unknown as Parameters<typeof engine.beginStroke>[0],
      beginEvent(10, 10, 0))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('paint + non-transparent color still rejects invalid_argument', () => {
    const { engine, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1',
      color: { r: 1, g: 0, b: 0, a: 1 },
      toolMode: 'draw',
      layerId,
      paint: { kind: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } },
    }, beginEvent(10, 10, 0))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('all three sampling spaces accepted', () => {
    for (const space of ['document', 'stroke', 'stamp'] as const) {
      const { engine, layerId } = makeEngine()
      const r = engine.beginStroke({
        brushId: 'b1',
        color: { r: 0, g: 0, b: 0, a: 0 },
        toolMode: 'draw',
        layerId,
        paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
        paintSamplingSpace: space,
      }, beginEvent(10, 10, 0))
      expect(r.ok).toBe(true)
    }
  })
})
