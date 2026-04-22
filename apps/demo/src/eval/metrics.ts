/**
 * Pixel-stat extraction for brush evaluation.
 *
 * The runtime renders a scenario row into a WebGL layer, then calls
 * `extractTileMetrics` for each tile's (x, y, w, h) region. We read the
 * layer's framebuffer through `renderer.readLayerTile` (defined on the
 * DrawingRenderer interface — see
 * `packages/renderer-webgl/src/renderer.ts:626`) because the canvas is
 * created with `preserveDrawingBuffer: false` so reading from the canvas
 * itself isn't reliable.
 *
 * All functions here are pure: they take `Uint8Array` pixel buffers plus
 * geometry and return numbers. They're called from both the eval panel
 * (running inside the demo tab) and by any future unit tests.
 */

import type { DrawingRenderer } from '@drawtopia/engine-core'
import type { Cell } from './render-harness.js'
import type { TileMetrics } from './types.js'

export type RGBA = { r: number; g: number; b: number; a: number }

/**
 * A pixel is "background" when:
 *  - alpha is near zero (transparent paper),
 *  - OR luminance is very near white AND alpha is near one (drawn on a
 *    white-paper layer that hasn't been touched).
 *
 * We check both because paint layers start fully transparent while the
 * watercolor wet layer bakes a white-ish "paper" before strokes deposit.
 */
export const BG_ALPHA_THRESHOLD = 8 / 255          // <3% alpha → paper
export const BG_LUMINANCE_THRESHOLD = 0.985        // near-white = paper

/**
 * Read an arbitrary (x, y, w, h) region out of a layer FBO. Origin is
 * doc-space (y-down) — we undo the FBO's y-up convention so downstream
 * code never has to think about it. Returns an RGBA8 buffer of exactly
 * w*h*4 bytes.
 *
 * The renderer's `readLayerTile(layerId, tileX, tileY, tileSize)` API
 * addresses **tile indices**, not pixel coords: tile (tx, ty) covers
 * doc pixels [tx*tileSize, (tx+1)*tileSize) × [ty*tileSize, (ty+1)*tileSize).
 * The returned buffer is `tileSize * tileSize * 4` bytes, with rows in
 * FBO order (y-up) — so tile row 0 is the BOTTOM of the FBO block and
 * tile row tileSize-1 is the top. We flip that on the fly while copying
 * into the output.
 */
export const readLayerRegion = (
  renderer: DrawingRenderer,
  layerId: Parameters<DrawingRenderer['readLayerTile']>[0],
  x: number,
  y: number,
  w: number,
  h: number,
  tileSize = 256,
): Uint8Array => {
  const out = new Uint8Array(w * h * 4)
  if (w <= 0 || h <= 0) return out
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const tileXStart = Math.floor(ix / tileSize)
  const tileXEnd = Math.floor((ix + w - 1) / tileSize)
  const tileYStart = Math.floor(iy / tileSize)
  const tileYEnd = Math.floor((iy + h - 1) / tileSize)
  for (let ty = tileYStart; ty <= tileYEnd; ty++) {
    const tileDocY0 = ty * tileSize
    for (let tx = tileXStart; tx <= tileXEnd; tx++) {
      const tileDocX0 = tx * tileSize
      const tile = renderer.readLayerTile(layerId, tx, ty, tileSize)
      // Intersection of this tile with the requested region in DOC coords.
      const copyX0 = Math.max(ix, tileDocX0)
      const copyY0 = Math.max(iy, tileDocY0)
      const copyX1 = Math.min(ix + w, tileDocX0 + tileSize)
      const copyY1 = Math.min(iy + h, tileDocY0 + tileSize)
      for (let docY = copyY0; docY < copyY1; docY++) {
        // Inside the tile, doc y = tileDocY0 + tileLocalDown corresponds
        // to FBO row (tileSize - 1 - tileLocalDown) because readLayerTile
        // returns rows in FBO order (bottom-up within the tile).
        const tileLocalDown = docY - tileDocY0
        const tileRow = tileSize - 1 - tileLocalDown
        const tileRowStart = tileRow * tileSize * 4
        const docXOffset = copyX0 - tileDocX0
        const runLen = (copyX1 - copyX0) * 4
        const srcStart = tileRowStart + docXOffset * 4
        const dstStart = ((docY - iy) * w + (copyX0 - ix)) * 4
        out.set(tile.subarray(srcStart, srcStart + runLen), dstStart)
      }
    }
  }
  return out
}

