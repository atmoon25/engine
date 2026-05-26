import { describe, expect, it } from 'vitest'
import {
  generateSubstrateRgba,
  generateSubstrateRgba8,
} from '../../src/surfaces/substrate-generator.js'
import { SMOOTH_DRAWING_PRESET, SKETCHBOOK_PRESET } from '../../src/surfaces/substrate-presets.js'
import { BUILTIN_SUBSTRATE_PRESETS } from '../../src/surfaces/substrate-presets.js'
import type { SubstrateDefinition } from '../../src/types/substrate.js'

const SIZE = 16
const SEED = 42

describe('generateSubstrateRgba', () => {
  const rgba = generateSubstrateRgba(SKETCHBOOK_PRESET, SIZE, SIZE, SEED)

  it('returns Float32Array of correct length (width * height * 4)', () => {
    expect(rgba).toBeInstanceOf(Float32Array)
    expect(rgba.length).toBe(SIZE * SIZE * 4)
  })

  it('all values are in [0, 1]', () => {
    for (let i = 0; i < rgba.length; i++) {
      expect(rgba[i]).toBeGreaterThanOrEqual(0)
      expect(rgba[i]).toBeLessThanOrEqual(1)
    }
  })

  it('is deterministic (same def + same seed = byte-identical output)', () => {
    const a = generateSubstrateRgba(SKETCHBOOK_PRESET, SIZE, SIZE, SEED)
    const b = generateSubstrateRgba(SKETCHBOOK_PRESET, SIZE, SIZE, SEED)
    expect(a).toEqual(b)
  })

  it('different seeds produce different output', () => {
    const a = generateSubstrateRgba(SKETCHBOOK_PRESET, SIZE, SIZE, 42)
    const b = generateSubstrateRgba(SKETCHBOOK_PRESET, SIZE, SIZE, 999)
    expect(a).not.toEqual(b)
  })

  it('different presets produce different output', () => {
    const a = generateSubstrateRgba(SKETCHBOOK_PRESET, SIZE, SIZE, SEED)
    const b = generateSubstrateRgba(SMOOTH_DRAWING_PRESET, SIZE, SIZE, SEED)
    expect(a).not.toEqual(b)
  })

  it('different sizes produce different output arrays', () => {
    const small = generateSubstrateRgba(SKETCHBOOK_PRESET, 4, 4, SEED)
    const large = generateSubstrateRgba(SKETCHBOOK_PRESET, 8, 8, SEED)
    expect(small.length).toBe(4 * 4 * 4)
    expect(large.length).toBe(8 * 8 * 4)
    expect(small).not.toEqual(large)
  })
})

describe('generateSubstrateRgba — non-legacy preset channel independence', () => {
  it('for non-legacy preset: R, G, B, A channels are not all identical at sampled points', () => {
    const rgba = generateSubstrateRgba(SKETCHBOOK_PRESET, SIZE, SIZE, SEED)

    // Sample a few pixel positions and check that at least one pixel
    // has channels that differ (non-legacy encoding).
    let foundNonUniform = false
    for (let y = 0; y < SIZE && !foundNonUniform; y++) {
      for (let x = 0; x < SIZE && !foundNonUniform; x++) {
        const idx = (y * SIZE + x) * 4
        const r = rgba[idx]!
        const g = rgba[idx + 1]!
        const b = rgba[idx + 2]!
        const a = rgba[idx + 3]!
        if (r !== g || r !== b || r !== a) {
          foundNonUniform = true
        }
      }
    }
    expect(foundNonUniform).toBe(true)
  })
})

