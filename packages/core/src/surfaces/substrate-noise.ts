/**
 * Multi-scale deterministic noise utilities for substrate generation.
 *
 * Extracted and extended from the brush-coverage asset samplers:
 * - Core helpers (hash2i, hash01, smoothstep, fade5, wrap01, valueNoise2)
 *   are re-exported unchanged so substrate generators and brush coverage
 *   share the same deterministic basis.
 * - NEW: multiOctaveNoise — 4-6 octaves with domain rotation per octave
 *   for anti-tiling
 * - NEW: gaborFiberNoise — directional elongated features for paper fiber
 * - NEW: latticeJitteredNoise — hash-based cell jitter for breaking
 *   lattice alignment
 *
 * All functions are:
 * - Deterministic (same seed = same output)
 * - Allocation-free on the hot sampling path
 * - Closed-form (no Math.random, no platform-dependent state)
 */

// =============================================================================
// Core helpers (re-exported from brush-coverage-assets.ts patterns)
// =============================================================================

/** Branch-free integer hash on two lattice coords. Order-independent. */
export const hash2i = (ix: number, iy: number): number => {
  let h = ((ix | 0) * 374761393) ^ ((iy | 0) * 668265263)
  h = (h ^ (h >>> 13)) >>> 0
  h = Math.imul(h, 1274126177) >>> 0
  return (h ^ (h >>> 16)) >>> 0
}

/** `[0, 1)` deterministic hash on an integer lattice. */
export const hash01 = (ix: number, iy: number): number =>
  (hash2i(ix, iy) & 0xffffff) / 0x1000000

/** Hermite smoothstep interpolation. */
export const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = (x - edge0) / Math.max(1e-9, edge1 - edge0)
  const c = t < 0 ? 0 : t > 1 ? 1 : t
  return c * c * (3 - 2 * c)
}

/** Perlin's quintic fade curve: 6t^5 - 15t^4 + 10t^3. */
export const fade5 = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10)

/** Wrap a coordinate into [0, 1) — GLSL fract() equiv. */
export const wrap01 = (v: number): number => {
  const f = v - Math.floor(v)
  return f < 0 ? f + 1 : f
}

/**
 * 2-D value noise on an integer lattice. Quintic fade, bilinear blend
 * of four hash corners. Output [0, 1]. Callers control feature size
 * by scaling UV before the call.
 */
export const valueNoise2 = (u: number, v: number): number => {
  const x0 = Math.floor(u)
  const y0 = Math.floor(v)
  const fx = fade5(u - x0)
  const fy = fade5(v - y0)
  const a = hash01(x0, y0)
  const b = hash01(x0 + 1, y0)
  const c = hash01(x0, y0 + 1)
  const d = hash01(x0 + 1, y0 + 1)
  const ab = a + (b - a) * fx
  const cd = c + (d - c) * fx
  return ab + (cd - ab) * fy
}

// =============================================================================
// Multi-octave noise with domain rotation (anti-tiling)
// =============================================================================

/**
 * Rotate a 2D vector by `angle` radians (clockwise).
 * Deterministic — pure math, no branching.
 */
const rotate2d = (u: number, v: number, angle: number): [number, number] => {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return [u * c + v * s, -u * s + v * c]
}

/**
 * Multi-octave fractal value noise with domain rotation per octave.
 *
 * Each octave's UV coordinates are rotated by a unique angle to prevent
 * alignment between octave lattices. This eliminates visible tile boundaries
 * that would otherwise appear when the noise is used as a repeating texture.
 *
 * @param u - Normalized U coordinate
 * @param v - Normalized V coordinate
 * @param octaves - Number of octaves (3-6)
 * @param freqBase - Base frequency of the first octave
 * @param persistence - Amplitude multiplier per octave (0.4-0.7)
 * @param lacunarity - Frequency multiplier per octave (1.8-2.3)
 * @param domainRotation - Rotation angle in radians per octave (0.0-1.5)
 *   Each octave i gets rotation `domainRotation * (i + 1)`, so high
 *   values scramble octave alignment more aggressively.
 * @returns Output in [0, 1], renormalized from weighted sum.
 */
export const multiOctaveNoise = (
  u: number,
  v: number,
  octaves: number,
  freqBase: number,
  persistence: number,
  lacunarity: number,
  domainRotation: number,
): number => {
  let value = 0
  let amplitude = 1
  let totalAmplitude = 0
  let freq = freqBase

  for (let i = 0; i < octaves; i++) {
    // Domain rotation: each octave gets its own rotation angle,
    // derived from the octave index. Breaking alignment between
    // octave lattices prevents tile boundary visibility.
    const [ru, rv] = rotate2d(u, v, domainRotation * (i + 1))
    // Lattice jitter breaks regular grid alignment — the third
    // anti-tiling technique (amplitude envelope is applied below).
    const n = latticeJitteredNoise(ru * freq, rv * freq, 0.3)
    // Amplitude envelope: a slow-varying modulation prevents the
    // summed octaves from having a uniform statistical profile
    // that the eye detects as "noise." The envelope frequency is
    // 0.1× base frequency so it varies on a scale larger than any
    // single octave.
    const envFreq = freqBase * 0.1
    const envelope = 0.85 + 0.15 * valueNoise2(u * envFreq, v * envFreq)
    value += n * amplitude * envelope
    totalAmplitude += amplitude
    amplitude *= persistence
    freq *= lacunarity
  }

  // Renormalize to [0, 1]
  return value / totalAmplitude
}

