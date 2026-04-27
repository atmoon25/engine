/**
 * Browser-side wrapper that decodes a coloring-page image into an RGBA8
 * byte buffer and runs the connected-component labeling step. By
 * default the labeling step runs in a Web Worker (see
 * {@link ColoringPageRegionWorkerClient}) so the main thread stays
 * responsive on large images; the synchronous in-process path is
 * still available via `useWorker: false` for tests and for
 * environments without Worker support.
 */

import {
  COLORING_PAGE_REGION_DEFAULTS,
  type ColoringPageRegionData,
  type DetectionOptions,
  detectRegionsFromRGBA,
} from './coloring-page-region-detection.js'
import {
  ColoringPageRegionWorkerClient,
  type WorkerPreprocessProgress,
} from './coloring-page-region-worker-client.js'

export type ColoringPageImageInput =
  | HTMLImageElement
  | ImageBitmap
  | HTMLCanvasElement

export type PreprocessColoringPageImageInput = DetectionOptions & {
  readonly image: ColoringPageImageInput
  /** Aborts an in-flight preprocess; rejects with `AbortError`. */
  readonly signal?: AbortSignal
  /** Coarse phase progress for status indicators. */
  readonly onProgress?: (progress: WorkerPreprocessProgress) => void
  /**
   * `true` (default) routes detection through a Web Worker so the
   * main thread is not blocked. `false` runs detection inline on the
   * main thread — used by tests / debug paths and as automatic
   * fallback when Worker construction fails.
   */
  readonly useWorker?: boolean
}

/** Back-compat alias for the original input type name. */
export type PreprocessColoringPageInput = PreprocessColoringPageImageInput

/**
 * Module-level worker client. Reused across calls so we don't pay the
 * worker startup cost on every preprocess. `disposeColoringPageRegionWorker`
 * is exposed for tests / hot-reload teardown.
 */
let sharedWorkerClient: ColoringPageRegionWorkerClient | null = null
const getSharedWorkerClient = (): ColoringPageRegionWorkerClient => {
  if (!sharedWorkerClient) {
    sharedWorkerClient = new ColoringPageRegionWorkerClient()
  }
  return sharedWorkerClient
}

/**
 * Tear down the shared worker client (if any). Useful in tests and on
 * hot-reload where the bundler reissues the worker URL.
 */
export const disposeColoringPageRegionWorker = (): void => {
  if (sharedWorkerClient) {
    sharedWorkerClient.dispose()
    sharedWorkerClient = null
  }
}

/**
 * Read the input image into a hidden canvas at its native pixel size,
 * extract RGBA8, and run connected-component labeling. Image smoothing
 * is disabled — we want crisp pixel boundaries between line and
 * colorable pixels (a smoothed line would produce semi-transparent
 * fringes that union-find sees as borderline cases).
 *
 * Returns a Promise. By default detection runs in a Web Worker so the
 * UI stays responsive; pass `useWorker: false` to keep everything on
 * the main thread (mainly for tests and headless environments).
 */
export const preprocessColoringPageImage = async (
  input: PreprocessColoringPageImageInput,
): Promise<ColoringPageRegionData> => {
  const { image } = input
  const width = imageWidth(image)
  const height = imageHeight(image)
  if (!Number.isFinite(width) || !Number.isFinite(height) ||
      width <= 0 || height <= 0) {
    throw new Error(
      `preprocessColoringPageImage: image must report positive integer dimensions (got ${width}x${height})`)
  }
  if (input.signal?.aborted) {
    throw makeAbortError()
  }

  const useWorker = input.useWorker ?? true
  if (useWorker) {
    const client = getSharedWorkerClient()
    return client.preprocess({
      image,
      ...(input.alphaThreshold !== undefined ? { alphaThreshold: input.alphaThreshold } : {}),
      ...(input.darkThreshold !== undefined ? { darkThreshold: input.darkThreshold } : {}),
      ...(input.connectivity !== undefined ? { connectivity: input.connectivity } : {}),
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
      ...(input.onProgress !== undefined ? { onProgress: input.onProgress } : {}),
    })
  }

  // Synchronous path: read the image on the main thread and run
  // detection in-process. Equivalent to the pre-worker behavior.
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    throw new Error('preprocessColoringPageImage: 2d canvas context unavailable')
  }
  ctx.imageSmoothingEnabled = COLORING_PAGE_REGION_DEFAULTS.imageSmoothingEnabled
  ctx.drawImage(image as CanvasImageSource, 0, 0, width, height)
  const imageData = ctx.getImageData(0, 0, width, height)
  if (input.signal?.aborted) throw makeAbortError()
  input.onProgress?.({ phase: 'decode', completed: 0, total: width * height })

  return detectRegionsFromRGBA(
    imageData.data, width, height,
    {
      ...(input.alphaThreshold !== undefined ? { alphaThreshold: input.alphaThreshold } : {}),
      ...(input.darkThreshold !== undefined ? { darkThreshold: input.darkThreshold } : {}),
      ...(input.connectivity !== undefined ? { connectivity: input.connectivity } : {}),
    },
    {
      isCancelled: () => input.signal?.aborted === true,
      ...(input.onProgress
        ? { onProgress: (p) => input.onProgress!({ phase: p.phase, completed: p.completed, total: p.total }) }
        : {}),
    },
  )
}

const makeAbortError = (): DOMException => {
  if (typeof DOMException !== 'undefined') return new DOMException('Aborted', 'AbortError')
  const e = new Error('Aborted')
  ;(e as { name: string }).name = 'AbortError'
  return e as unknown as DOMException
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
