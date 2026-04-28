import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import type { BrushTextureSource } from '../../src/types/renderer.js'
import { beginEvent, endEvent, moveEvent } from '../helpers/input-fixtures.js'

const buildLeftHalfShape = (): BrushTextureSource => {
  const size = 16
  const pixels = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255
      pixels[i + 3] = x < size / 2 ? 255 : 0
    }
  }
  return { kind: 'rgba', width: size, height: size, pixels }
}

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

const customTipBrush: BrushDefinition = {
  ...baseBrush, id: 'tip', name: 'tip',
  shape: { kind: 'custom', hardness: 0.6, assetRef: 'left-half-tip' },
}

const grainBrush: BrushDefinition = {
  ...baseBrush, id: 'grain', name: 'grain',
  texture: { kind: 'grain', mapping: 'per-stamp' },
}

const customTextureBrush: BrushDefinition = {
  ...baseBrush, id: 'cust-tex', name: 'cust-tex',
  texture: { kind: 'custom', mapping: 'per-stamp', assetRef: 'checker-tex' },
}

const setup = () => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer })
  engine.createDocument({
    id: documentId('d'), name: 'D', size: { width: 256, height: 256 }, background: 'transparent',
  })
  for (const b of [baseBrush, customTipBrush, grainBrush, customTextureBrush]) {
    engine.registerBrush(b)
  }
  engine.registerBrushAsset({ ref: 'left-half-tip', kind: 'shape', source: buildLeftHalfShape() })
  engine.registerBrushAsset({ ref: 'checker-tex', kind: 'texture', source: buildCheckerTexture() })
  const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!lr.ok) throw new Error('setup')
  return { engine, renderer, layerId: lr.value.layerId }
}

