import type { ColorRGBA } from '../types/primitives.js'

const HEX_RE = /^#?([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n)

/**
 * Accepts CSS hex (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`),
 * `rgba(...)`, `rgb(...)`, or a `ColorRGBA` object. Returns floats in [0,1].
 */
export const parseColor = (input: string | ColorRGBA): ColorRGBA => {
  if (typeof input !== 'string') {
    return {
      r: clamp01(input.r),
      g: clamp01(input.g),
      b: clamp01(input.b),
      a: clamp01(input.a),
    }
  }
  const trimmed = input.trim()
  const hex = HEX_RE.exec(trimmed)
  if (hex) {
    const raw = hex[1] ?? ''
    let r = 0, g = 0, b = 0, a = 1
    if (raw.length === 3 || raw.length === 4) {
      r = parseInt(raw.charAt(0).repeat(2), 16) / 255
      g = parseInt(raw.charAt(1).repeat(2), 16) / 255
      b = parseInt(raw.charAt(2).repeat(2), 16) / 255
      if (raw.length === 4) a = parseInt(raw.charAt(3).repeat(2), 16) / 255
    } else {
      r = parseInt(raw.slice(0, 2), 16) / 255
      g = parseInt(raw.slice(2, 4), 16) / 255
      b = parseInt(raw.slice(4, 6), 16) / 255
      if (raw.length === 8) a = parseInt(raw.slice(6, 8), 16) / 255
    }
    return { r, g, b, a }
  }
  const rgbMatch = /^rgba?\(([^)]+)\)$/i.exec(trimmed)
  if (rgbMatch) {
    const parts = (rgbMatch[1] ?? '').split(',').map(s => s.trim())
    const r = clamp01((Number(parts[0] ?? 0)) / 255)
    const g = clamp01((Number(parts[1] ?? 0)) / 255)
    const b = clamp01((Number(parts[2] ?? 0)) / 255)
    const a = parts.length >= 4 ? clamp01(Number(parts[3] ?? 1)) : 1
    return { r, g, b, a }
  }
  return { r: 0, g: 0, b: 0, a: 1 }
}

export const rgbaToBytes = (color: ColorRGBA): Uint8Array => {
  const out = new Uint8Array(4)
  out[0] = Math.round(clamp01(color.r) * 255)
  out[1] = Math.round(clamp01(color.g) * 255)
  out[2] = Math.round(clamp01(color.b) * 255)
  out[3] = Math.round(clamp01(color.a) * 255)
  return out
}
