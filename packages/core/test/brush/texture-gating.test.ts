import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { beginEvent, endEvent } from '../helpers/input-fixtures.js'

const texturedBrush: BrushDefinition = {
  id: 'tex', name: 'tex',
  stamp: { size: 20, opacity: 1 },
  path: { spacing: { base: 0.2, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'soft-circle', hardness: 0.5 },
  texture: { kind: 'custom', mapping: 'per-stamp', scale: 2, assetRef: 'grain-1' },
}

const plainBrush: BrushDefinition = {
  id: 'plain', name: 'plain',
  stamp: { size: 20, opacity: 1 },
  path: { spacing: { base: 0.2, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'soft-circle', hardness: 0.5 },
}

const eraserBrush: BrushDefinition = {
  id: 'eraser-tex', name: 'eraser-tex',
  stamp: { size: 20, opacity: 1 },
  path: { spacing: { base: 0.2, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'soft-circle', hardness: 0.5 },
  texture: { kind: 'custom', mapping: 'per-stamp', scale: 2, assetRef: 'grain-1' },
}

describe('brush texture registration and tier gating', () => {
  it('registers and releases brush textures through the engine', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    const pixels = new Uint8Array(4 * 4 * 4).fill(200)
    expect(engine.registerBrushTexture('grain-1', { kind: 'rgba', width: 4, height: 4, pixels }).ok).toBe(true)
    expect(renderer.calls).toContain('registerBrushTexture:grain-1')
    expect(engine.releaseBrushTexture('grain-1').ok).toBe(true)
    expect(renderer.calls).toContain('releaseBrushTexture:grain-1')
  })

  it('rejects empty asset refs', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    const r = engine.registerBrushTexture('', {
      kind: 'rgba', width: 1, height: 1, pixels: new Uint8Array(4),
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('preserves brush.texture for solid PaintSource strokes at low tier (canonical model: texture is coverage)', () => {
    // Canonical PaintSource model: PaintSource describes WHAT
    // appears, brush.texture / shape describes COVERAGE. A solid
    // PaintSource on a textured brush means "solid color through
    // textured coverage" — which is NOT the same picture as a flat
    // analytic brush. Tier gating must therefore preserve the
    // texture and route the stroke through the masked-source CPU
    // coverage path; silently stripping the texture would downgrade
    // visible output without the host being able to see or veto it.
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({
      renderer,
      performance: { forcedTier: 'low' },
    })
    engine.createDocument({
      id: documentId('d-tex-low-solid'), name: 'D', size: { width: 200, height: 200 },
      background: 'transparent',
    })
    engine.registerBrush(texturedBrush)
    engine.registerBrushAsset({
      ref: 'grain-1', kind: 'texture',
      source: { kind: 'rgba', width: 4, height: 4, pixels: new Uint8Array(4 * 4 * 4).fill(255) },
    })
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke(
      {
        brushId: 'tex',
        toolMode: 'draw',
        layerId: lr.value.layerId,
        paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      },
      beginEvent(50, 50, 0),
    )
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    const log = renderer.getActiveConfigLog()
    const cfg = log[log.length - 1]?.config
    expect(cfg).toBeDefined()
    if (!cfg) return
    // Texture survived tier gating because the brush carries
    // coverage-affecting alpha.
    expect(cfg.brush.texture?.kind).toBe('custom')
    expect(cfg.brush.texture?.mapping).toBe('per-stamp')
    // Masked-source CPU coverage was actually resolved (this is
    // the engine-observable proof of "routed through masked-source
    // path", and it would be undefined if the optimized stamp path
    // had taken over).
    expect(cfg.resolvedBrushCoverage).toBeDefined()
    engine.cancelStroke(begin.value.strokeId)
  })

  it('preserves brush.texture for non-solid PaintSource strokes at low tier', () => {
    // Same rule as the solid case: any brush with a coverage-
    // affecting texture forces the masked-source path, so the
    // texture must survive tier gating.
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({
      renderer,
      performance: { forcedTier: 'low' },
    })
    engine.createDocument({
      id: documentId('d-tex-low-grad'), name: 'D', size: { width: 200, height: 200 },
      background: 'transparent',
    })
    engine.registerBrush(texturedBrush)
    engine.registerBrushAsset({
      ref: 'grain-1', kind: 'texture',
      source: { kind: 'rgba', width: 4, height: 4, pixels: new Uint8Array(4 * 4 * 4).fill(255) },
    })
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke(
      {
        brushId: 'tex',
        toolMode: 'draw',
        layerId: lr.value.layerId,
        paint: {
          kind: 'linear-gradient',
          from: { x: 0, y: 0 }, to: { x: 200, y: 0 },
          stops: [
            { offset: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
            { offset: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
          ],
        },
      },
      beginEvent(50, 50, 0),
    )
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    const log = renderer.getActiveConfigLog()
    const cfg = log[log.length - 1]?.config
    expect(cfg).toBeDefined()
    if (!cfg) return
    expect(cfg.brush.texture?.kind).toBe('custom')
    expect(cfg.resolvedBrushCoverage).toBeDefined()
    engine.cancelStroke(begin.value.strokeId)
  })

  it('solid PaintSource on a plain analytic brush takes the optimized stamp path', () => {
    // Negative case for the rule above. Plain shape, no texture,
    // no custom tip: the optimized GPU stamp shader is byte-
    // equivalent to the masked-source path, so the engine takes
    // it. resolvedBrushCoverage is undefined for that path.
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({
      renderer,
      performance: { forcedTier: 'low' },
    })
    engine.createDocument({
      id: documentId('d-plain-low'), name: 'D', size: { width: 200, height: 200 },
      background: 'transparent',
    })
    engine.registerBrush(plainBrush)
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke(
      {
        brushId: 'plain',
        toolMode: 'draw',
        layerId: lr.value.layerId,
        paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      },
      beginEvent(50, 50, 0),
    )
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    const log = renderer.getActiveConfigLog()
    const cfg = log[log.length - 1]?.config
    expect(cfg).toBeDefined()
    if (!cfg) return
    expect(cfg.brush.texture).toBeUndefined()
    expect(cfg.resolvedBrushCoverage).toBeUndefined()
    engine.cancelStroke(begin.value.strokeId)
  })

  it('strips brush.texture from erase strokes at low tier (no paint, no masked-source coverage)', () => {
    // Erase strokes carry no `paint` and never reach the masked-
    // source CPU path. The renderer-side stamp shader's GPU
    // brush-texture upload is the only consumer, and at low tier
    // we drop it to save the upload cost.
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({
      renderer,
      performance: { forcedTier: 'low' },
    })
    engine.createDocument({
      id: documentId('d-erase-low'), name: 'D', size: { width: 200, height: 200 },
      background: 'transparent',
    })
    engine.registerBrush(eraserBrush)
    engine.registerBrushAsset({
      ref: 'grain-1', kind: 'texture',
      source: { kind: 'rgba', width: 4, height: 4, pixels: new Uint8Array(4 * 4 * 4).fill(255) },
    })
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')
    const begin = engine.beginStroke(
      {
        brushId: 'eraser-tex',
        toolMode: 'erase',
        layerId: lr.value.layerId,
      },
      beginEvent(50, 50, 0),
    )
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    const log = renderer.getActiveConfigLog()
    const cfg = log[log.length - 1]?.config
    expect(cfg).toBeDefined()
    if (!cfg) return
    expect(cfg.brush.texture).toBeUndefined()
    expect(cfg.resolvedBrushCoverage).toBeUndefined()
    engine.cancelStroke(begin.value.strokeId)
  })

  it('passes textured brushes through to the locked config on high tier', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({
      renderer,
      performance: { forcedTier: 'high' },
    })
    engine.createDocument({ id: documentId('d'), name: 'D', size: { width: 200, height: 200 }, background: 'transparent' })
    engine.registerBrush(texturedBrush)
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')
    engine.registerBrushTexture('grain-1', {
      kind: 'rgba', width: 2, height: 2, pixels: new Uint8Array(2 * 2 * 4).fill(255),
    })
    const begin = engine.beginStroke(
      { brushId: 'tex', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: lr.value.layerId },
      beginEvent(10, 10, 0),
    )
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    engine.finalizeStroke(begin.value.strokeId, endEvent(10, 10, 5))
    // beginActiveStroke was called — texture resolution happens inside the
    // renderer; the contract we can observe from core is that the stroke ran.
    const hasBegin = renderer.calls.some(c => c.startsWith('beginActiveStroke:'))
    expect(hasBegin).toBe(true)
  })
})
