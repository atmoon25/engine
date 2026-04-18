import type { BrushTextureSource } from '@drawtopia/engine-core'

/**
 * Deterministic procedural noise texture whose alpha channel modulates the
 * brush stamp. The RGB is left white so it only affects coverage — keeps
 * color picking straightforward in the demo.
 */
export const buildNoiseTexture = (size = 128, seed = 0x9e3779b9): BrushTextureSource => {
  const pixels = new Uint8Array(size * size * 4)
  let s = seed >>> 0
  const next = (): number => {
    // xorshift32 — tiny and stable across runs.
    s ^= s << 13; s >>>= 0
    s ^= s >>> 17
    s ^= s << 5; s >>>= 0
    return s / 0xffffffff
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      const n = next()
      // Soft falloff blend to avoid pure salt-and-pepper — gives a grainy
      // but connected look suited to paint/bristle strokes.
      const alpha = Math.pow(n, 1.4)
      pixels[i] = 255
      pixels[i + 1] = 255
      pixels[i + 2] = 255
      pixels[i + 3] = Math.round(alpha * 255)
    }
  }
  return { kind: 'rgba', width: size, height: size, pixels }
}
