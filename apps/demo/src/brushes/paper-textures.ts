import type { BrushTextureSource } from '@drawtopia/engine-core'

/**
 * Procedural paper height-map textures. The R channel carries the paper
 * height field (0 = valley, 1 = peak) that the wet-deposit shader samples to
 * modulate stamp coverage (paperGrainStrength). Phase 3 will also use the
 * height field to bias pigment settlement toward troughs. The textures tile
 * seamlessly at 256² so they can be sampled with REPEAT wrapping at any
 * document scale.
 *
 * Four canonical papers match the preset ids in watercolor-params defaults:
 *
 *   cold-press-140    — medium tooth, chunky grain, the default
 *   hot-press-140     — smooth, fine grain, minimal pooling
 *   rough-300         — deep valleys, aggressive tooth
 *   synthetic-smooth  — near-flat baseline for A/B comparison
 *
 * All generators are deterministic (seeded) so screenshot-based visual tests
 * stay stable across runs. Values are packed into all RGBA channels identically
 * — the deposit shader only reads `.r`.
 */

const TILE = 256

// Small deterministic PRNG — xorshift32, same family as buildNoiseTexture.
const makeRng = (seed: number): (() => number) => {
  let s = seed >>> 0
  return () => {
    s ^= s << 13; s >>>= 0
    s ^= s >>> 17
    s ^= s << 5; s >>>= 0
    return s / 0xffffffff
  }
}

// Value-noise sampler with seamless wrap — grid of random values, bilinearly
// interpolated, coordinates wrap mod cells so the output tiles cleanly.
const buildValueNoiseField = (size: number, cells: number, seed: number): Float32Array => {
  const rng = makeRng(seed)
  const grid = new Float32Array(cells * cells)
  for (let i = 0; i < grid.length; i++) grid[i] = rng()
  const out = new Float32Array(size * size)
  const scale = cells / size
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = x * scale
      const fy = y * scale
      const ix = Math.floor(fx)
      const iy = Math.floor(fy)
      const tx = fx - ix
      const ty = fy - iy
      const x0 = ix % cells
      const x1 = (ix + 1) % cells
      const y0 = iy % cells
      const y1 = (iy + 1) % cells
      const v00 = grid[y0 * cells + x0]!
      const v10 = grid[y0 * cells + x1]!
      const v01 = grid[y1 * cells + x0]!
      const v11 = grid[y1 * cells + x1]!
      // Smoothstep the interpolation parameters for softer transitions than
      // plain bilinear — paper doesn't have hard cell boundaries.
      const sx = tx * tx * (3 - 2 * tx)
      const sy = ty * ty * (3 - 2 * ty)
      const a = v00 + (v10 - v00) * sx
      const b = v01 + (v11 - v01) * sx
      out[y * size + x] = a + (b - a) * sy
    }
  }
  return out
}

const combineOctaves = (size: number, layers: readonly { cells: number; amp: number; seed: number }[]): Float32Array => {
  const out = new Float32Array(size * size)
  let total = 0
  for (const layer of layers) total += layer.amp
  for (const layer of layers) {
    const field = buildValueNoiseField(size, layer.cells, layer.seed)
    const weight = layer.amp / total
    for (let i = 0; i < out.length; i++) out[i]! += field[i]! * weight
  }
  return out
}

const normalize = (field: Float32Array, gamma: number, floor: number): void => {
  let min = Infinity, max = -Infinity
  for (const v of field) { if (v < min) min = v; if (v > max) max = v }
  const range = Math.max(max - min, 1e-6)
  for (let i = 0; i < field.length; i++) {
    const norm = (field[i]! - min) / range
    const shaped = Math.pow(norm, gamma)
    field[i] = floor + (1 - floor) * shaped
  }
}

const fieldToRgba = (field: Float32Array, size: number): BrushTextureSource => {
  const pixels = new Uint8Array(size * size * 4)
  for (let i = 0; i < field.length; i++) {
    const h = Math.round(Math.max(0, Math.min(1, field[i]!)) * 255)
    const o = i * 4
    pixels[o] = h; pixels[o + 1] = h; pixels[o + 2] = h; pixels[o + 3] = 255
  }
  return { kind: 'rgba', width: size, height: size, pixels }
}

/**
 * Cold-press 140lb — the default watercolor paper. Medium tooth with a
 * visible but not coarse grain. Two-octave value noise keeps ridges soft.
 */
export const buildColdPress140Paper = (): BrushTextureSource => {
  const field = combineOctaves(TILE, [
    { cells: 16, amp: 0.65, seed: 0x6c7f3a91 },
    { cells: 48, amp: 0.35, seed: 0xa13f4d22 },
  ])
  normalize(field, 1.1, 0.35)
  return fieldToRgba(field, TILE)
}

/**
 * Hot-press 140lb — smooth, almost plate-like. Fine single-octave grain at
 * high frequency so washes pool uniformly rather than settling into troughs.
 */
export const buildHotPress140Paper = (): BrushTextureSource => {
  const field = combineOctaves(TILE, [
    { cells: 64, amp: 1.0, seed: 0x3b2f1e09 },
  ])
  normalize(field, 0.8, 0.7)
  return fieldToRgba(field, TILE)
}

/**
 * Rough 300lb — deep valleys, high contrast. Three-octave noise with strong
 * low-frequency component creates the unmistakable rough-paper look (light
 * washes skip the peaks, leaving white paper showing).
 */
export const buildRough300Paper = (): BrushTextureSource => {
  const field = combineOctaves(TILE, [
    { cells: 8, amp: 0.6, seed: 0x12abcdef },
    { cells: 24, amp: 0.3, seed: 0x77bead13 },
    { cells: 64, amp: 0.1, seed: 0xc90ee4aa },
  ])
  normalize(field, 1.4, 0.15)
  return fieldToRgba(field, TILE)
}

/**
 * Synthetic smooth — baseline. Near-uniform height so paperGrainStrength
 * produces no visible effect; useful as a control tile in visual regression
 * tests.
 */
export const buildSyntheticSmoothPaper = (): BrushTextureSource => {
  const field = new Float32Array(TILE * TILE).fill(0.9)
  // Sprinkle faint jitter so bilinear sampling doesn't produce banding.
  const rng = makeRng(0x01020304)
  for (let i = 0; i < field.length; i++) field[i] = 0.9 + (rng() - 0.5) * 0.01
  return fieldToRgba(field, TILE)
}

export const DEFAULT_PAPER_ASSETS = [
  { ref: 'cold-press-140', build: buildColdPress140Paper },
  { ref: 'hot-press-140', build: buildHotPress140Paper },
  { ref: 'rough-300', build: buildRough300Paper },
  { ref: 'synthetic-smooth', build: buildSyntheticSmoothPaper },
] as const
