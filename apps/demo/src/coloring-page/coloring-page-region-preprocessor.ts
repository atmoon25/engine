/**
 * Browser-side wrapper that decodes a coloring-page image into an RGBA8
 * byte buffer and forwards it to the pure {@link detectRegionsFromRGBA}
 * pipeline. Kept separate so the pure detection algorithm stays
 * unit-testable in node and so a future Web Worker move only has to
 * package the image bytes.
 */

import {
  COLORING_PAGE_REGION_DEFAULTS,
  type ColoringPageRegionData,
  type DetectionOptions,
  detectRegionsFromRGBA,
} from './coloring-page-region-detection.js'

export type ColoringPageImageInput =
  | HTMLImageElement
  | ImageBitmap
  | HTMLCanvasElement

export type PreprocessColoringPageInput = DetectionOptions & {
  readonly image: ColoringPageImageInput
}

/**
 * Read the input image into a hidden canvas at its native pixel size,
 * extract RGBA8, and run connected-component labeling. Image smoothing
 * is disabled — we want crisp pixel boundaries between line and
 * colorable pixels (a smoothed line would produce semi-transparent
 * fringes that union-find sees as borderline cases).
 *
 * NOTE: returns a Promise so a future Web Worker hop is API-compatible.
 * Today the work is synchronous on the main thread; the spec calls
 * worker move-out future work. Hosts should still show a loading state
 * around this call for large images.
 */
export const preprocessColoringPageImage = async (
  input: PreprocessColoringPageInput,
): Promise<ColoringPageRegionData> => {
  const { image } = input
  const width = imageWidth(image)
  const height = imageHeight(image)
  if (!Number.isFinite(width) || !Number.isFinite(height) ||
      width <= 0 || height <= 0) {
    throw new Error(
      `preprocessColoringPageImage: image must report positive integer dimensions (got ${width}x${height})`)
  }

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    throw new Error('preprocessColoringPageImage: 2d canvas context unavailable')
  }
  // Drawtopia-derived: no smoothing on the read pass. See defaults.
  ctx.imageSmoothingEnabled = COLORING_PAGE_REGION_DEFAULTS.imageSmoothingEnabled
  ctx.drawImage(image as CanvasImageSource, 0, 0, width, height)
  const imageData = ctx.getImageData(0, 0, width, height)

  return detectRegionsFromRGBA(
    imageData.data, width, height,
    {
      ...(input.alphaThreshold !== undefined ? { alphaThreshold: input.alphaThreshold } : {}),
      ...(input.darkThreshold !== undefined ? { darkThreshold: input.darkThreshold } : {}),
      ...(input.connectivity !== undefined ? { connectivity: input.connectivity } : {}),
    },
  )
}

const imageWidth = (img: ColoringPageImageInput): number => {
  if (img instanceof HTMLImageElement) return img.naturalWidth || img.width
  if (img instanceof HTMLCanvasElement) return img.width
  // ImageBitmap.
  return img.width
}

const imageHeight = (img: ColoringPageImageInput): number => {
  if (img instanceof HTMLImageElement) return img.naturalHeight || img.height
  if (img instanceof HTMLCanvasElement) return img.height
  return img.height
}

/**
 * Pure helper: build an alpha-keyed copy of a line-art RGBA buffer so
 * that white background pixels become transparent and dark outline
 * pixels stay opaque. Used by the demo overlay to render the line art
 * on top of paint without covering it.
 *
 * Mapping:
 *   alpha_out = clamp(255 - lum, 0, 255)  // Rec. 709 luminance
 *   rgb_out   = rgb_in   (preserves original line color, e.g. sepia)
 *
 * Pure black (lum=0)  → fully opaque black.
 * Pure white (lum=255) → fully transparent.
 * Anti-aliased grey (lum=128) → semi-transparent grey edge.
 *
 * If the source pixel has zero input alpha (already transparent), the
 * output stays transparent. If a source pixel has reduced alpha, we
 * scale by `alpha_in / 255` so the output respects an already-keyed
 * input (no double-keying).
 *
 * The input buffer is not modified.
 */
export const buildAlphaKeyedLineArtRGBA = (
  rgba: Uint8Array | Uint8ClampedArray,
): Uint8ClampedArray => {
  const out = new Uint8ClampedArray(rgba.length)
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i]!
    const g = rgba[i + 1]!
    const b = rgba[i + 2]!
    const aIn = rgba[i + 3]!
    const lum = Math.round(r * 0.2126 + g * 0.7152 + b * 0.0722)
    const aOut = Math.round((255 - lum) * (aIn / 255))
    // Clamp explicitly: Uint8ClampedArray will clamp on assign, but
    // the Math.round above means we never need to.
    out[i] = r
    out[i + 1] = g
    out[i + 2] = b
    out[i + 3] = aOut
  }
  return out
}

/**
 * Convenience: decode a `ColoringPageImageInput` into an alpha-keyed
 * RGBA byte buffer at the image's native dimensions. Caches go in the
 * caller — this function always allocates a fresh buffer and never
 * mutates the input image.
 */
export const buildAlphaKeyedLineArtFromImage = (
  image: ColoringPageImageInput,
): {
  width: number
  height: number
  data: Uint8ClampedArray
} => {
  const width = image instanceof HTMLImageElement ? (image.naturalWidth || image.width) : image.width
  const height = image instanceof HTMLImageElement ? (image.naturalHeight || image.height) : image.height
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('buildAlphaKeyedLineArtFromImage: 2d context unavailable')
  ctx.imageSmoothingEnabled = COLORING_PAGE_REGION_DEFAULTS.imageSmoothingEnabled
  ctx.drawImage(image as CanvasImageSource, 0, 0, width, height)
  const imageData = ctx.getImageData(0, 0, width, height)
  return { width, height, data: buildAlphaKeyedLineArtRGBA(imageData.data) }
}

/**
 * Build an in-memory canvas containing a small built-in sample
 * coloring page. Useful for "Load Sample" without shipping image
 * assets. The output is a black-on-white 240x180 outline of three
 * shapes: an outer rounded rectangle frame, a centered circle, and a
 * triangular "petal" overlapping the circle — enough to validate
 * region detection (frame interior + circle interior + petal interior +
 * circle/petal overlap = several positive regions).
 */
export const buildSampleColoringPageCanvas = (): HTMLCanvasElement => {
  const w = 240, h = 180
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('buildSampleColoringPageCanvas: 2d context unavailable')
  ctx.imageSmoothingEnabled = false
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h)
  ctx.strokeStyle = '#000000'
  ctx.fillStyle = '#000000'
  ctx.lineWidth = 4
  ctx.lineJoin = 'miter'
  ctx.lineCap = 'butt'
  // Outer frame.
  ctx.strokeRect(8, 8, w - 16, h - 16)
  // Circle.
  ctx.beginPath()
  ctx.arc(90, 90, 50, 0, Math.PI * 2)
  ctx.stroke()
  // Triangle (offset so it overlaps the circle, creating multiple
  // regions in the overlap).
  ctx.beginPath()
  ctx.moveTo(170, 40)
  ctx.lineTo(220, 130)
  ctx.lineTo(120, 130)
  ctx.closePath()
  ctx.stroke()
  return canvas
}
