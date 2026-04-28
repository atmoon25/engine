import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { beginEvent, endEvent, moveEvent } from '../helpers/input-fixtures.js'

const brush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 10, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle', hardness: 0.5 },
}

const makeEngine = () => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer })
  engine.createDocument({
    id: documentId('d'), name: 'D', size: { width: 200, height: 200 }, background: 'transparent',
  })
  engine.registerBrush(brush)
  const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!lr.ok) throw new Error('setup')
  return { engine, renderer, layerId: lr.value.layerId }
}

const TINY_RGBA = (() => {
  // 4×4 image with a single bright green pixel at (1,1); everything else
  // is solid yellow. Used to verify image-pattern sampling and the
  // defensive-copy contract.
  const buf = new Uint8Array(4 * 4 * 4)
  for (let i = 0; i < 16; i++) {
    buf[i * 4]     = 255
    buf[i * 4 + 1] = 255
    buf[i * 4 + 2] = 0
    buf[i * 4 + 3] = 255
  }
  // Pixel (1, 1) → bright green
  const idx = (1 * 4 + 1) * 4
  buf[idx]     = 0
  buf[idx + 1] = 255
  buf[idx + 2] = 0
  return buf
})()

describe('PaintSource stroke image-pattern lifecycle', () => {
  it('image-pattern stroke samples the registered image', () => {
    const { engine, renderer, layerId } = makeEngine()
    const reg = engine.registerPaintImage({
      source: { kind: 'rgba8', width: 4, height: 4, data: TINY_RGBA },
    })
    if (!reg.ok) throw new Error('register failed')
    const r = engine.beginStroke({
      brushId: 'b1', color: { r: 0, g: 0, b: 0, a: 0 }, toolMode: 'draw', layerId,
      paint: { kind: 'image-pattern', imageId: reg.value.imageId, repeat: 'repeat' },
      paintSamplingSpace: 'document',
    }, beginEvent(20, 20, 0))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 30, y: 20, t: 5 }]))
    engine.finalizeStroke(r.value.strokeId, endEvent(30, 20, 6))
    const tile = renderer.readLayerTile(layerId, 0, 0, 128)
    let sawSampled = false
    for (let i = 0; i < tile.length; i += 4) {
      const a = tile[i + 3] ?? 0
      if (a === 0) continue
      // Either yellow (R≈255, G≈255, B≈0) or pure green (R≈0, G≈255, B≈0).
      const rByte = tile[i] ?? 0
      const gByte = tile[i + 1] ?? 0
      const bByte = tile[i + 2] ?? 0
      expect(bByte).toBeLessThan(64)  // never blue-dominant — the image had no blue.
      sawSampled = sawSampled || gByte > 100
    }
    expect(sawSampled).toBe(true)
  })

  it('release during active stroke is deterministic — mid-stroke release does not break the in-flight stroke', () => {
    const { engine, renderer, layerId } = makeEngine()
    const reg = engine.registerPaintImage({
      source: { kind: 'rgba8', width: 4, height: 4, data: TINY_RGBA },
    })
    if (!reg.ok) throw new Error('register failed')
    const r = engine.beginStroke({
      brushId: 'b1', color: { r: 0, g: 0, b: 0, a: 0 }, toolMode: 'draw', layerId,
      paint: { kind: 'image-pattern', imageId: reg.value.imageId, repeat: 'repeat' },
    }, beginEvent(20, 20, 0))
    if (!r.ok) throw new Error('begin')
    // Release while the stroke is live — it holds a reference to the
    // resolved asset, so subsequent appends still draw without errors.
    engine.releasePaintImage(reg.value.imageId)
    expect(() =>
      engine.appendInput(r.value.strokeId, moveEvent([{ x: 30, y: 20, t: 5 }]))
    ).not.toThrow()
    engine.finalizeStroke(r.value.strokeId, endEvent(30, 20, 6))
    void renderer  // baseline assertion above is enough
  })

  it('beginStroke after release returns missing_target', () => {
    const { engine, layerId } = makeEngine()
    const reg = engine.registerPaintImage({
      source: { kind: 'rgba8', width: 4, height: 4, data: TINY_RGBA },
    })
    if (!reg.ok) throw new Error('register failed')
    engine.releasePaintImage(reg.value.imageId)
    const r = engine.beginStroke({
      brushId: 'b1', color: { r: 0, g: 0, b: 0, a: 0 }, toolMode: 'draw', layerId,
      paint: { kind: 'image-pattern', imageId: reg.value.imageId },
    }, beginEvent(20, 20, 0))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('missing_target')
  })

  it('register defensive-copies its input — caller mutation does not affect later strokes', () => {
    const { engine, layerId } = makeEngine()
    const original = new Uint8Array(TINY_RGBA)
    const reg = engine.registerPaintImage({
      source: { kind: 'rgba8', width: 4, height: 4, data: original },
    })
    if (!reg.ok) throw new Error('register failed')
    // Mutate the caller's copy after register — engine must be unaffected.
    for (let i = 0; i < original.length; i++) original[i] = 255
    // Engine-side getPaintImage also returns a defensive copy, and the
    // returned data must reflect the registered (non-mutated) bytes.
    const fetched = engine.getPaintImage(reg.value.imageId)
    expect(fetched).not.toBeNull()
    if (fetched) {
      // Pixel (1,1) is still bright green, not white.
      const idx = (1 * 4 + 1) * 4
      expect(fetched.data[idx + 0]).toBe(0)
      expect(fetched.data[idx + 1]).toBe(255)
      expect(fetched.data[idx + 2]).toBe(0)
    }
    // Mutating the host's `fetched.data` MUST NOT affect the registry.
    if (fetched) {
      for (let i = 0; i < fetched.data.length; i++) fetched.data[i] = 0
    }
    const refetch = engine.getPaintImage(reg.value.imageId)
    expect(refetch).not.toBeNull()
    if (refetch) {
      const idx = (1 * 4 + 1) * 4
      expect(refetch.data[idx + 1]).toBe(255)
    }
    void layerId
  })
})
