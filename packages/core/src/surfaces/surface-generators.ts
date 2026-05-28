/**
 * Phase 4 CPU surface generators — pure noise-utility + generator functions.
 *
 * Produces Float32Array RGBA pixel data for three built-in surface profiles.
 * No WebGL, no DOM dependencies. All generators are deterministic per seed.
 *
 * Channel encoding:
 *   R = height, G = absorbency, B = tooth, A = weave
 *
 * Noise stack: hashInt → valueNoise2D (bilinear) → fbm2D → domainWarped2D
 */

import type { SurfaceProfileId, SurfaceProfileMeta } from '../types/surface.js'
import { BUILT_IN_SURFACE_PROFILES } from '../types/surface.js'

// =============================================================================
// Seeded PRNG (Mulberry32)
// =============================================================================

/**
 * Create a deterministic seeded PRNG using Mulberry32.
 * Returns a function that produces values in [0, 1).
 */
export function createSeededRng(seed: number): () => number {
  let s = seed | 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// =============================================================================
// Interpolation utilities
// =============================================================================

/** Linear interpolation. */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/** Smoothstep: 3t² − 2t³. */
export function smoothstep(t: number): number {
  return t * t * (3 - 2 * t)
}

// =============================================================================
// Hash utilities for noise lattice
// =============================================================================

/**
 * Integer hash for 2D lattice coordinates. Returns an unsigned 32-bit int.
 */
function hashInt(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed) | 0
  h = ((h >> 16) ^ h) * 0x45d9f3b
  h = ((h >> 16) ^ h) * 0x45d9f3b
  h = (h >> 16) ^ h
  return h >>> 0
}

// =============================================================================
// Value noise
// =============================================================================

/**
 * 2D value noise — bilinear interpolation over integer lattice with smoothstep.
 * Uses hashInt for grid corners and lerp + smoothstep for interpolation.
 */
export function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy

  // Sample four grid corners
  const v00 = hashInt(ix, iy, seed) / 0xffffffff
  const v10 = hashInt(ix + 1, iy, seed) / 0xffffffff
  const v01 = hashInt(ix, iy + 1, seed) / 0xffffffff
  const v11 = hashInt(ix + 1, iy + 1, seed) / 0xffffffff

  const sx = smoothstep(fx)
  const sy = smoothstep(fy)

  return lerp(lerp(v00, v10, sx), lerp(v01, v11, sx), sy)
}

// =============================================================================
// Fractal Brownian Motion (FBM)
// =============================================================================

/**
 * Multi-octave Fractal Brownian Motion with jittered origins per octave.
 *
 * Gain: 0.5 per octave, lacunarity: 2.0.
 * Each octave origin is jittered by seed-dependent offsets.
 *
 * @param x - Coordinate
 * @param y - Coordinate
 * @param seed - Deterministic seed
 * @param octaves - Number of octaves (default 4)
 * @returns Value approximately in [0, 1]
 */
export function fbm2D(
  x: number,
  y: number,
  seed: number,
  octaves: number = 5,
): number {
  let value = 0
  let maxValue = 0
  let amplitude = 1.0
  let frequency = 1.0

  for (let i = 0; i < octaves; i++) {
    const offsetX = (i + 1) * 37.1
    const offsetY = (i + 1) * 73.3
    // Rotate every other octave by ~30 degrees to break lattice alignment
    const angle = (i & 1) * 0.52
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    const rx = x * frequency * c - y * frequency * s
    const ry = x * frequency * s + y * frequency * c
    value +=
      valueNoise2D(rx + offsetX, ry + offsetY, seed + i) *
      amplitude
    maxValue += amplitude
    amplitude *= 0.5
    frequency *= 2.0
  }

  return value / maxValue
}

// =============================================================================
// Domain warping
// =============================================================================

/**
 * Domain-warped FBM: sample fbm2D at coordinates warped by fbm2D itself.
 * Each warp axis uses a different seed offset, scaled by 0.5.
 */