describe('generateSubstrateRgba — legacy preset channel identity', () => {
  it('for legacy preset: all 4 channels carry identical values', () => {
    const rgba = generateSubstrateRgba(SMOOTH_DRAWING_PRESET, SIZE, SIZE, SEED)

    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const idx = (y * SIZE + x) * 4
        const r = rgba[idx]!
        const g = rgba[idx + 1]!
        const b = rgba[idx + 2]!
        const a = rgba[idx + 3]!
        expect(g).toBe(r)
        expect(b).toBe(r)
        expect(a).toBe(r)
      }
    }
  })

  it('different seeds still produce identical channels for legacy preset', () => {
    const rgbaA = generateSubstrateRgba(SMOOTH_DRAWING_PRESET, SIZE, SIZE, 42)
    const rgbaB = generateSubstrateRgba(SMOOTH_DRAWING_PRESET, SIZE, SIZE, 999)

    // Each pixel should still have G=B=A=R within each output
    for (const rgba of [rgbaA, rgbaB]) {
      for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
          const idx = (y * SIZE + x) * 4
          expect(rgba[idx + 1]).toBe(rgba[idx]!)
          expect(rgba[idx + 2]).toBe(rgba[idx]!)
          expect(rgba[idx + 3]).toBe(rgba[idx]!)
        }
      }
    }
    // But the two outputs should differ from each other
    expect(rgbaA).not.toEqual(rgbaB)
  })
})

describe('generateSubstrateRgba — all built-in presets', () => {
  it('every built-in preset produces valid output', () => {
    for (const preset of BUILTIN_SUBSTRATE_PRESETS) {
      const rgba = generateSubstrateRgba(preset, 8, 8, 123)
      expect(rgba.length).toBe(8 * 8 * 4)
      for (let i = 0; i < rgba.length; i++) {
        expect(rgba[i]).toBeGreaterThanOrEqual(0)
        expect(rgba[i]).toBeLessThanOrEqual(1)
      }
    }
  })
})

describe('generateSubstrateRgba8', () => {
  const rgba8 = generateSubstrateRgba8(SKETCHBOOK_PRESET, SIZE, SIZE, SEED)

  it('returns Uint8Array of correct length', () => {
    expect(rgba8).toBeInstanceOf(Uint8Array)
    expect(rgba8.length).toBe(SIZE * SIZE * 4)
  })

  it('all values are in [0, 255]', () => {
    for (let i = 0; i < rgba8.length; i++) {
      expect(rgba8[i]).toBeGreaterThanOrEqual(0)
      expect(rgba8[i]).toBeLessThanOrEqual(255)
    }
  })

  it('is deterministic', () => {
    const a = generateSubstrateRgba8(SKETCHBOOK_PRESET, SIZE, SIZE, SEED)
    const b = generateSubstrateRgba8(SKETCHBOOK_PRESET, SIZE, SIZE, SEED)
    expect(a).toEqual(b)
  })

  it('different seeds produce different output', () => {
    const a = generateSubstrateRgba8(SKETCHBOOK_PRESET, SIZE, SIZE, 42)
    const b = generateSubstrateRgba8(SKETCHBOOK_PRESET, SIZE, SIZE, 999)
    expect(a).not.toEqual(b)
  })

  it('conversion matches float * 255 rounding', () => {
    const float = generateSubstrateRgba(SKETCHBOOK_PRESET, 4, 4, SEED)
    const byte = generateSubstrateRgba8(SKETCHBOOK_PRESET, 4, 4, SEED)
    expect(byte.length).toBe(float.length)
    for (let i = 0; i < float.length; i++) {
      const expected = Math.max(0, Math.min(255, Math.round(float[i]! * 255)))
      expect(byte[i]).toBe(expected)
    }
  })

  it('for legacy preset, all 4 channels are identical in the byte output', () => {
    const rgba8 = generateSubstrateRgba8(SMOOTH_DRAWING_PRESET, SIZE, SIZE, SEED)
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const idx = (y * SIZE + x) * 4
        expect(rgba8[idx + 1]).toBe(rgba8[idx]!)
        expect(rgba8[idx + 2]).toBe(rgba8[idx]!)
        expect(rgba8[idx + 3]).toBe(rgba8[idx]!)
      }
    }
  })
})
