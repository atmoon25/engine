/**
 * Engine-side Surface Registry — tracks which surface/substrate textures
 * have been registered by the host.
 *
 * Unlike the renderer-side SurfaceTextureStore (which holds GPU textures),
 * this registry stores metadata and, for procedural surfaces, the raw
 * generated pixel data for context-loss recovery.
 *
 * The registry is used by the stroke gate (to decide whether a requested
 * surfaceId is valid) and by param resolvers (to detect channel encoding).
 */

import type {
  SurfaceChannelEncoding,
  SurfaceId,
  SurfaceProceduralGenerator,
  SurfaceSource,
} from '../types/surface.js'

// =============================================================================
// Registration metadata
// =============================================================================

export type SurfaceRegistration = {
  readonly id: SurfaceId
  readonly encoding: SurfaceChannelEncoding
  /** Whether this was registered as procedural (vs. RGBA/image). */
  readonly procedural: boolean
  readonly width: number
  readonly height: number
}

// =============================================================================
// Registry
// =============================================================================

/**
 * Default tile size for procedural surface generation.
 */
export const SURFACE_PROCEDURAL_TILE = 256

/**
 * Small seeded PRNG — xorshift32, deterministic per seed.
 */
const makeRng = (seed: number): () => number => {
  let s = seed >>> 0
  return () => {
    s ^= s << 13; s >>>= 0
    s ^= s >>> 17
    s ^= s << 5; s >>>= 0
    return s / 0xffffffff
  }
}

/**
 * Detect whether all four channels are identical (legacy height-map).
 */
const detectEncoding = (
  pixels: Float32Array,
  w: number,
  h: number,
): SurfaceChannelEncoding => {
  if (w === 0 || h === 0) return 'legacy-height'
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4
      const r = pixels[idx]!
      const g = pixels[idx + 1]!
      const b = pixels[idx + 2]!
      const a = pixels[idx + 3]!
      if (g !== r || b !== r || a !== r) {
        return 'full-physical'
      }
    }
  }
  return 'legacy-height'
}

export class SurfaceRegistry {
  private readonly _surfaces = new Map<SurfaceId, SurfaceRegistration>()
  /** Cached Float32Array pixel data for procedural surfaces (context-loss recovery). */
  private readonly _proceduralData = new Map<SurfaceId, Float32Array>()

  /**
   * Track which surfaceIds exist (for the stroke gate).
   * Updated automatically on register/release.
   */
  private _ids = new Set<SurfaceId>()

  /** Read-only view of registered surface ids. */
  get ids(): ReadonlySet<SurfaceId> {
    return this._ids
  }

  /**
   * Register a surface texture.
   *
   * For procedural sources, generates pixel data immediately and caches it
   * for context-loss recovery. For RGBA/image sources, stores metadata only;
   * the actual pixel upload is handled by the renderer.
   *
   * @param id - Unique surface identifier
   * @param source - Surface texture source
   * @param encodingOverride - Optional override for channel encoding detection
   * @returns The registration metadata
   */
  register(
    id: SurfaceId,
    source: SurfaceSource,
    encodingOverride?: SurfaceChannelEncoding,
  ): SurfaceRegistration {
    let procedural = false
    let width: number
    let height: number
    let encoding: SurfaceChannelEncoding
    let pixels: Float32Array | undefined

    switch (source.kind) {
      case 'procedural': {
        procedural = true
        width = source.width
        height = source.height
        if (width <= 0 || height <= 0) {
          width = SURFACE_PROCEDURAL_TILE
          height = SURFACE_PROCEDURAL_TILE
        }
        // Generate pixel data
        pixels = source.generator(width, height, this.hashSeed(id))
        encoding = encodingOverride ?? detectEncoding(pixels, width, height)
        this._proceduralData.set(id, pixels)
        break
      }
      case 'rgba': {
        width = source.width
        height = source.height
        // Convert Uint8Array to Float32Array for encoding detection
        const floatPixels = new Float32Array(width * height * 4)
        for (let i = 0; i < width * height * 4; i++) {
          floatPixels[i] = source.pixels[i]! / 255
        }
        encoding = encodingOverride ?? detectEncoding(floatPixels, width, height)
        break
      }
      case 'image-bitmap': {
        width = source.bitmap.width
        height = source.bitmap.height
        // Can't detect encoding from ImageBitmap without readback;
        // assume legacy-height for backward compatibility.
        encoding = encodingOverride ?? 'legacy-height'
        break
      }
      case 'image-data': {
        width = source.data.width
        height = source.data.height
        // Convert ImageData to Float32Array for encoding detection
        const d = source.data.data
        const floatPixels = new Float32Array(width * height * 4)
        for (let i = 0; i < width * height * 4; i++) {
          floatPixels[i] = d[i]! / 255
        }
        encoding = encodingOverride ?? detectEncoding(floatPixels, width, height)
        break
      }
    }

    const registration: SurfaceRegistration = {
      id,
      encoding,
      procedural,
      width,
      height,
    }

    // Clear stale procedural data on overwrite (only for non-procedural sources
    // to avoid deleting what we just set for procedural sources)
    if (!procedural) {
      this._proceduralData.delete(id)
    }
    this._surfaces.set(id, registration)
    this._ids = new Set(this._surfaces.keys())
    return registration
  }

  /**
   * Remove a registered surface.
   */
  release(id: SurfaceId): void {
    this._surfaces.delete(id)
    this._proceduralData.delete(id)
    this._ids = new Set(this._surfaces.keys())
  }

  /**
   * Look up a registered surface by id.
   */
  get(id: SurfaceId): SurfaceRegistration | null {
    return this._surfaces.get(id) ?? null
  }

  /**
   * Check whether a surface id is registered.
   */
  has(id: SurfaceId): boolean {
    return this._surfaces.has(id)
  }

  /**
   * List all registered surfaces.
   */
  list(): readonly SurfaceRegistration[] {
    return Array.from(this._surfaces.values())
  }

  /**
   * Get cached procedural pixel data (for context-loss recovery or CPU-side
   * surface sampling). Returns null for non-procedural surfaces or unknown ids.
   */
  getProceduralData(id: SurfaceId): Float32Array | null {
    return this._proceduralData.get(id) ?? null
  }

  /**
   * Remove all registered surfaces.
   */
  clear(): void {
    this._surfaces.clear()
    this._proceduralData.clear()
    this._ids = new Set()
  }

  /**
   * Deterministic seed hash from a string id.
   */
  private hashSeed(id: string): number {
    let hash = 0
    for (let i = 0; i < id.length; i++) {
      const char = id.charCodeAt(i)
      hash = ((hash << 5) - hash + char) | 0
    }
    return hash >>> 0
  }
}

/**
 * Detect encoding from raw Float32Array pixel data (utility, exported for
 * use by procedural surface generators that want to introspect their output).
 */
export { detectEncoding as detectSurfaceEncoding }