export function domainWarped2D(x: number, y: number, seed: number): number {
  const dx = fbm2D(x, y, seed) - 0.5
  const dy = fbm2D(x, y, seed + 1) - 0.5
  return fbm2D(x + dx * 2.0, y + dy * 2.0, seed + 2)
}

// =============================================================================
// Clamp helper
// =============================================================================

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

// =============================================================================
// Smooth Drawing Paper generator
// =============================================================================

/**
 * Generate smooth paper surface — fine, uniform paper formation.
 *
 * - R (height): 0.05–0.20
 * - G (absorbency): 0.42–0.55
 * - B (tooth): 0.08–0.20
 * - A (weave): 0.075–0.15
 */
export function generateSmoothPaperSurface(
  width: number,
  height: number,
  seed: number,
): Float32Array {
  const data = new Float32Array(width * height * 4)
  const scale = Math.min(width, height)

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4
      const nx = x / scale
      const ny = y / scale

      data[idx] = clamp01(
        0.05 + domainWarped2D(nx * 29.6, ny * 29.6, seed) * 0.15,
      )
      data[idx + 1] = clamp01(
        0.42 + fbm2D(nx * 58.4, ny * 58.4, seed + 100) * 0.13,
      )
      data[idx + 2] = clamp01(
        0.08 + fbm2D(nx * 104.8, ny * 104.8, seed + 200) * 0.12,
      )
      data[idx + 3] = clamp01(
        0.075 + fbm2D(nx * 42.4, ny * 42.4, seed + 300) * 0.075,
      )
    }
  }

  return data
}

// =============================================================================
// Cold Press Watercolor Paper generator
// =============================================================================

/**
 * Generate cold press surface — irregular paper with visible fiber clumps.
 *
 * - R (height): 0.30–0.65
 * - G (absorbency): 0.50–0.75
 * - B (tooth): 0.30–0.60
 * - A (weave): 0.10–0.30
 */
export function generateColdPressSurface(
  width: number,
  height: number,
  seed: number,
): Float32Array {
  const data = new Float32Array(width * height * 4)
  const scale = Math.min(width, height)

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4
      const nx = x / scale
      const ny = y / scale

      data[idx] = clamp01(
        0.3 + domainWarped2D(nx * 29.6, ny * 29.6, seed) * 0.35,
      )
      data[idx + 1] = clamp01(
        0.5 + domainWarped2D(nx * 40.8, ny * 40.8, seed + 100) * 0.25,
      )
      data[idx + 2] = clamp01(
        0.3 + fbm2D(nx * 34.4, ny * 34.4, seed + 200) * 0.3,
      )
      data[idx + 3] = clamp01(
        0.1 + fbm2D(nx * 40.0, ny * 40.0, seed + 300) * 0.2,
      )
    }
  }

  return data
}

// =============================================================================
// Fine Canvas generator
// =============================================================================

/**
 * Generate fine canvas surface with directional weave character.
 *
 * - R (height): 0.20–0.45 — thread relief
 * - G (absorbency): 0.25–0.40 — lower than paper
 * - B (tooth): 0.50–0.75 — high mechanical grip
 * - A (weave): 0.50–0.85 — strong directional signal
 *
 * Weave uses a jittered thread grid blended with fiber breakup noise.
 * NOT a hard checkerboard. Thread spacing jittered ±15%, per-thread
 * amplitude variation, fiber breakup noise at 50% overlay.
 */
