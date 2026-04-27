import type { EngineResult } from '../types/result.js'
import { err, ok } from '../util/result.js'
import {
  DEFAULT_ALPHA_MASK_THRESHOLD, DEFAULT_MASK_CHANNEL,
  type MaskChannel, type RasterMaskSource,
} from '../types/constraint.js'

const clampInt = (v: number, lo: number, hi: number): number => {
  if (!Number.isFinite(v)) return lo
  const n = Math.floor(v)
  if (n < lo) return lo
  if (n > hi) return hi
  return n
}

const channelOffset = (channel: MaskChannel): number => {
  switch (channel) {
    case 'red': return 0
    case 'green': return 1
    case 'blue': return 2
    case 'alpha': return 3
    case 'luminance': return -1
  }
}

/**
 * Convert any {@link RasterMaskSource} into a freshly-allocated binary
 * mask buffer (1 byte per pixel, row-major).
 *
 * The engine never holds a reference into the caller's source array —
 * the returned buffer is owned by the operation that requested it.
 *
 * Validates dimensions exactly: a wrong-sized source (mask dims ≠ doc
 * dims, or data length ≠ expected) returns `invalid_argument`. v1 does
 * not silently scale or crop.
 */
export const resolveMaskSourceToBinaryData = (
  source: RasterMaskSource,
  documentWidth: number,
  documentHeight: number,
): EngineResult<Uint8Array> => {
  if (!source || typeof source !== 'object') {
    return err('invalid_argument', 'mask source is required')
  }
  if (!Number.isFinite(source.width) || !Number.isFinite(source.height) ||
      source.width <= 0 || source.height <= 0 ||
      Math.floor(source.width) !== source.width ||
      Math.floor(source.height) !== source.height) {
    return err('invalid_argument',
      `mask source dimensions ${source.width}x${source.height} must be positive integers`)
  }
  if (source.width !== documentWidth || source.height !== documentHeight) {
    return err('invalid_argument',
      `mask dimensions ${source.width}x${source.height} do not match document ${documentWidth}x${documentHeight}`)
  }
  const total = documentWidth * documentHeight
  const out = new Uint8Array(total)

  if (source.kind === 'binary-mask') {
    if (!(source.data instanceof Uint8Array)) {
      return err('invalid_argument', 'binary-mask data must be a Uint8Array')
    }
    if (source.data.length !== total) {
      return err('invalid_argument',
        `binary-mask data length ${source.data.length} does not match expected ${total}`)
    }
    for (let i = 0; i < total; i++) {
      out[i] = source.data[i]! !== 0 ? 1 : 0
    }
    return ok(out)
  }

  if (source.kind === 'alpha-mask') {
    if (!(source.alpha instanceof Uint8Array)) {
      return err('invalid_argument', 'alpha-mask alpha must be a Uint8Array')
    }
    if (source.alpha.length !== total) {
      return err('invalid_argument',
        `alpha-mask alpha length ${source.alpha.length} does not match expected ${total}`)
    }
    const threshold = clampInt(source.threshold ?? DEFAULT_ALPHA_MASK_THRESHOLD, 0, 255)
    for (let i = 0; i < total; i++) {
      out[i] = source.alpha[i]! >= threshold ? 1 : 0
    }
    return ok(out)
  }

  if (source.kind === 'rgba-mask') {
    if (!(source.pixels instanceof Uint8Array)) {
      return err('invalid_argument', 'rgba-mask pixels must be a Uint8Array')
    }
    const expected = total * 4
    if (source.pixels.length !== expected) {
      return err('invalid_argument',
        `rgba-mask pixels length ${source.pixels.length} does not match expected ${expected}`)
    }
    const channel: MaskChannel = source.channel ?? DEFAULT_MASK_CHANNEL
    const threshold = clampInt(source.threshold ?? DEFAULT_ALPHA_MASK_THRESHOLD, 0, 255)
    const off = channelOffset(channel)
    if (off >= 0) {
      for (let i = 0; i < total; i++) {
        out[i] = source.pixels[i * 4 + off]! >= threshold ? 1 : 0
      }
    } else {
      // luminance — Rec. 709 weights
      for (let i = 0; i < total; i++) {
        const px = i * 4
        const r = source.pixels[px]!
        const g = source.pixels[px + 1]!
        const b = source.pixels[px + 2]!
        const lum = Math.round(r * 0.2126 + g * 0.7152 + b * 0.0722)
        out[i] = lum >= threshold ? 1 : 0
      }
    }
    return ok(out)
  }

  return err('invalid_argument',
    `unknown mask source kind: ${(source as { kind?: string }).kind}`)
}
