import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import { TILE_SIZE } from '../../src/history/payloads/paint-raster-tile-delta.js'
import type { LayerId } from '../../src/types/ids.js'

const RED = { r: 1, g: 0, b: 0, a: 1 } as const
const BLUE = { r: 0, g: 0, b: 1, a: 1 } as const
const GREEN = { r: 0, g: 1, b: 0, a: 1 } as const

/**
 * Mirrors the helper in fill-operation.test.ts: writes a tile to the
 * MockRenderer's y-up FBO convention so doc-y row `y` lives at FBO row
 * `TILE_SIZE - 1 - y`.
 */
const writeFboTile = (
  renderer: MockRenderer,
  layer: LayerId,
  paint: (docX: number, docY: number) => [number, number, number, number] | null,
): void => {
  const buf = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      const c = paint(x, y)
      if (!c) continue
      const fboRow = TILE_SIZE - 1 - y
      const i = (fboRow * TILE_SIZE + x) * 4
      buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; buf[i + 3] = c[3]
    }
  }
  renderer.writeLayerTile(layer, 0, 0, TILE_SIZE, buf)
}

const seedWhite = (
  renderer: MockRenderer, layer: LayerId, w: number, h: number,
): void => {
  writeFboTile(renderer, layer, (x, y) =>
    x < w && y < h ? [255, 255, 255, 255] : null)
}

const tilePixelAt = (
  renderer: MockRenderer, layer: LayerId, x: number, y: number,
): [number, number, number, number] => {
  const tile = renderer.readLayerTile(layer, 0, 0, TILE_SIZE)
  const fboRow = TILE_SIZE - 1 - y
  const i = (fboRow * TILE_SIZE + x) * 4
  return [tile[i]!, tile[i + 1]!, tile[i + 2]!, tile[i + 3]!]
}

const makeEngine = (size: { width: number; height: number }) => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer })
  const created = engine.createDocument({
    id: documentId('d'), name: 'D', size, background: 'transparent',
  })
  if (!created.ok) throw new Error('createDocument failed')
  const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!lr.ok) throw new Error('addLayer failed')
  return { engine, renderer, layerId: lr.value.layerId }
}