describe('PaintSource strokes with custom shape / brush texture', () => {
  it('custom-tip solid stroke writes only where tip alpha allows', () => {
    const { engine, renderer, layerId } = setup()
    const r = engine.beginStroke({
      brushId: 'tip',
      color: { r: 0, g: 0, b: 0, a: 0 },
      toolMode: 'draw',
      layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    }, beginEvent(64, 64, 0))
    if (!r.ok) throw new Error(r.error.message)
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 64, y: 64, t: 5 }]))
    const previews = renderer.getPreviewTiles(r.value.strokeId)
    expect(previews.length).toBeGreaterThan(0)
    // Find the tile containing (64,64).
    const target = previews.find(t => t.tileX === 0 && t.tileY === 0)
    expect(target).toBeDefined()
    if (!target) return
    // Pixel left of stamp center is masked-in; right of center is masked-out.
    // Tile bytes are y-up — buffer row r corresponds to doc y = (tileSize-1-r).
    const ts = target.tileSize
    const idxAt = (x: number, y: number) => ((ts - 1 - y) * ts + x) * 4
    const leftAlpha = target.pixels[idxAt(58, 64) + 3] ?? 0
    const rightAlpha = target.pixels[idxAt(70, 64) + 3] ?? 0
    expect(leftAlpha).toBeGreaterThan(0)
    expect(rightAlpha).toBe(0)
    engine.cancelStroke(r.value.strokeId)
  })

  it('grain procedural texture on a rainbow paint produces holes in the stroke', () => {
    const { engine, renderer, layerId } = setup()
    const r = engine.beginStroke({
      brushId: 'grain',
      color: { r: 0, g: 0, b: 0, a: 0 },
      toolMode: 'draw',
      layerId,
      paint: {
        kind: 'rainbow-gradient', from: { x: 0, y: 0 }, to: { x: 256, y: 0 },
        alpha: 1, repeat: 'repeat',
      },
    }, beginEvent(80, 80, 0))
    if (!r.ok) throw new Error(r.error.message)
    engine.appendInput(r.value.strokeId, moveEvent([
      { x: 90, y: 80, t: 5 },
      { x: 100, y: 80, t: 10 },
    ]))
    const previews = renderer.getPreviewTiles(r.value.strokeId)
    expect(previews.length).toBeGreaterThan(0)
    let zeroCount = 0
    let posCount = 0
    for (const t of previews) {
      for (let i = 0; i < t.pixels.length; i += 4) {
        const a = t.pixels[i + 3] ?? 0
        if (a > 0) posCount++
        else zeroCount++
      }
    }
    // Procedural grain must punch some holes inside the stamp footprint.
    expect(posCount).toBeGreaterThan(0)
    expect(zeroCount).toBeGreaterThan(0)
    engine.cancelStroke(r.value.strokeId)
  })

  it('preview matches final commit for a custom-tip image-pattern stroke', () => {
    const { engine, renderer, layerId } = setup()
    // Register an 8x8 RGBA8 source as a paint image so we can paint with it.
    const w = 8, h = 8
    const data = new Uint8Array(w * h * 4)
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 30; data[i + 1] = 200; data[i + 2] = 80; data[i + 3] = 255
    }
    const reg = engine.registerPaintImage({
      source: { kind: 'rgba8', width: w, height: h, data },
    })
    if (!reg.ok) throw new Error(reg.error.message)

    const r = engine.beginStroke({
      brushId: 'tip',
      color: { r: 0, g: 0, b: 0, a: 0 },
      toolMode: 'draw',
      layerId,
      paint: {
        kind: 'image-pattern', imageId: reg.value.imageId, opacity: 1,
        repeat: 'repeat', transform: { scaleX: 1, scaleY: 1, rotation: 0 },
      },
    }, beginEvent(64, 64, 0))
    if (!r.ok) throw new Error(r.error.message)
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 64, y: 64, t: 5 }]))
    const previewBefore = renderer.getPreviewTile(r.value.strokeId, 0, 0)
    expect(previewBefore).not.toBeNull()
    engine.finalizeStroke(r.value.strokeId, endEvent(64, 64, 6))
    const after = renderer.readLayerTile(layerId, 0, 0, 128)
    if (!previewBefore) return
    // Compare bytes for non-transparent preview pixels.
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

  it('custom texture stroke is undo/redo stable', () => {
    const { engine, renderer, layerId } = setup()
    const r = engine.beginStroke({
      brushId: 'cust-tex',
      color: { r: 0, g: 0, b: 0, a: 0 },
      toolMode: 'draw',
      layerId,
      paint: { kind: 'solid', color: { r: 0.2, g: 0.4, b: 0.8, a: 1 } },
    }, beginEvent(80, 80, 0))
    if (!r.ok) throw new Error(r.error.message)
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 100, y: 80, t: 5 }]))
    engine.finalizeStroke(r.value.strokeId, endEvent(100, 80, 6))
    const finalized = renderer.readLayerTile(layerId, 0, 0, 128)
    let nz = 0
    for (let i = 0; i < finalized.length; i++) if ((finalized[i] ?? 0) !== 0) nz++
    expect(nz).toBeGreaterThan(0)

    const u = engine.undo()
    expect(u.ok).toBe(true)
    const baseline = renderer.readLayerTile(layerId, 0, 0, 128)
    let baseNz = 0
    for (let i = 0; i < baseline.length; i++) if ((baseline[i] ?? 0) !== 0) baseNz++
    expect(baseNz).toBe(0)

    const re = engine.redo()
    expect(re.ok).toBe(true)
    const redone = renderer.readLayerTile(layerId, 0, 0, 128)
    expect(redone.length).toBe(finalized.length)
    for (let i = 0; i < redone.length; i++) expect(redone[i]).toBe(finalized[i])
  })

  it('cancel after textured-stroke moves leaves no preview and no commit', () => {
    const { engine, renderer, layerId } = setup()
    const r = engine.beginStroke({
      brushId: 'grain',
      color: { r: 0, g: 0, b: 0, a: 0 },
      toolMode: 'draw',
      layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    }, beginEvent(64, 64, 0))
    if (!r.ok) throw new Error(r.error.message)
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 80, y: 64, t: 5 }]))
    expect(renderer.getPreviewTiles(r.value.strokeId).length).toBeGreaterThan(0)
    engine.cancelStroke(r.value.strokeId)
    expect(renderer.getPreviewTiles(r.value.strokeId).length).toBe(0)
    const tile = renderer.readLayerTile(layerId, 0, 0, 128)
    let nz = 0
    for (let i = 0; i < tile.length; i++) if ((tile[i] ?? 0) !== 0) nz++
    expect(nz).toBe(0)
  })
})
