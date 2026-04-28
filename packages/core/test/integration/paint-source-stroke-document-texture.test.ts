import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import type { BrushTextureSource } from '../../src/types/renderer.js'
import { beginEvent, endEvent, moveEvent } from '../helpers/input-fixtures.js'

const buildCheckerTexture = (): BrushTextureSource => {
  const size = 4
  const pixels = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255
      pixels[i + 3] = (x + y) % 2 === 0 ? 255 : 0
    }
  }
  return { kind: 'rgba', width: size, height: size, pixels }
}

const baseBrush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 24, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle', hardness: 0.6 },
}

const docTextureBrush: BrushDefinition = {
  ...baseBrush, id: 'doc-tex', name: 'doc-tex',
  texture: { kind: 'custom', mapping: 'document', assetRef: 'qa-checker', scale: 1 },
}

const rollingBrush: BrushDefinition = {
  ...baseBrush, id: 'roll-tex', name: 'roll-tex',
  texture: { kind: 'grain', mapping: 'rolling' },
}

const setup = () => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer })
  engine.createDocument({
    id: documentId('d-doc-tex'), name: 'D',
    size: { width: 256, height: 256 }, background: 'transparent',
  })
  for (const b of [baseBrush, docTextureBrush, rollingBrush]) {
    engine.registerBrush(b)
  }
  engine.registerBrushAsset({ ref: 'qa-checker', kind: 'texture', source: buildCheckerTexture() })
  const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!lr.ok) throw new Error('setup')
  return { engine, renderer, layerId: lr.value.layerId }
}

const TS = 128
// y-up: doc y → buffer row r = TS - 1 - y
const tilePixelAt = (tile: Uint8Array, x: number, y: number): {
  r: number; g: number; b: number; a: number;
} => {
  const idx = ((TS - 1 - y) * TS + x) * 4
  return {
    r: tile[idx] ?? 0,
    g: tile[idx + 1] ?? 0,
    b: tile[idx + 2] ?? 0,
    a: tile[idx + 3] ?? 0,
  }
}