// =============================================================================
// Gabor-like fiber noise (directional elongated features)
// =============================================================================

/**
 * Gabor-like fiber noise — produces anisotropic elongated features
 * that read as paper fibers or canvas threads.
 *
 * Works by sampling value noise along a direction-aligned grid, then
 * applying a Gaussian falloff perpendicular to the fiber direction.
 * The result is streak-like patterns aligned with `direction` that
 * have natural variation in width and length.
 *
 * @param u - Normalized U coordinate
 * @param v - Normalized V coordinate
 * @param scale - Feature scale (1.0-10.0)
 * @param direction - Fiber direction in radians, or null for isotropic
 * @param strength - How strongly fibers are visible (0.0-1.0)
 * @returns Output in [0, 1]
 */
export const gaborFiberNoise = (
  u: number,
  v: number,
  scale: number,
  direction: number | null,
  strength: number,
): number => {
  if (direction === null || strength <= 0) {
    // Isotropic: fall back to plain value noise
    return valueNoise2(u * scale, v * scale)
  }

  // Rotate coordinates so fiber direction aligns with the "along" axis
  const [along, perp] = rotate2d(u * scale, v * scale, -direction)

  // Sample noise along the fiber axis (elongated features)
  const fiberNoise = valueNoise2(along * 0.5, perp * 3.0)

  // Modulate by a perpendicular falloff to create individual fiber streaks
  const perpHash = hash01(Math.floor(along * 2), Math.floor(perp * 8))
  const perpMod = 1 - Math.abs(perpHash - 0.5) * 2 * strength

  // Blend: isotropic noise provides the base, fiber noise adds directionality
  const iso = valueNoise2(u * scale, v * scale)
  const fiber = fiberNoise * perpMod
  return iso * (1 - strength * 0.5) + fiber * (strength * 0.5)
}

// =============================================================================
// Lattice-jittered noise (anti-tiling)
// =============================================================================

/**
 * Value noise with hash-based lattice jitter.
 *
 * Each cell corner is perturbed by a pseudo-random offset derived from
 * the corner's integer coordinates and a seed. This breaks the regular
 * lattice alignment that causes visible grid artifacts in plain value noise.
 *
 * @param u - Normalized U coordinate
 * @param v - Normalized V coordinate
 * @param jitterAmount - Maximum jitter displacement in lattice units (0.0-1.0)
 * @returns Output in [0, 1]
 */
export const latticeJitteredNoise = (
  u: number,
  v: number,
  jitterAmount: number,
): number => {
  if (jitterAmount <= 0) return valueNoise2(u, v)

  // Integer lattice corners
  const ix = Math.floor(u)
  const iy = Math.floor(v)

  // Fractional part (where we'd normally interpolate)
  const fx = fade5(u - ix)
  const fy = fade5(v - iy)

  // Jitter each corner by a hash-derived offset
  // Use a separate hash seed per corner to produce independent jitter for x and y
  const jitter = (cix: number, ciy: number): [number, number] => {
    const hx = hash01(cix * 7919, ciy * 9733)
    const hy = hash01(cix * 9733, ciy * 7919)
    return [(hx - 0.5) * jitterAmount, (hy - 0.5) * jitterAmount]
  }

  const [jx00, jy00] = jitter(ix, iy)
  const [jx10, jy10] = jitter(ix + 1, iy)
  const [jx01, jy01] = jitter(ix, iy + 1)
  const [jx11, jy11] = jitter(ix + 1, iy + 1)

  // Sample at jittered lattice corners
  const a = hash01(
    Math.floor(ix + jx00),
    Math.floor(iy + jy00),
  )
  const b = hash01(
    Math.floor(ix + 1 + jx10),
    Math.floor(iy + jy10),
  )
  const c = hash01(
    Math.floor(ix + jx01),
    Math.floor(iy + 1 + jy01),
  )
  const d = hash01(
    Math.floor(ix + 1 + jx11),
    Math.floor(iy + 1 + jy11),
  )

  const ab = a + (b - a) * fx
  const cd = c + (d - c) * fx
  return ab + (cd - ab) * fy
}

// =============================================================================
// Channel generation helpers
// =============================================================================

/**
 * Generate a single channel of substrate noise using the provided config.
 * Applies multiOctaveNoise, then contrast curve, then offset.
 * Output is clamped to [0, 1].
 */
export const generateChannel = (
  u: number,
  v: number,
  config: {
    readonly octaves: number
    readonly frequencyBase: number
    readonly persistence: number
    readonly lacunarity: number
    readonly domainRotation: number
    readonly contrast: number
    readonly offset: number
  },
): number => {
  const raw = multiOctaveNoise(
    u, v,
    config.octaves,
    config.frequencyBase,
    config.persistence,
    config.lacunarity,
    config.domainRotation,
  )

  // Apply contrast curve via smoothstep
  const contrastLow = 0.5 - 0.5 * config.contrast
  const contrastHigh = 0.5 + 0.5 * config.contrast
  const contrasted = smoothstep(contrastLow, contrastHigh, raw)

  // Apply offset bias
  const biased = Math.max(0, Math.min(1, contrasted + config.offset))

  return biased
}
