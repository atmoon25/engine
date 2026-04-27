import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import { TILE_SIZE } from '../../src/history/payloads/paint-raster-tile-delta.js'
import type { LayerId } from '../../src/types/ids.js'

const RED = { r: 1, g: 0, b: 0, a: 1 } as const
const BLUE = { r: 0, g: 0, b: 1, a: 1 } as const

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

describe('fillAtPoint — procedural pattern PaintSources', () => {
  it('dots writes both foreground and background variation across pixels', () => {
    const W = 16, H = 16
    const { engine, renderer, layerId: id } = makeEngine({ width: W, height: H })
    seedWhite(renderer, id, W, H)
    const r = engine.fillAtPoint({
      point: { x: 0, y: 0 },
      paint: {
        kind: 'procedural-pattern',
        pattern: 'dots',
        foreground: RED,
        background: BLUE,
        size: 3,
        spacing: 8,
      },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.changedPixelCount).toBe(W * H)
    // Tile center (4, 4) should be heavily red.
    const center = tilePixelAt(renderer, id, 4, 4)
    expect(center[0]).toBeGreaterThan(center[2])
    // Tile corner (0, 0) is far from any dot center → background blue.
    const corner = tilePixelAt(renderer, id, 0, 0)
    expect(corner[2]).toBeGreaterThan(corner[0])
  })

  it('checker pattern produces alternating cells in fillRegion', () => {
    const W = 8, H = 8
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
        kind: 'procedural-pattern',
        pattern: 'checker',
        foreground: RED,
        background: BLUE,
        size: 4,
      },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    // (0,0) cell is foreground; (4,0) is background.
    const a = tilePixelAt(renderer, id, 0, 0)
    const b = tilePixelAt(renderer, id, 4, 0)
    expect(a[0]).toBeGreaterThan(a[2])
    expect(b[2]).toBeGreaterThan(b[0])
  })

  it('procedural pattern fill is undoable and redoable', () => {
    const W = 4, H = 4
    const { engine, renderer, layerId: id } = makeEngine({ width: W, height: H })
    seedWhite(renderer, id, W, H)
    const paint = {
      kind: 'procedural-pattern' as const,
      pattern: 'stripes' as const,
      foreground: RED,
      background: BLUE,
      size: 2,
      spacing: 4,
    }
    const r = engine.fillAtPoint({ point: { x: 0, y: 0 }, paint })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const after = tilePixelAt(renderer, id, 0, 0)

    expect(engine.undo().ok).toBe(true)
    expect(tilePixelAt(renderer, id, 0, 0)).toEqual([255, 255, 255, 255])

    expect(engine.redo().ok).toBe(true)
    expect(tilePixelAt(renderer, id, 0, 0)).toEqual(after)
  })

  it('re-applying the same procedural pattern is a no-op (no extra history)', () => {
    const W = 4, H = 4
    const { engine, renderer, layerId: id } = makeEngine({ width: W, height: H })
    seedWhite(renderer, id, W, H)
    const map = new Uint8Array(W * H).fill(1)
    const reg = engine.registerRegionMap({
      source: { kind: 'uint8-region-map', width: W, height: H, data: map },
    })
    if (!reg.ok) return
    const paint = {
      kind: 'procedural-pattern' as const,
      pattern: 'dots' as const,
      foreground: RED,
      background: BLUE,
      size: 2,
      spacing: 4,
    }
    const first = engine.fillRegion({
      regionMapId: reg.value.regionMapId, regionId: 1, paint,
    })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.value.changedPixelCount).toBeGreaterThan(0)
    const after = tilePixelAt(renderer, id, 0, 0)

    const second = engine.fillRegion({
      regionMapId: reg.value.regionMapId, regionId: 1, paint,
    })
    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.value.changedPixelCount).toBe(0)
    expect(second.value.skippedReason).toBe('replacement_matches_target')

    // A single undo restores the original pixels.
    expect(engine.undo().ok).toBe(true)
    expect(tilePixelAt(renderer, id, 0, 0)).toEqual([255, 255, 255, 255])
    // Redo restores the post-first-fill pixels.
    expect(engine.redo().ok).toBe(true)
    expect(tilePixelAt(renderer, id, 0, 0)).toEqual(after)
  })

  it('procedural pattern fill respects mask constraints', () => {
    const W = 4, H = 4
    const { engine, renderer, layerId: id } = makeEngine({ width: W, height: H })
    seedWhite(renderer, id, W, H)
    // Mask: only left half fillable.
    const mask = new Uint8Array(W * H)
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        mask[y * W + x] = x < 2 ? 1 : 0
      }
    }
    const r = engine.fillAtPoint({
      point: { x: 0, y: 0 },
      paint: {
        kind: 'procedural-pattern',
        pattern: 'checker',
        foreground: RED,
        background: BLUE,
        size: 2,
      },
      constraint: {
        kind: 'mask-inline',
        source: { kind: 'binary-mask', width: W, height: H, data: mask },
        mode: 'inside',
      },
    })
    expect(r.ok).toBe(true)
    // Right half stays white.
    expect(tilePixelAt(renderer, id, 3, 0)).toEqual([255, 255, 255, 255])
  })

  it('procedural pattern over budget → budget_exceeded with no commit', () => {
    const W = 8, H = 8
    const { engine, renderer, layerId: id } = makeEngine({ width: W, height: H })
    seedWhite(renderer, id, W, H)
    const r = engine.fillAtPoint({
      point: { x: 0, y: 0 },
      paint: {
        kind: 'procedural-pattern',
        pattern: 'dots',
        foreground: RED,
        background: BLUE,
        size: 2, spacing: 4,
      },
      maxPixels: 4,
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('budget_exceeded')
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        expect(tilePixelAt(renderer, id, x, y)).toEqual([255, 255, 255, 255])
      }
    }
    // History only holds addLayer.
    expect(engine.undo().ok).toBe(true)
    expect(engine.undo().ok).toBe(false)
  })
})

