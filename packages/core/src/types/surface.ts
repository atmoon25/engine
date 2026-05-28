/**
 * Material Surface/Substrate types — cross-medium surface registry types.
 *
 * This file defines three related but distinct concepts (see
 * docs/material-engine/substrate-v2-design.md for full design):
 *
 * 1. LEGACY WATERCOLOR PAPER (active): paperId / registerPaperTexture /
 *    PaperTextureStore. Height-only encoding ("legacy-height"). Drives wet
 *    shader sampling. Protected from changes until Phase 7.
 *
 * 2. FUTURE DOCUMENT SUBSTRATE (design): surfaceId / SubstrateDefinition /
 *    SubstrateSampler. Four independent channels (height, absorbency,
 *    tooth, weave). Hybrid asset+procedural strategy. Not yet implemented.
 *
 * 3. SHARED SURFACE PRIMITIVES (plumbing, PR 107): SurfaceRegistry,
 *    SurfaceSource, SurfaceChannelEncoding, SurfaceLayerParams. Metadata
 *    only — no runtime visual effects in Phase 2. SurfaceLayerParams is a
 *    planned shared layer-scope shape for future phases; no material family
 *    is required to store it today, and it remains inert until explicit
 *    phases wire it. surfaceId is not in WET_PARAM_SWITCH_KEYS.
 *
 * Channel encoding (existing):
 *   R = height field (micro-peak/valley)
 *   G = absorbency (0=sealed, 1=blotter)
 *   B = tooth (mechanical grip/friction)
 *   A = weave (directional anisotropy)
 *
 * Legacy watercolor paper textures pack height identically into all four
 * channels and are detected as "legacy height-maps" at register time.
 *
 * Every material family stores a SurfaceLayerParams in its layer-scope
 * materialParams to reference the surface.
 */

import type { BrushTextureSource } from './renderer.js'

// =============================================================================
// Identifiers
// =============================================================================

/**
 * Unique identifier for a registered surface/substrate texture.
 * The sentinel {@link SURFACE_ID_NONE} disables surface sampling entirely.
 */
export type SurfaceId = string

/** Sentinel surface id that disables surface-texture sampling. */
export const SURFACE_ID_NONE = 'none' as const

// =============================================================================
// Source types
// =============================================================================

/**
 * A procedural surface generator. Returns a flat Float32Array of RGBA
 * values (4 × width × height) that the registry converts to a GPU texture.
 * `seed` is supplied by the registry so generators are deterministic
 * per registration call.
 */
export type SurfaceProceduralGenerator = (
  width: number,
  height: number,
  seed: number,
) => Float32Array

/**
 * Surface texture source — either pre-decoded RGBA pixels (like
 * {@link BrushTextureSource}) or a procedural generator function.
 *
 * Mirrors `BrushTextureSource` to reuse the same upload machinery but adds
 * a `procedural` discriminant for CPU-generated surfaces that do not have
 * pre-existing pixel data.
 */
export type SurfaceSource =
  | { readonly kind: 'rgba'; readonly width: number; readonly height: number; readonly pixels: Uint8Array }
  | { readonly kind: 'image-bitmap'; readonly bitmap: ImageBitmap }
  | { readonly kind: 'image-data'; readonly data: ImageData }
  | { readonly kind: 'procedural'; readonly generator: SurfaceProceduralGenerator; readonly width: number; readonly height: number }

// =============================================================================
// Channel encoding
// =============================================================================

/**
 * Whether a surface texture encodes all four channels independently
 * (`full-physical`) or repeats the R channel across G/B/A (`legacy-height`).
 *
 * Legacy height-maps are backward-compatible watercolor paper textures;
 * full-physical surfaces carry per-pixel absorbency, tooth, and weave.
 */
export type SurfaceChannelEncoding = 'legacy-height' | 'full-physical'

// =============================================================================
// Surface channels
// =============================================================================

/** The four RGBA channels a surface texture can carry. */
export type SurfaceChannel = 'height' | 'absorbency' | 'tooth' | 'weave'

// =============================================================================
// Layer-scope surface params
// =============================================================================

/**
 * Layer-scope surface parameters — shared by all material families.
 * Every `MaterialFamily` layer stores this in its `materialParams`.
 */
export type SurfaceLayerParams = {
  /** The registered surface id. {@link SURFACE_ID_NONE} = no surface sampling. */
  readonly surfaceId: SurfaceId
  /**
   * Document-coordinate scale of the surface texture.
   * 1.0 = one texture tile covers the same physical span as the texture's
   * native pixel dimensions. Larger = finer grain (texture repeats more).
   */
  readonly surfaceScale: number
  /**
   * Surface strength / intensity multiplier.
   * Acts as a global multiplier on how strongly the surface affects
   * the material. 1.0 = full effect, 0 = no surface influence.
   */
  readonly surfaceStrength: number
  /**
   * Global surface rotation in radians (for canvas weave alignment, etc.).
   */
  readonly surfaceRotation: number
}