describe('PaintSource strokes with document brush texture mapping', () => {
  it('document mapping is accepted and writes preview tiles', () => {
    const { engine, renderer, layerId } = setup()
    const r = engine.beginStroke({
      brushId: 'doc-tex',
      color: { r: 0, g: 0, b: 0, a: 0 },
      toolMode: 'draw',
      layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    }, beginEvent(64, 64, 0))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 80, y: 64, t: 5 }]))
    expect(renderer.getPreviewTiles(r.value.strokeId).length).toBeGreaterThan(0)
    engine.cancelStroke(r.value.strokeId)
  })

  it('rolling texture mapping rejects unsupported_feature with helpful message', () => {
    const { engine, layerId } = setup()
    const r = engine.beginStroke({
      brushId: 'roll-tex',
      color: { r: 0, g: 0, b: 0, a: 0 },
      toolMode: 'draw',
      layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    }, beginEvent(64, 64, 0))
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error.code).toBe('unsupported_feature')
      expect(r.error.message).toMatch(/document/)
      expect(r.error.message).toMatch(/per-stroke/)
      expect(r.error.message).toMatch(/per-stamp/)
    }
  })

  it('two separate document-mapped strokes align on the same texture cell', () => {
    // Same-doc pixel must see the same texture alpha across separate
    // strokes — that's the "scratch-off" alignment guarantee.
    const { engine, renderer, layerId } = setup()
    const drawAt = (x0: number, x1: number) => {
      const begin = engine.beginStroke({
        brushId: 'doc-tex',
        color: { r: 0, g: 0, b: 0, a: 0 },
        toolMode: 'draw',
        layerId,
        paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      }, beginEvent(x0, 64, 0))
      if (!begin.ok) throw new Error(begin.error.message)
      engine.appendInput(begin.value.strokeId, moveEvent([{ x: x1, y: 64, t: 5 }]))
      engine.finalizeStroke(begin.value.strokeId, endEvent(x1, 64, 6))
    }
    // First stroke: 30 → 90 along y=64
    drawAt(30, 90)
    const tileAfterFirst = renderer.readLayerTile(layerId, 0, 0, TS)
    // Capture alpha for a band where the first stroke painted.
    const firstSamples: { x: number; y: number; a: number }[] = []
    for (let y = 60; y <= 68; y++) {
      for (let x = 70; x <= 80; x++) {
        const p = tilePixelAt(tileAfterFirst, x, y)
        if (p.a > 0) firstSamples.push({ x, y, a: p.a })
      }
    }
    expect(firstSamples.length).toBeGreaterThan(0)

    // Second stroke: 70 → 80 — overlaps the first stroke's region.
    drawAt(70, 80)
    const tileAfterSecond = renderer.readLayerTile(layerId, 0, 0, TS)

    // Where both strokes covered the same doc pixel, the document-
    // mapped texture cell must produce the same coverage alpha. The
    // committed bytes are blended source-over: the second stroke
    // re-paints the same RGB over already-painted pixels but the
    // alpha mask is shared, so a "covered" pixel stays covered with
    // the same density.
    let aligned = 0
    for (const s of firstSamples) {
      const after = tilePixelAt(tileAfterSecond, s.x, s.y)
      // First stroke wrote red; second stroke also writes red. Bytes
      // should be ≥ the first sample (blending only deepens), and
      // pixels left fully transparent by the texture must STAY
      // transparent if and only if the second stroke also wrote zero
      // there — which is guaranteed by document-mapped alignment.
      if (s.a > 0) {
        expect(after.a).toBeGreaterThan(0)
        aligned++
      }
    }
    expect(aligned).toBeGreaterThan(0)

    // Inverse direction: pixels the texture left transparent in the
    // first stroke MUST stay transparent in the second when the
    // second stroke covers them too — that's the "holes line up"
    // property document mapping guarantees.
    let texHoles = 0
    let preservedHoles = 0
    for (let y = 60; y <= 68; y++) {
      for (let x = 70; x <= 80; x++) {
        const before = tilePixelAt(tileAfterFirst, x, y)
        const after = tilePixelAt(tileAfterSecond, x, y)
        if (before.a === 0 && (x >= 70 && x <= 80)) {
          // The second stroke's footprint also covers this pixel
          // (its 24 px stamp around y=64 reaches y=60..68 around
          // x=70..80). If the document texture punched a hole, the
          // hole remains.
          texHoles++
          if (after.a === 0) preservedHoles++
        }
      }
    }
    if (texHoles > 0) {
      expect(preservedHoles).toBe(texHoles)
    }
  })

  it('document-mapped stroke is preview/final parity-stable', () => {
    const { engine, renderer, layerId } = setup()
    const r = engine.beginStroke({
      brushId: 'doc-tex',
      color: { r: 0, g: 0, b: 0, a: 0 },
      toolMode: 'draw',
      layerId,
      paint: { kind: 'solid', color: { r: 0.2, g: 0.6, b: 0.9, a: 1 } },
    }, beginEvent(64, 64, 0))
    if (!r.ok) throw new Error(r.error.message)
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 80, y: 64, t: 5 }]))
    const previewBefore = renderer.getPreviewTile(r.value.strokeId, 0, 0)
    expect(previewBefore).not.toBeNull()
    engine.finalizeStroke(r.value.strokeId, endEvent(80, 64, 6))
    const after = renderer.readLayerTile(layerId, 0, 0, TS)
    if (!previewBefore) return
    let mismatches = 0
    for (let i = 0; i < previewBefore.pixels.length; i += 4) {
      const pa = previewBefore.pixels[i + 3] ?? 0
      if (pa === 0) continue
      for (let k = 0; k < 4; k++) {
        if (previewBefore.pixels[i + k] !== after[i + k]) mismatches++
      }
    }
    expect(mismatches).toBe(0)
  })

  it('document-mapped stroke is undo/redo stable', () => {
    const { engine, renderer, layerId } = setup()
    const r = engine.beginStroke({
      brushId: 'doc-tex',
      color: { r: 0, g: 0, b: 0, a: 0 },
      toolMode: 'draw',
      layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    }, beginEvent(60, 60, 0))
    if (!r.ok) throw new Error(r.error.message)
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 100, y: 60, t: 5 }]))
    engine.finalizeStroke(r.value.strokeId, endEvent(100, 60, 6))
    const finalized = renderer.readLayerTile(layerId, 0, 0, TS)
    let nonZero = 0
    for (let i = 0; i < finalized.length; i++) if ((finalized[i] ?? 0) !== 0) nonZero++
    expect(nonZero).toBeGreaterThan(0)

    expect(engine.undo().ok).toBe(true)
    const baseline = renderer.readLayerTile(layerId, 0, 0, TS)
    let baselineNonZero = 0
    for (let i = 0; i < baseline.length; i++) if ((baseline[i] ?? 0) !== 0) baselineNonZero++
    expect(baselineNonZero).toBe(0)

    expect(engine.redo().ok).toBe(true)
    const redone = renderer.readLayerTile(layerId, 0, 0, TS)
    expect(redone.length).toBe(finalized.length)
    for (let i = 0; i < redone.length; i++) expect(redone[i]).toBe(finalized[i])
  })
})
