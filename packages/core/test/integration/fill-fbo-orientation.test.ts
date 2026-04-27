import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import { TILE_SIZE } from '../../src/history/payloads/paint-raster-tile-delta.js'
import type { LayerId } from '../../src/types/ids.js'

const SOLID_RED = { r: 1, g: 0, b: 0, a: 1 } as const

/**
 * Renderer mock that mimics the WebGL renderer's FBO (y-up) orientation
 * for `readLayerTile` / `writeLayerTile`: the first row of the tile
 * buffer represents the BOTTOM row of the tile in document space.
 *
 * Pixels are owned by a flat doc-y-down RGBA8 buffer per layer. Reads
 * convert from the doc-buffer to FBO order; writes convert back.
 */
class FboOrientedRenderer extends MockRenderer {
  private docBuffers = new Map<LayerId, { width: number; height: number; pixels: Uint8Array }>()

  ensureLayerTexture(layer: { id: LayerId }, size: { width: number; height: number }): void {
    super.ensureLayerTexture(layer as never, size)
    if (!this.docBuffers.has(layer.id)) {
      this.docBuffers.set(layer.id, {
        width: size.width, height: size.height,
        pixels: new Uint8Array(size.width * size.height * 4),
      })
    }
  }

  setLayerPixels(id: LayerId, pixels: Uint8Array, width: number, height: number): void {
    this.docBuffers.set(id, {
      width, height,
      pixels: new Uint8Array(pixels),
    })
  }

  getLayerPixels(id: LayerId): Uint8Array {
    return this.docBuffers.get(id)!.pixels
  }

  readLayerTile(layerId: LayerId, tileX: number, tileY: number, tileSize: number): Uint8Array {
    const out = new Uint8Array(tileSize * tileSize * 4)
    const doc = this.docBuffers.get(layerId)
    if (!doc) return out
    const baseX = tileX * tileSize
    const baseY = tileY * tileSize
    const copyW = Math.min(tileSize, doc.width - baseX)
    const copyH = Math.min(tileSize, doc.height - baseY)
    if (copyW <= 0 || copyH <= 0) return out
    for (let r = 0; r < copyH; r++) {
      // Place doc-y row `r` into FBO row (tileSize - 1 - r).
      const fboRow = tileSize - 1 - r
      const srcStart = ((baseY + r) * doc.width + baseX) * 4
      const srcEnd = srcStart + copyW * 4
      const dstStart = fboRow * tileSize * 4
      out.set(doc.pixels.subarray(srcStart, srcEnd), dstStart)
    }
    return out
  }

  writeLayerTile(layerId: LayerId, tileX: number, tileY: number, tileSize: number, pixels: Uint8Array): void {
    const doc = this.docBuffers.get(layerId)
    if (!doc) return
    const baseX = tileX * tileSize
    const baseY = tileY * tileSize
    const copyW = Math.min(tileSize, doc.width - baseX)
    const copyH = Math.min(tileSize, doc.height - baseY)
    if (copyW <= 0 || copyH <= 0) return
    for (let r = 0; r < copyH; r++) {
      const fboRow = tileSize - 1 - r
      const srcStart = fboRow * tileSize * 4
      const srcEnd = srcStart + copyW * 4
      const dstStart = ((baseY + r) * doc.width + baseX) * 4
      doc.pixels.set(pixels.subarray(srcStart, srcEnd), dstStart)
    }
  }
}

const docPixelAt = (
  pixels: Uint8Array, width: number, x: number, y: number,
): [number, number, number, number] => {
  const i = (y * width + x) * 4
  return [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!, pixels[i + 3]!]
}

const drawHorizontalBoundary = (
  pixels: Uint8Array, width: number, height: number, atY: number,
): void => {
  for (let x = 0; x < width; x++) {
    const i = (atY * width + x) * 4
    pixels[i] = 0; pixels[i + 1] = 0; pixels[i + 2] = 0; pixels[i + 3] = 255
  }
  void height
}

const fillRect = (
  pixels: Uint8Array, width: number, x0: number, y0: number, w: number, h: number,
  color: [number, number, number, number],
): void => {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const i = (y * width + x) * 4
      pixels[i] = color[0]; pixels[i + 1] = color[1]
      pixels[i + 2] = color[2]; pixels[i + 3] = color[3]
    }
  }
}

