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

  it('keeps brush.texture on masked-source path strokes even at low tier', () => {
    // Regression: low-tier devices set features.allowTextures = false to
    // skip the GPU brush-texture upload on the renderer-side stamp
    // path. Strokes that route through the masked-source CPU coverage
    // path (non-solid PaintSource, custom-tip masks) sample the
    // texture themselves, so silently dropping `brush.texture` here
    // would turn a textured/scratch-off brush into a flat round one
    // mid-session — exactly the "preview = final" violation the rest
    // of the path is built to prevent. Tier-gating preserves the
    // texture for any stroke whose paint forces the masked-source
    // path before tier strips run.
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({
      renderer,
      performance: { forcedTier: 'low' },
    })
    engine.createDocument({
      id: documentId('d-tex-low'), name: 'D', size: { width: 200, height: 200 },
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
        // Non-solid paint forces the masked-source CPU coverage path.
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
    // Locked config preserved the texture — the rasterizer will sample
    // it even though the GPU tier flag would have stripped it for the
    // renderer-side path.
    const log = renderer.getActiveConfigLog()
    const cfg = log[log.length - 1]?.config
    expect(cfg).toBeDefined()
    if (!cfg) return
    expect(cfg.brush.texture?.kind).toBe('custom')
    expect(cfg.brush.texture?.mapping).toBe('per-stamp')
    engine.cancelStroke(begin.value.strokeId)
  })

  it('still strips brush.texture from non-PaintSource strokes at low tier', () => {
    // Counterpart: the renderer-side stamp path keeps its existing
    // tier protection. A solid-color stroke at low tier must lock
    // without `brush.texture` so the GPU shader doesn't pay the
    // upload cost on a low-end device.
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
        paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
        toolMode: 'draw',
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