export function generateFineCanvasSurface(
  width: number,
  height: number,
  seed: number,
): Float32Array {
  const data = new Float32Array(width * height * 4)
  const scale = Math.min(width, height)
  const basePeriod = 150

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4
      const nx = x / scale
      const ny = y / scale

      // --- Weave grid ---
      const threadX = x / basePeriod
      const threadY = y / basePeriod
      const tx = Math.floor(threadX)
      const ty = Math.floor(threadY)

      // Jittered thread period (±15%)
      const jitterX =
        (hashInt(tx, 0, seed) / 0xffffffff - 0.5) * 0.3
      const jitterY =
        (hashInt(0, ty, seed) / 0xffffffff - 0.5) * 0.3
      const periodX = basePeriod * (1 + jitterX)
      const periodY = basePeriod * (1 + jitterY)

      // Per-thread amplitude
      const ampX =
        0.5 + (hashInt(tx, 0, seed + 100) / 0xffffffff) * 0.5
      const ampY =
        0.5 + (hashInt(0, ty, seed + 100) / 0xffffffff) * 0.5

      // Cosine signals along each direction
      const localX = x - tx * basePeriod
      const localY = y - ty * basePeriod
      const warpSig =
        ampX * 0.5 * (1 + Math.cos((localX / periodX) * 2 * Math.PI))
      const weftSig =
        ampY * 0.5 * (1 + Math.cos((localY / periodY) * 2 * Math.PI))

      // Over-under blend: alternating which thread is on top
      const overUnder = (tx + ty) % 2 === 0
      const weaveSignal = overUnder
        ? Math.max(warpSig, weftSig * 0.6)
        : Math.max(weftSig, warpSig * 0.6)

      const weaveDirectional =
        (warpSig + weftSig) * 0.5 + (warpSig - weftSig) * 0.3

      // Fiber breakup noise at 50% overlay
      const breakup = fbm2D(nx * 8, ny * 8, seed + 9999, 3)
      const breakupBlend = 0.5 + 0.5 * breakup

      // --- Channel assembly ---
      data[idx] = clamp01(0.2 + weaveSignal * 0.25)
      data[idx + 1] = clamp01(
        0.25 + fbm2D(nx * 0.5, ny * 0.5, seed + 100) * 0.15,
      )
      data[idx + 2] = clamp01(
        0.5 + domainWarped2D(nx * 4.3, ny * 4.3, seed + 200) * 0.25,
      )
      data[idx + 3] = clamp01(0.5 + weaveDirectional * 0.35 * breakupBlend)
    }
  }

  return data
}

// =============================================================================
// Factory & lookup
// =============================================================================

/**
 * Look up metadata for a built-in surface profile.
 */
export function getSurfaceProfileMeta(
  profileId: SurfaceProfileId,
): SurfaceProfileMeta | undefined {
  return BUILT_IN_SURFACE_PROFILES.find((p) => p.id === profileId)
}

/**
 * Create a procedural surface source for a built-in profile.
 *
 * @param profileId - One of the built-in surface profile ids
 * @param width - Output width in pixels
 * @param height - Output height in pixels
 * @param seed - Optional deterministic seed (defaults to hash of profileId)
 * @returns A SurfaceSource with kind 'procedural'
 */
export function createBuiltInSurfaceSource(
  profileId: SurfaceProfileId,
  width: number,
  height: number,
  seed?: number,
): {
  kind: 'procedural'
  generator: (w: number, h: number, s: number) => Float32Array
  width: number
  height: number
} {
  // Default seed from profileId string hash
  const effectiveSeed =
    seed ??
    ((): number => {
      let h = 0
      for (let i = 0; i < profileId.length; i++) {
        h = ((h << 5) - h + profileId.charCodeAt(i)) | 0
      }
      return h >>> 0
    })()

  const s = effectiveSeed

  let generator: (w: number, h: number, s: number) => Float32Array

  switch (profileId) {
    case 'smooth-paper':
      generator = generateSmoothPaperSurface
      break
    case 'cold-press-paper':
      generator = generateColdPressSurface
      break
    case 'fine-canvas':
      generator = generateFineCanvasSurface
      break
    default: {
      const _exhaustive: never = profileId
      throw new Error(`Unknown surface profile: ${_exhaustive}`)
    }
  }

  return { kind: 'procedural', generator, width, height }
}