describe('fillAtPoint — gradient PaintSources', () => {
  it('linear gradient writes different colors at left vs right pixels', () => {
    const W = 8, H = 4
    const { engine, renderer, layerId: id } = makeEngine({ width: W, height: H })
    seedWhite(renderer, id, W, H)
    const r = engine.fillAtPoint({
      point: { x: 0, y: 0 },
      paint: {
        kind: 'linear-gradient',
        from: { x: 0, y: 0 },
        to: { x: W, y: 0 },
        stops: [
          { offset: 0, color: RED },
          { offset: 1, color: BLUE },
        ],
      },
      tolerance: 24,
      connectivity: 'four-way',
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.changedPixelCount).toBe(W * H)
    const left = tilePixelAt(renderer, id, 0, 0)
    const right = tilePixelAt(renderer, id, W - 1, 0)
    // Left pixel should be heavily red.
    expect(left[0]).toBeGreaterThan(left[2])
    // Right pixel should be heavily blue.
    expect(right[2]).toBeGreaterThan(right[0])
    // They must differ.
    expect(left).not.toEqual(right)
  })

  it('linear gradient is undoable and redoable', () => {
    const W = 4, H = 2
    const { engine, renderer, layerId: id } = makeEngine({ width: W, height: H })
    seedWhite(renderer, id, W, H)
    const r = engine.fillAtPoint({
      point: { x: 0, y: 0 },
      paint: {
        kind: 'linear-gradient',
        from: { x: 0, y: 0 },
        to: { x: W, y: 0 },
        stops: [
          { offset: 0, color: RED },
          { offset: 1, color: BLUE },
        ],
      },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const afterFill = tilePixelAt(renderer, id, 0, 0)
    expect(afterFill[0]).toBeGreaterThan(200)

    const undo = engine.undo()
    expect(undo.ok).toBe(true)
    expect(tilePixelAt(renderer, id, 0, 0)).toEqual([255, 255, 255, 255])

    const redo = engine.redo()
    expect(redo.ok).toBe(true)
    // After redo the gradient pixel matches the post-fill snapshot
    // exactly — gradients must be deterministic for history.
    expect(tilePixelAt(renderer, id, 0, 0)).toEqual(afterFill)
  })

  it('rejects invalid gradient (zero-length linear)', () => {
    const { engine, renderer, layerId: id } = makeEngine({ width: 4, height: 4 })
    seedWhite(renderer, id, 4, 4)
    const r = engine.fillAtPoint({
      point: { x: 0, y: 0 },
      paint: {
        kind: 'linear-gradient',
        from: { x: 5, y: 5 },
        to: { x: 5, y: 5 },
        stops: [
          { offset: 0, color: RED },
          { offset: 1, color: BLUE },
        ],
      },
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('invalid_argument')
  })

  it('solid fill regression — single solid color still fills uniformly', () => {
    const W = 4, H = 4
    const { engine, renderer, layerId: id } = makeEngine({ width: W, height: H })
    seedWhite(renderer, id, W, H)
    const r = engine.fillAtPoint({
      point: { x: 1, y: 1 },
      paint: { kind: 'solid', color: RED },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        expect(tilePixelAt(renderer, id, x, y)).toEqual([255, 0, 0, 255])
      }
    }
  })

  it('respects mask constraint with linear gradient', () => {
    const W = 4, H = 4
    const { engine, renderer, layerId: id } = makeEngine({ width: W, height: H })
    seedWhite(renderer, id, W, H)
    // Only the left half is fillable.
    const mask = new Uint8Array(W * H)
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        mask[y * W + x] = x < 2 ? 1 : 0
      }
    }
    const r = engine.fillAtPoint({
      point: { x: 0, y: 0 },
      paint: {
        kind: 'linear-gradient',
        from: { x: 0, y: 0 },
        to: { x: W, y: 0 },
        stops: [
          { offset: 0, color: RED },
          { offset: 1, color: BLUE },
        ],
      },
      constraint: {
        kind: 'mask-inline',
        source: { kind: 'binary-mask', width: W, height: H, data: mask },
        mode: 'inside',
      },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    // Right half must remain white.
    expect(tilePixelAt(renderer, id, 3, 0)).toEqual([255, 255, 255, 255])
    // Left half must have been written (red-leaning).
    const left = tilePixelAt(renderer, id, 0, 0)
    expect(left[0]).toBeGreaterThan(200)
  })
})

describe('fillRegion — gradient PaintSources', () => {
  it('radial gradient writes different center vs edge colors', () => {
    const W = 8, H = 8
    const { engine, renderer, layerId: id } = makeEngine({ width: W, height: H })
    seedWhite(renderer, id, W, H)
    // Single full-canvas region.
    const map = new Uint8Array(W * H).fill(1)
    const reg = engine.registerRegionMap({
      source: { kind: 'uint8-region-map', width: W, height: H, data: map },
    })
    expect(reg.ok).toBe(true)
    if (!reg.ok) return
    const r = engine.fillRegion({
      regionMapId: reg.value.regionMapId,
      regionId: 1,
      paint: {
        kind: 'radial-gradient',
        center: { x: W / 2, y: H / 2 },
        radius: W / 2,
        stops: [
          { offset: 0, color: RED },
          { offset: 1, color: BLUE },
        ],
      },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.changedPixelCount).toBe(W * H)
    // Center pixel should be red-leaning.
    const center = tilePixelAt(renderer, id, W / 2, H / 2)
    expect(center[0]).toBeGreaterThan(center[2])
    // Corner pixel should be far from center → blue-leaning.
    const corner = tilePixelAt(renderer, id, 0, 0)
    expect(corner[2]).toBeGreaterThan(corner[0])
  })

  it('rainbow gradient produces different hues across a region', () => {
    const W = 12, H = 4
    const { engine, renderer, layerId: id } = makeEngine({ width: W, height: H })
    seedWhite(renderer, id, W, H)
    const map = new Uint8Array(W * H).fill(1)
    const reg = engine.registerRegionMap({
      source: { kind: 'uint8-region-map', width: W, height: H, data: map },
    })
    if (!reg.ok) return
    const r = engine.fillRegion({
      regionMapId: reg.value.regionMapId,
      regionId: 1,
      paint: {
        kind: 'rainbow-gradient',
        from: { x: 0, y: 0 },
        to: { x: W, y: 0 },
      },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    // Pixels along the gradient axis should have differing RGB values.
    const a = tilePixelAt(renderer, id, 0, 0)
    const b = tilePixelAt(renderer, id, W / 2, 0)
    const c = tilePixelAt(renderer, id, W - 1, 0)
    expect(a).not.toEqual(b)
    expect(b).not.toEqual(c)
  })

  it('region gradient fill is undoable and redoable', () => {
    const W = 4, H = 4
    const { engine, renderer, layerId: id } = makeEngine({ width: W, height: H })
    seedWhite(renderer, id, W, H)
    const map = new Uint8Array(W * H).fill(1)
    const reg = engine.registerRegionMap({
      source: { kind: 'uint8-region-map', width: W, height: H, data: map },
    })
    if (!reg.ok) return
    const r = engine.fillRegion({
      regionMapId: reg.value.regionMapId,
      regionId: 1,
      paint: {
        kind: 'linear-gradient',
        from: { x: 0, y: 0 },
        to: { x: W, y: 0 },
        stops: [
          { offset: 0, color: RED },
          { offset: 1, color: GREEN },
        ],
      },
    })
    expect(r.ok).toBe(true)
    const after = tilePixelAt(renderer, id, 0, 0)

    const undo = engine.undo()
    expect(undo.ok).toBe(true)
    expect(tilePixelAt(renderer, id, 0, 0)).toEqual([255, 255, 255, 255])

    const redo = engine.redo()
    expect(redo.ok).toBe(true)
    expect(tilePixelAt(renderer, id, 0, 0)).toEqual(after)
  })
})