describe('fillRegion — image pattern PaintSources', () => {
  const buildTexture = () => new Uint8Array([
    255, 0, 0, 255,    0, 0, 255, 255,
    0, 255, 0, 255,    255, 255, 255, 255,
  ])

  it('image pattern fills sample registered pixels', () => {
    const W = 4, H = 4
    const { engine, renderer, layerId: id } = makeEngine({ width: W, height: H })
    seedWhite(renderer, id, W, H)
    const map = new Uint8Array(W * H).fill(1)
    const reg = engine.registerRegionMap({
      source: { kind: 'uint8-region-map', width: W, height: H, data: map },
    })
    if (!reg.ok) return
    const tex = engine.registerPaintImage({
      source: { kind: 'rgba8', width: 2, height: 2, data: buildTexture() },
    })
    expect(tex.ok).toBe(true)
    if (!tex.ok) return
    const r = engine.fillRegion({
      regionMapId: reg.value.regionMapId,
      regionId: 1,
      paint: { kind: 'image-pattern', imageId: tex.value.imageId },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    // The seed canvas is white. The 2x2 texture has white at (1, 1),
    // which tiles to (1,1), (3,1), (1,3), (3,3) — those four pixels
    // already match the seed and are no-op skipped by the per-pixel
    // identity check, so changedPixelCount is W*H − 4 = 12.
    expect(r.value.changedPixelCount).toBe(W * H - 4)
    // (0,0) → red; (1,0) → blue; (0,1) → green; (1,1) → white. Repeats.
    expect(tilePixelAt(renderer, id, 0, 0)).toEqual([255, 0, 0, 255])
    expect(tilePixelAt(renderer, id, 1, 0)).toEqual([0, 0, 255, 255])
    expect(tilePixelAt(renderer, id, 0, 1)).toEqual([0, 255, 0, 255])
    expect(tilePixelAt(renderer, id, 1, 1)).toEqual([255, 255, 255, 255])
    expect(tilePixelAt(renderer, id, 2, 0)).toEqual([255, 0, 0, 255])
  })

  it('image pattern returns missing_target when imageId is unregistered', () => {
    const W = 4, H = 4
    const { engine, renderer, layerId: id } = makeEngine({ width: W, height: H })
    seedWhite(renderer, id, W, H)
    const r = engine.fillAtPoint({
      point: { x: 0, y: 0 },
      paint: { kind: 'image-pattern', imageId: 'nope' },
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('missing_target')
    expect(tilePixelAt(renderer, id, 0, 0)).toEqual([255, 255, 255, 255])
  })

  it('image pattern fill is undoable and redoable', () => {
    const W = 4, H = 4
    const { engine, renderer, layerId: id } = makeEngine({ width: W, height: H })
    seedWhite(renderer, id, W, H)
    const map = new Uint8Array(W * H).fill(1)
    const reg = engine.registerRegionMap({
      source: { kind: 'uint8-region-map', width: W, height: H, data: map },
    })
    if (!reg.ok) return
    const tex = engine.registerPaintImage({
      source: { kind: 'rgba8', width: 2, height: 2, data: buildTexture() },
    })
    if (!tex.ok) return
    const r = engine.fillRegion({
      regionMapId: reg.value.regionMapId,
      regionId: 1,
      paint: { kind: 'image-pattern', imageId: tex.value.imageId },
    })
    expect(r.ok).toBe(true)
    const after = tilePixelAt(renderer, id, 0, 0)

    expect(engine.undo().ok).toBe(true)
    expect(tilePixelAt(renderer, id, 0, 0)).toEqual([255, 255, 255, 255])
    expect(engine.redo().ok).toBe(true)
    expect(tilePixelAt(renderer, id, 0, 0)).toEqual(after)
  })

  it('image pattern fill respects maxPixels budget', () => {
    const W = 4, H = 4
    const { engine, renderer, layerId: id } = makeEngine({ width: W, height: H })
    seedWhite(renderer, id, W, H)
    const map = new Uint8Array(W * H).fill(1)
    const reg = engine.registerRegionMap({
      source: { kind: 'uint8-region-map', width: W, height: H, data: map },
    })
    if (!reg.ok) return
    const tex = engine.registerPaintImage({
      source: { kind: 'rgba8', width: 2, height: 2, data: buildTexture() },
    })
    if (!tex.ok) return
    const r = engine.fillRegion({
      regionMapId: reg.value.regionMapId,
      regionId: 1,
      paint: { kind: 'image-pattern', imageId: tex.value.imageId },
      maxPixels: 4,
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('budget_exceeded')
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        expect(tilePixelAt(renderer, id, x, y)).toEqual([255, 255, 255, 255])
      }
    }
  })
})

describe('engine API: paint image lifecycle', () => {
  it('register / list / release round-trip', () => {
    const { engine } = makeEngine({ width: 4, height: 4 })
    const tex = engine.registerPaintImage({
      source: {
        kind: 'rgba8', width: 1, height: 1,
        data: new Uint8Array([1, 2, 3, 4]),
      },
      name: 'tiny',
    })
    expect(tex.ok).toBe(true)
    if (!tex.ok) return
    const list = engine.listPaintImages()
    expect(list.length).toBe(1)
    expect(list[0]?.name).toBe('tiny')

    const info = engine.getPaintImageInfo(tex.value.imageId)
    expect(info?.width).toBe(1)
    expect(info?.height).toBe(1)

    const copy = engine.getPaintImage(tex.value.imageId)
    expect(copy?.data.length).toBe(4)
    // Mutating the returned data must not bleed through.
    if (copy) copy.data[0] = 99
    const refresh = engine.getPaintImage(tex.value.imageId)
    expect(refresh?.data[0]).toBe(1)

    expect(engine.releasePaintImage(tex.value.imageId).ok).toBe(true)
    expect(engine.listPaintImages().length).toBe(0)
  })

  it('clears registry on document swap', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('a'), name: 'A',
      size: { width: 4, height: 4 }, background: 'transparent',
    })
    const t1 = engine.registerPaintImage({
      source: {
        kind: 'rgba8', width: 1, height: 1,
        data: new Uint8Array([0, 0, 0, 255]),
      },
    })
    expect(t1.ok).toBe(true)
    expect(engine.listPaintImages().length).toBe(1)
    // Closing the document and opening a new one swaps documents
    // through the same `setStore` lifecycle hook that mask / region /
    // paint image registries are bound to. The registry should be
    // empty after the swap.
    expect(engine.closeDocument().ok).toBe(true)
    expect(engine.listPaintImages().length).toBe(0)
    const fresh = engine.createDocument({
      id: documentId('b'), name: 'B',
      size: { width: 4, height: 4 }, background: 'transparent',
    })
    expect(fresh.ok).toBe(true)
    expect(engine.listPaintImages().length).toBe(0)
  })
})

describe('regression: solid + gradient still work after pattern wiring', () => {
  it('solid fill writes uniformly', () => {
    const W = 4, H = 4
    const { engine, renderer, layerId: id } = makeEngine({ width: W, height: H })
    seedWhite(renderer, id, W, H)
    const r = engine.fillAtPoint({
      point: { x: 0, y: 0 },
      paint: { kind: 'solid', color: RED },
    })
    expect(r.ok).toBe(true)
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        expect(tilePixelAt(renderer, id, x, y)).toEqual([255, 0, 0, 255])
      }
    }
  })

  it('linear gradient fill still writes a gradient', () => {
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
    })
    expect(r.ok).toBe(true)
    expect(tilePixelAt(renderer, id, 0, 0)[0]).toBeGreaterThan(200)
    expect(tilePixelAt(renderer, id, W - 1, 0)[2]).toBeGreaterThan(200)
  })
})
