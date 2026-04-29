import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { beginEvent, endEvent, moveEvent } from '../helpers/input-fixtures.js'

// Brush carries a coverage-affecting procedural grain texture, so
// every stroke (solid or otherwise) takes the masked-source CPU
// coverage path the preview-tile assertions in this file rely on.
// Plain analytic brushes ride the optimized stamp shader and don't
// emit preview tiles for solid paint.
const brush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 10, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle', hardness: 0.5 },
  texture: { kind: 'grain', mapping: 'per-stamp', scale: 1 },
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

describe('PaintSource stroke preview / final parity', () => {
  it('appendInput pushes preview tiles', () => {
    const { engine, renderer, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1', toolMode: 'draw', layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    }, beginEvent(50, 50, 0))
    if (!r.ok) throw new Error('begin')
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 60, y: 50, t: 5 }]))
    const previews = renderer.getPreviewTiles(r.value.strokeId)
    expect(previews.length).toBeGreaterThan(0)
    // Solid red paint, so non-transparent pixels are red-dominant.
    let sawRed = false
    for (const tile of previews) {
      for (let i = 0; i < tile.pixels.length; i += 4) {
        const a = tile.pixels[i + 3] ?? 0
        if (a === 0) continue
        const rByte = tile.pixels[i] ?? 0
        const gByte = tile.pixels[i + 1] ?? 0
        const bByte = tile.pixels[i + 2] ?? 0
        // Red-dominant — no yellow/green/blue fringe.
        expect(rByte).toBeGreaterThan(gByte)
        expect(rByte).toBeGreaterThan(bByte)
        sawRed = true
      }
    }
    expect(sawRed).toBe(true)
  })

  it('cancel discards preview and writes no pixels to layer', () => {
    const { engine, renderer, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1', toolMode: 'draw', layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    }, beginEvent(50, 50, 0))
    if (!r.ok) throw new Error('begin')
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 60, y: 50, t: 5 }]))
    expect(renderer.getPreviewTiles(r.value.strokeId).length).toBeGreaterThan(0)
    engine.cancelStroke(r.value.strokeId)
    // Preview gone after cancel.
    expect(renderer.getPreviewTiles(r.value.strokeId).length).toBe(0)
    // Layer tile bytes are still empty (mockRenderer initialized at zero).
    const tile = renderer.readLayerTile(layerId, 0, 0, 128)
    let nonZero = 0
    for (let i = 0; i < tile.length; i++) if ((tile[i] ?? 0) !== 0) nonZero++
    expect(nonZero).toBe(0)
  })

  it('finalize commits the same red pixels the preview showed', () => {
    const { engine, renderer, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1', toolMode: 'draw', layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    }, beginEvent(50, 50, 0))
    if (!r.ok) throw new Error('begin')
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 60, y: 50, t: 5 }]))
    // Capture preview snapshot BEFORE finalize.
    const previewBefore = renderer.getPreviewTile(r.value.strokeId, 0, 0)
    expect(previewBefore).not.toBeNull()
    engine.finalizeStroke(r.value.strokeId, endEvent(60, 50, 6))
    // Preview cleared by discardActiveStroke at finalize.
    expect(renderer.getPreviewTiles(r.value.strokeId).length).toBe(0)
    // Layer tile (0,0) now contains the same red-dominant pixels.
    const after = renderer.readLayerTile(layerId, 0, 0, 128)
    let sawRed = false
    let sawFringe = false
    for (let i = 0; i < after.length; i += 4) {
      const a = after[i + 3] ?? 0
      if (a === 0) continue
      const rByte = after[i] ?? 0
      const gByte = after[i + 1] ?? 0
      const bByte = after[i + 2] ?? 0
      sawRed = true
      // No yellow/green/blue fringe — solid red commits pure red.
      if (gByte > rByte / 2 || bByte > rByte / 2) sawFringe = true
    }
    expect(sawRed).toBe(true)
    expect(sawFringe).toBe(false)
  })

  it('does not call drawStamps for PaintSource strokes', () => {
    const { engine, renderer, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1', toolMode: 'draw', layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    }, beginEvent(50, 50, 0))
    if (!r.ok) throw new Error('begin')
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 60, y: 50, t: 5 }]))
    engine.finalizeStroke(r.value.strokeId, endEvent(60, 50, 6))
    const drawCalls = renderer.calls.filter(c => c.startsWith('drawStamps:'))
    expect(drawCalls.length).toBe(0)
  })

  it('PaintSource stroke produces exactly one history entry on finalize', () => {
    const { engine, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1', toolMode: 'draw', layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    }, beginEvent(50, 50, 0))
    if (!r.ok) throw new Error('begin')
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 60, y: 50, t: 5 }]))
    engine.finalizeStroke(r.value.strokeId, endEvent(60, 50, 6))
    expect(engine.undo().ok).toBe(true)  // pop the stroke
    // Layer tile (0,0) is back to baseline after undo.
    expect(engine.undo().ok).toBe(true)  // pop add_layer
    expect(engine.undo().ok).toBe(false) // empty
  })

  it('undo/redo round-trips PaintSource stroke pixels', () => {
    const { engine, renderer, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1', toolMode: 'draw', layerId,
      paint: { kind: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
    }, beginEvent(50, 50, 0))
    if (!r.ok) throw new Error('begin')
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 60, y: 50, t: 5 }]))
    engine.finalizeStroke(r.value.strokeId, endEvent(60, 50, 6))
    const afterFinalize = renderer.readLayerTile(layerId, 0, 0, 128).slice()
    expect(engine.undo().ok).toBe(true)
    const afterUndo = renderer.readLayerTile(layerId, 0, 0, 128).slice()
    // After undo the tile is back to all-zero.
    let nonZero = 0
    for (let i = 0; i < afterUndo.length; i++) if ((afterUndo[i] ?? 0) !== 0) nonZero++
    expect(nonZero).toBe(0)
    expect(engine.redo().ok).toBe(true)
    const afterRedo = renderer.readLayerTile(layerId, 0, 0, 128).slice()
    // Redo restores the same bytes.
    expect(afterRedo).toEqual(afterFinalize)
  })

  it('preview tiles are premultiplied — RGB never exceeds alpha (preview/final brightness parity)', () => {
    // Regression: an earlier impl wrote straight-alpha RGB into the
    // active stroke surface, which the WebGL composite shader (premul
    // blender) then rendered brighter than the same pixel after
    // finalize. Locking it down: every previewed pixel must satisfy
    // R ≤ A, G ≤ A, B ≤ A — that's the byte signature of premul
    // RGBA8, and it's what the engine convention requires for layer
    // textures + the active stroke surface.
    const { engine, renderer, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1', toolMode: 'draw', layerId,
      // Half-opaque red — straight-alpha would be (255, 0, 0, 128)
      // for fully-covered pixels; premul is (128, 0, 0, 128).
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 0.5 } },
    }, beginEvent(50, 50, 0))
    if (!r.ok) throw new Error('begin')
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 60, y: 50, t: 5 }]))
    const preview = renderer.getPreviewTile(r.value.strokeId, 0, 0)
    expect(preview).not.toBeNull()
    let checked = 0
    let violations = 0
    for (let i = 0; i < preview!.pixels.length; i += 4) {
      const a = preview!.pixels[i + 3] ?? 0
      if (a === 0) continue
      checked++
      const rByte = preview!.pixels[i] ?? 0
      const gByte = preview!.pixels[i + 1] ?? 0
      const bByte = preview!.pixels[i + 2] ?? 0
      // Allow a 1-byte rounding slack — toByte applies Math.round
      // on rgb*a separately from a, so 128 * (128/255) = 64.5 →
      // round → 65, while 128 * 0.5 = 64. Either is acceptable
      // premul; reject anything more than 1 byte over alpha.
      if (rByte > a + 1 || gByte > a + 1 || bByte > a + 1) violations++
    }
    expect(checked).toBeGreaterThan(50)
    expect(violations).toBe(0)
  })

  it('finalize commits pixels in the correct y position (no per-tile flip)', () => {
    // Regression: an earlier impl emitted colored tiles in doc-y-down
    // bytes while writeLayerTile expects y-up. The result was a per-tile
    // vertical mirror — strokes drawn mid-document showed up flipped
    // and wrapped to the top/bottom of the tile.
    const { engine, renderer, layerId } = makeEngine()
    const r = engine.beginStroke({
      brushId: 'b1', toolMode: 'draw', layerId,
      paint: { kind: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } },
    }, beginEvent(50, 100, 0))
    if (!r.ok) throw new Error('begin')
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 60, y: 100, t: 5 }]))
    engine.finalizeStroke(r.value.strokeId, endEvent(60, 100, 6))
    // Pull the touched tile (0,0) — covers doc y=0..127 and x=0..127.
    // The stroke landed at doc y≈100, so the brush footprint sits in
    // the bottom half of this tile in doc-space; in y-up tile bytes
    // that's the **top** half of the buffer (rows 0..63 cover doc
    // y=64..127). Conversely the top half of the tile in doc space
    // (doc y=0..63) maps to the bottom half of the buffer (rows
    // 64..127).
    //
    // We verify: bytes from the buffer half corresponding to doc
    // y=0..63 are all-zero (no stroke up there); bytes from the half
    // corresponding to doc y=64..127 contain green-dominant pixels.
    const tile = renderer.readLayerTile(layerId, 0, 0, 128)
    let bottomDocAlpha = 0  // doc y=0..63 → buffer rows 64..127
    let topDocAlpha = 0      // doc y=64..127 → buffer rows 0..63
    for (let r2 = 0; r2 < 128; r2++) {
      const docY = 127 - r2
      let rowAlpha = 0
      for (let c = 0; c < 128; c++) {
        const idx = (r2 * 128 + c) * 4
        rowAlpha += tile[idx + 3] ?? 0
      }
      if (docY < 64) bottomDocAlpha += rowAlpha
      else topDocAlpha += rowAlpha
    }
    expect(topDocAlpha).toBeGreaterThan(0)
    expect(bottomDocAlpha).toBe(0)
  })

  it('document-space sampling produces consistent gradient across two strokes', () => {
    const { engine, renderer, layerId } = makeEngine()
    const linear = {
      kind: 'linear-gradient' as const,
      from: { x: 0, y: 0 },
      to: { x: 200, y: 0 },
      stops: [
        { offset: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
        { offset: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
    }
    const stroke1 = engine.beginStroke({
      brushId: 'b1', toolMode: 'draw', layerId,
      paint: linear, paintSamplingSpace: 'document',
    }, beginEvent(20, 100, 0))
    if (!stroke1.ok) throw new Error('begin')
    engine.appendInput(stroke1.value.strokeId, moveEvent([{ x: 25, y: 100, t: 5 }]))
    const tile1 = renderer.getPreviewTile(stroke1.value.strokeId, 0, 0)
    engine.finalizeStroke(stroke1.value.strokeId, endEvent(25, 100, 6))

    const stroke2 = engine.beginStroke({
      brushId: 'b1', toolMode: 'draw', layerId,
      paint: linear, paintSamplingSpace: 'document',
    }, beginEvent(180, 100, 10))
    if (!stroke2.ok) throw new Error('begin2')
    engine.appendInput(stroke2.value.strokeId, moveEvent([{ x: 185, y: 100, t: 15 }]))
    const tile2 = renderer.getPreviewTile(stroke2.value.strokeId, 1, 0)

    // Stroke 1 (left side of doc) should be red-dominant; stroke 2 (right) blue-dominant.
    const sampleRedShare = (tile: NonNullable<typeof tile1>): number => {
      let r = 0, b = 0
      for (let i = 0; i < tile.pixels.length; i += 4) {
        const a = tile.pixels[i + 3] ?? 0
        if (a === 0) continue
        r += tile.pixels[i] ?? 0
        b += tile.pixels[i + 2] ?? 0
      }
      return r / Math.max(1, r + b)
    }
    expect(tile1).not.toBeNull()
    expect(tile2).not.toBeNull()
    expect(sampleRedShare(tile1!)).toBeGreaterThan(0.7)
    expect(sampleRedShare(tile2!)).toBeLessThan(0.3)
  })
})