export type ExtractArgs = {
  readonly renderer: DrawingRenderer
  readonly layerId: Parameters<DrawingRenderer['readLayerTile']>[0]
  readonly tileIndex: number
  readonly label: string
  readonly region: Cell
}

export const extractTileMetrics = (args: ExtractArgs): TileMetrics => {
  const { renderer, layerId, tileIndex, label, region } = args
  const w = Math.max(1, Math.floor(region.w))
  const h = Math.max(1, Math.floor(region.h))
  const pixels = readLayerRegion(renderer, layerId, region.x, region.y, w, h)
  return computeTileMetrics(pixels, w, h, tileIndex, label)
}

/** Pure computation from an already-read pixel buffer. */
export const computeTileMetrics = (
  pixels: Uint8Array,
  w: number,
  h: number,
  tileIndex: number,
  label: string,
): TileMetrics => {
  const total = w * h
  if (total === 0) {
    return {
      tileIndex, label,
      meanR: 0, meanG: 0, meanB: 0,
      meanLuminance: 0, coverage: 0, luminanceStdDev: 0,
      hueDeg: 0, saturation: 0, sampleCount: 0,
    }
  }

  let sumR = 0
  let sumG = 0
  let sumB = 0
  let sumL = 0
  let sumL2 = 0
  let covered = 0
  let sumH_x = 0 // circular hue mean via unit vectors
  let sumH_y = 0
  let sumS = 0

  for (let i = 0; i < total; i++) {
    const o = i * 4
    const ar = pixels[o]! / 255
    const ag = pixels[o + 1]! / 255
    const ab = pixels[o + 2]! / 255
    const aa = pixels[o + 3]! / 255
    // The renderer stores premultiplied-alpha in layer FBOs for paint
    // layers; undo it so downstream metrics talk about "the pigment
    // colour" rather than "the pigment colour pre-multiplied".
    const r = aa > 1e-4 ? Math.min(1, ar / aa) : ar
    const g = aa > 1e-4 ? Math.min(1, ag / aa) : ag
    const b = aa > 1e-4 ? Math.min(1, ab / aa) : ab

    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    const isBg = aa < BG_ALPHA_THRESHOLD || (aa > 0.98 && lum > BG_LUMINANCE_THRESHOLD)

    if (!isBg) {
      sumR += r
      sumG += g
      sumB += b
      sumL += lum
      sumL2 += lum * lum
      covered++
      const { h: hueDeg, s: sat } = rgbToHs(r, g, b)
      const rad = (hueDeg * Math.PI) / 180
      sumH_x += Math.cos(rad) * sat
      sumH_y += Math.sin(rad) * sat
      sumS += sat
    }
  }

  const coverage = covered / total
  if (covered === 0) {
    return {
      tileIndex, label,
      meanR: 0, meanG: 0, meanB: 0,
      meanLuminance: 1, coverage: 0, luminanceStdDev: 0,
      hueDeg: 0, saturation: 0, sampleCount: 0,
    }
  }
  const meanR = sumR / covered
  const meanG = sumG / covered
  const meanB = sumB / covered
  const meanLuminance = sumL / covered
  const variance = Math.max(0, sumL2 / covered - meanLuminance * meanLuminance)
  const hueRad = Math.atan2(sumH_y, sumH_x)
  const hueDeg = (hueRad * 180) / Math.PI
  const normalizedHue = ((hueDeg % 360) + 360) % 360
  const saturation = sumS / covered

  return {
    tileIndex,
    label,
    meanR,
    meanG,
    meanB,
    meanLuminance,
    coverage,
    luminanceStdDev: Math.sqrt(variance),
    hueDeg: normalizedHue,
    saturation,
    sampleCount: covered,
  }
}

/**
 * Minimal RGB → (hue°, saturation) conversion. Lightness is skipped since
 * we already report `meanLuminance` separately; keeping this focused on
 * hue/saturation avoids confusing the two axes.
 */
export const rgbToHs = (r: number, g: number, b: number): { h: number; s: number } => {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  const l = (max + min) / 2
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1) || 1)
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return { h, s }
}