describe('engine.fillAtPoint — FBO y-up renderer orientation', () => {
  it('does not leak across tile-row boundaries when the layer texture is in y-up FBO order', () => {
    // Document is taller than one tile so multiple tile rows are involved.
    // A horizontal black line spans the doc at y=200 — fill seeded above
    // must NOT cross that line into the lower half. Without the y-flip
    // conversion the algorithm sees vertically-scrambled tile rows and
    // the seam between tile rows 1 and 2 (y=128 boundary) leaks fill
    // into the bottom half.
    const width = 16, height = 320
    const renderer = new FboOrientedRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width, height }, background: 'transparent',
    })
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')

    const docPixels = new Uint8Array(width * height * 4)
    fillRect(docPixels, width, 0, 0, width, height, [255, 255, 255, 255])
    drawHorizontalBoundary(docPixels, width, height, 200)
    renderer.setLayerPixels(lr.value.layerId, docPixels, width, height)

    // Seed in the upper white region.
    const r = engine.fillAtPoint({
      layerId: lr.value.layerId,
      point: { x: 8, y: 50 },
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return

    const after = renderer.getLayerPixels(lr.value.layerId)

    // The boundary pixel itself is black-untouched.
    expect(docPixelAt(after, width, 0, 200)).toEqual([0, 0, 0, 255])

    // Upper half is red.
    expect(docPixelAt(after, width, 8, 50)).toEqual([255, 0, 0, 255])
    expect(docPixelAt(after, width, 0, 0)).toEqual([255, 0, 0, 255])
    // Adjacent to the boundary in the upper half.
    expect(docPixelAt(after, width, 8, 199)).toEqual([255, 0, 0, 255])

    // Lower half remains white.
    expect(docPixelAt(after, width, 8, 201)).toEqual([255, 255, 255, 255])
    expect(docPixelAt(after, width, 8, 300)).toEqual([255, 255, 255, 255])

    // Also no leaks at tile-row boundaries (y = 128, 256).
    for (const y of [127, 128, 129, 255, 256, 257]) {
      const px = docPixelAt(after, width, 0, y)
      const isUpper = y < 200
      const expected = isUpper ? [255, 0, 0, 255] : [255, 255, 255, 255]
      expect(px).toEqual(expected)
    }

    // Bounds match the upper half (y=0..199).
    expect(r.value.bounds).toEqual({ x: 0, y: 0, width, height: 200 })
    expect(r.value.changedPixelCount).toBe(width * 200)
  })

  it('seeds at the document-y the user clicked, not its FBO-flipped sibling', () => {
    // Doc with a small white square in the top-left (at low y) and a
    // distinct black square in the bottom-left. If the algorithm read
    // the layer in FBO order without flipping, a click at y=10 would
    // be evaluated against the bottom-left's black pixel and either
    // no-op or fill the wrong region.
    const width = 16, height = 256
    const renderer = new FboOrientedRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width, height }, background: 'transparent',
    })
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')

    const docPixels = new Uint8Array(width * height * 4)
    // Top half (y = 0..127) white.
    fillRect(docPixels, width, 0, 0, width, 128, [255, 255, 255, 255])
    // Bottom half (y = 128..255) black.
    fillRect(docPixels, width, 0, 128, width, 128, [0, 0, 0, 255])
    renderer.setLayerPixels(lr.value.layerId, docPixels, width, height)

    const r = engine.fillAtPoint({
      layerId: lr.value.layerId,
      point: { x: 5, y: 10 },
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return

    const after = renderer.getLayerPixels(lr.value.layerId)
    // Top region (y=10) became red.
    expect(docPixelAt(after, width, 5, 10)).toEqual([255, 0, 0, 255])
    // Bottom region untouched (still black).
    expect(docPixelAt(after, width, 5, 200)).toEqual([0, 0, 0, 255])
    expect(r.value.changedPixelCount).toBe(width * 128)
  })

  it('lineGapClose bridges a sub-pixel gap in a sketchy line via engine.fillAtPoint', () => {
    // Document with a 3-px-thick black band straddling the middle row.
    // A single 1-px bright dot is punched into the band — without
    // lineGapClose the fill leaks straight through the gap and floods
    // the entire layer; with lineGapClose=1 the gap is treated as line
    // and fill stays on its side.
    const width = 16, height = 9
    const renderer = new FboOrientedRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width, height }, background: 'transparent',
    })
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')

    const docPixels = new Uint8Array(width * height * 4)
    fillRect(docPixels, width, 0, 0, width, height, [255, 255, 255, 255])
    // Black 3-pixel band at y=3..5.
    fillRect(docPixels, width, 0, 3, width, 3, [0, 0, 0, 255])
    // Punch a 1-pixel bright dot at (8, 4) — the middle row of the band.
    fillRect(docPixels, width, 8, 4, 1, 1, [255, 255, 255, 255])
    renderer.setLayerPixels(lr.value.layerId, docPixels, width, height)

    const r = engine.fillAtPoint({
      layerId: lr.value.layerId,
      point: { x: 0, y: 0 },
      paint: { kind: 'solid', color: SOLID_RED },
      gapClosing: { passes: 1 },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return

    const after = renderer.getLayerPixels(lr.value.layerId)
    // Top half (y=0..2) is now red.
    for (let y = 0; y <= 2; y++) {
      expect(docPixelAt(after, width, 8, y)).toEqual([255, 0, 0, 255])
    }
    // The bright gap pixel at (8,4) was locked, so it stays white —
    // critical proof that fill did NOT leak through.
    expect(docPixelAt(after, width, 8, 4)).toEqual([255, 255, 255, 255])
    // Bottom half (y=6..8) untouched (still white).
    for (let y = 6; y <= 8; y++) {
      expect(docPixelAt(after, width, 8, y)).toEqual([255, 255, 255, 255])
    }
  })

  it('round-trips through undo/redo when the renderer uses FBO y-up tiles', () => {
    const width = 16, height = 256
    const renderer = new FboOrientedRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width, height }, background: 'transparent',
    })
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')

    const docPixels = new Uint8Array(width * height * 4)
    fillRect(docPixels, width, 0, 0, width, height, [255, 255, 255, 255])
    renderer.setLayerPixels(lr.value.layerId, docPixels, width, height)
    const before = new Uint8Array(renderer.getLayerPixels(lr.value.layerId))

    engine.fillAtPoint({
      layerId: lr.value.layerId,
      point: { x: 0, y: 0 },
      paint: { kind: 'solid', color: SOLID_RED },
    })
    const after = new Uint8Array(renderer.getLayerPixels(lr.value.layerId))

    // Undo restores byte-identical original pixels.
    const u = engine.undo()
    expect(u.ok).toBe(true)
    expect(renderer.getLayerPixels(lr.value.layerId)).toEqual(before)

    // Redo restores byte-identical fill output.
    const re = engine.redo()
    expect(re.ok).toBe(true)
    expect(renderer.getLayerPixels(lr.value.layerId)).toEqual(after)
  })
})
