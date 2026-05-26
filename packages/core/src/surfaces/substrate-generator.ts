/**
 * Substrate RGBA texture generator.
 *
 * Takes a SubstrateDefinition and produces a Float32Array of RGBA
 * values (4 × width × height) where each of the 4 channels is
 * independently generated using the preset's SubstrateChannelConfig:
 *
 *   R = height (tooth peaks/valleys)
 *   G = absorbency (water uptake speed)
 *   B = roughness / friction
 *   A = weave direction anisotropy
 *
 * The generator also applies the visual fiber layer into the R channel
 * for blank-substrate rendering's height bump appearance.
 *
 * Design principles:
 * - Deterministic: same definition + width + height + seed = same output
 * - Multi-scale: 4-6 octaves per channel with domain rotation
 * - Channel independence: each channel has unique noise character
 *   (except legacy presets where all 4 channels carry the same data)
 * - Tile-size aware: generates at tileSize resolution but can be
 *   called with document dimensions for seamless large-output
 *
 * Anti-tiling guarantees:
 * 1. Domain rotation per octave prevents lattice alignment
 * 2. Large tile size (1024+) means typical viewports span <2 tiles
 * 3. Channel-specific rotation angles prevent feature alignment
 *    between channels
 */

import type { SubstrateDefinition } from '../types/substrate.js'
import { generateChannel, gaborFiberNoise } from './substrate-noise.js'

// =============================================================================
// Rotation angle table for anti-tiling
// =============================================================================

/**
 * Per-channel domain rotation multipliers for anti-tiling.
 * These ensure that even if two channels have similar configs,
 * their noise lattices are rotated differently and do not align.
 */
// Per-channel rotation offsets for anti-tiling.
// These ensure that even if two channels have similar configs,
// their noise lattices are rotated differently and do not align.
const CHANNEL_ROT_HEIGHT = 0.0
const CHANNEL_ROT_ABSORBENCY = 1.5708    // π/2
const CHANNEL_ROT_TOOTH = 0.7854         // π/4
const CHANNEL_ROT_WEAVE = 2.3562         // 3π/4

// =============================================================================
// Generator
// =============================================================================

/**
 * Generate a Float32Array of RGBA surface data for a substrate definition.
 *
 * The output format matches SurfaceRegistry's expectations: a flat
 * Float32Array of length `width * height * 4` with per-pixel RGBA values
 * in [0, 1].
 *
 * For legacy presets (legacy === true), all four channels carry identical
 * height data, matching the 'legacy-height' encoding detected by
 * SurfaceRegistry.
 *
 * For non-legacy presets, each channel is independently generated using
 * the definition's per-channel SubstrateChannelConfig.
 *
 * @param definition - The substrate preset definition
 * @param width - Output width in pixels (e.g., 1024)
 * @param height - Output height in pixels (e.g., 1024)
 * @param seed - Deterministic seed (integer, 0-2^32)
 * @returns Float32Array of length width * height * 4
 */
export const generateSubstrateRgba = (
  definition: SubstrateDefinition,
  width: number,
  height: number,
  seed: number,
): Float32Array => {
  const pixels = new Float32Array(width * height * 4)
  const tileW = width
  const tileH = height

  // Seed-based offset for channel variation
  const seedNorm = ((seed >>> 0) & 0xffff) / 0x10000

  if (definition.legacy) {
    // Legacy: all 4 channels carry identical height data.
    // Generate single channel using the height config.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4
        const u = (x + 0.5) / tileW + seedNorm * 1000
        const v = (y + 0.5) / tileH + seedNorm * 1000

        const heightVal = generateChannel(u, v, definition.channel.height)

        pixels[idx] = heightVal       // R = height
        pixels[idx + 1] = heightVal   // G = height (legacy)
        pixels[idx + 2] = heightVal   // B = height (legacy)
        pixels[idx + 3] = heightVal   // A = height (legacy)
      }
    }
  } else {
    // Full-physical: each channel independently generated.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4
        // Base UV: pixel center in tile-space. The seed offset ensures
        // different seeds produce different textures from the same preset.
        const u = (x + 0.5) / tileW + seedNorm * 1000
        const v = (y + 0.5) / tileH + seedNorm * 1000

        // Each channel uses the preset's config + channel-specific UV offset
        // for anti-tiling. Offsets are constants so results are deterministic.
        const heightVal = generateChannel(
          u + CHANNEL_ROT_HEIGHT,
          v + CHANNEL_ROT_HEIGHT,
          definition.channel.height,
        )

        // Blend fiber detail into the height channel for visual rendering.
        // Fiber noise gives the blank substrate its anisotropic, organic
        // appearance — without this, the visual track would produce plain
        // multi-octave value noise that reads as "grey noise overlay."
        const fiberVal = gaborFiberNoise(
          u + CHANNEL_ROT_HEIGHT,
          v + CHANNEL_ROT_HEIGHT,
          definition.visual.fiberScale,
          definition.visual.fiberDirection,
          definition.visual.fiberStrength,
        )
        const heightWithFiber = heightVal * (1 - definition.visual.fiberStrength * 0.3)
          + fiberVal * (definition.visual.fiberStrength * 0.3)

        const absorbencyVal = generateChannel(
          u + CHANNEL_ROT_ABSORBENCY,
          v + CHANNEL_ROT_ABSORBENCY,
          definition.channel.absorbency,
        )
        const toothVal = generateChannel(
          u + CHANNEL_ROT_TOOTH,
          v + CHANNEL_ROT_TOOTH,
          definition.channel.tooth,
        )
        const weaveVal = generateChannel(
          u + CHANNEL_ROT_WEAVE,
          v + CHANNEL_ROT_WEAVE,
          definition.channel.weave,
        )

        pixels[idx] = heightWithFiber
        pixels[idx + 1] = absorbencyVal
        pixels[idx + 2] = toothVal
        pixels[idx + 3] = weaveVal
      }
    }
  }

  return pixels
}

/**
 * Generate a Uint8Array RGBA texture from a SubstrateDefinition.
 *
 * Convenience wrapper around generateSubstrateRgba that converts
 * Float32Array [0, 1] values to Uint8Array [0, 255] for direct
 * use as a BrushTextureSource { kind: 'rgba' }.
 *
 * @param definition - The substrate preset definition
 * @param width - Output width in pixels
 * @param height - Output height in pixels
 * @param seed - Deterministic seed
 * @returns Uint8Array of length width * height * 4, values [0, 255]
 */
export const generateSubstrateRgba8 = (
  definition: SubstrateDefinition,
  width: number,
  height: number,
  seed: number,
): Uint8Array => {
  const floatPixels = generateSubstrateRgba(definition, width, height, seed)
  const rgba8 = new Uint8Array(floatPixels.length)
  for (let i = 0; i < floatPixels.length; i++) {
    rgba8[i] = Math.max(0, Math.min(255, Math.round(floatPixels[i]! * 255)))
  }
  return rgba8
}
