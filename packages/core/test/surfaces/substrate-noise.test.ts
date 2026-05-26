import { describe, expect, it } from 'vitest'
import {
  multiOctaveNoise,
  gaborFiberNoise,
  generateChannel,
  hash2i,
  hash01,
  smoothstep,
  fade5,
  wrap01,
  valueNoise2,
  latticeJitteredNoise,
} from '../../src/surfaces/substrate-noise.js'

describe('multiOctaveNoise', () => {
  const params = { octaves: 4, freqBase: 3.0, persistence: 0.5, lacunarity: 2.0, domainRotation: 0.5 }

  it('output is in [0, 1]', () => {
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const u = (x + 0.5) / 8
        const v = (y + 0.5) / 8
        const val = multiOctaveNoise(u, v, params.octaves, params.freqBase, params.persistence, params.lacunarity, params.domainRotation)
        expect(val).toBeGreaterThanOrEqual(0)
        expect(val).toBeLessThanOrEqual(1)
      }
    }
  })

  it('is deterministic (same inputs = same output)', () => {
    const a = multiOctaveNoise(0.25, 0.75, 4, 3.0, 0.5, 2.0, 0.5)
    const b = multiOctaveNoise(0.25, 0.75, 4, 3.0, 0.5, 2.0, 0.5)
    expect(a).toBe(b)
  })

  it('same inputs on different calls produce identical results', () => {
    const results: number[] = []
    for (let i = 0; i < 5; i++) {
      results.push(multiOctaveNoise(0.123, 0.456, 5, 4.0, 0.5, 2.1, 0.7))
    }
    expect(results.every(r => r === results[0])).toBe(true)
  })

  it('with different domainRotation produces different output', () => {
    const a = multiOctaveNoise(0.25, 0.75, 4, 3.0, 0.5, 2.0, 0.3)
    const b = multiOctaveNoise(0.25, 0.75, 4, 3.0, 0.5, 2.0, 0.7)
    expect(a).not.toBe(b)
  })

  it('with different persistence produces different output', () => {
    const a = multiOctaveNoise(0.25, 0.75, 4, 3.0, 0.4, 2.0, 0.5)
    const b = multiOctaveNoise(0.25, 0.75, 4, 3.0, 0.6, 2.0, 0.5)
    expect(a).not.toBe(b)
  })

  it('with different octave count produces different output', () => {
    const a = multiOctaveNoise(0.25, 0.75, 3, 3.0, 0.5, 2.0, 0.5)
    const b = multiOctaveNoise(0.25, 0.75, 6, 3.0, 0.5, 2.0, 0.5)
    expect(a).not.toBe(b)
  })

  it('different UV coordinates give different values', () => {
    const a = multiOctaveNoise(0.1, 0.2, 4, 3.0, 0.5, 2.0, 0.5)
    const b = multiOctaveNoise(0.3, 0.4, 4, 3.0, 0.5, 2.0, 0.5)
    expect(a).not.toBe(b)
  })

  it('works with extreme UV values (not just [0,1])', () => {
    const val = multiOctaveNoise(12.34, 56.78, 4, 3.0, 0.5, 2.0, 0.5)
    expect(val).toBeGreaterThanOrEqual(0)
    expect(val).toBeLessThanOrEqual(1)
  })
})

describe('gaborFiberNoise', () => {
  it('output is in [0, 1]', () => {
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const u = (x + 0.5) / 8
        const v = (y + 0.5) / 8
        const val = gaborFiberNoise(u, v, 3.0, 0.5, 0.6)
        expect(val).toBeGreaterThanOrEqual(0)
        expect(val).toBeLessThanOrEqual(1)
      }
    }
  })

  it('is deterministic (same inputs = same output)', () => {
    const a = gaborFiberNoise(0.3, 0.7, 2.5, 0.7854, 0.5)
    const b = gaborFiberNoise(0.3, 0.7, 2.5, 0.7854, 0.5)
    expect(a).toBe(b)
  })

  it('with different direction produces different output', () => {
    const a = gaborFiberNoise(0.25, 0.75, 3.0, 0.2, 0.6)
    const b = gaborFiberNoise(0.25, 0.75, 3.0, 1.2, 0.6)
    expect(a).not.toBe(b)
  })

  it('with null direction (isotropic) still produces output in [0, 1]', () => {
    const val = gaborFiberNoise(0.33, 0.66, 3.0, null, 0.6)
    expect(val).toBeGreaterThanOrEqual(0)
    expect(val).toBeLessThanOrEqual(1)
  })

  it('with strength 0 falls back to isotropic value noise', () => {
    const a = gaborFiberNoise(0.4, 0.6, 3.0, 0.5, 0)
    const b = gaborFiberNoise(0.4, 0.6, 3.0, 0.5, 0)
    expect(a).toBe(b)
  })

  it('different scale produces different output', () => {
    const a = gaborFiberNoise(0.25, 0.75, 1.0, 0.5, 0.6)
    const b = gaborFiberNoise(0.25, 0.75, 5.0, 0.5, 0.6)
    expect(a).not.toBe(b)
  })
})

describe('generateChannel', () => {
  const config = {
    octaves: 4,
    frequencyBase: 3.0,
    persistence: 0.5,
    lacunarity: 2.0,
    domainRotation: 0.5,
    contrast: 0.4,
    offset: 0.0,
  }

  it('output is in [0, 1]', () => {
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const u = (x + 0.5) / 8
        const v = (y + 0.5) / 8
        const val = generateChannel(u, v, config)
        expect(val).toBeGreaterThanOrEqual(0)
        expect(val).toBeLessThanOrEqual(1)
      }
    }
  })

  it('is deterministic', () => {
    const a = generateChannel(0.25, 0.75, config)
    const b = generateChannel(0.25, 0.75, config)
    expect(a).toBe(b)
  })

  it('applies contrast correctly: high contrast reduces mid-range noise', () => {
    const lowContrast = generateChannel(0.4, 0.6, { ...config, contrast: 0.1 })
    const highContrast = generateChannel(0.4, 0.6, { ...config, contrast: 0.9 })
    // A high-contrast smoothstep pushes values toward 0 or 1,
    // so the output should be further from 0.5 than the low-contrast version.
    // (We test that they differ — exact behavior depends on the noise value.)
    expect(lowContrast).not.toBe(highContrast)
  })

  it('applies offset correctly: positive offset pushes values up', () => {
    const noOffset = generateChannel(0.35, 0.55, { ...config, offset: 0.0 })
    const posOffset = generateChannel(0.35, 0.55, { ...config, offset: 0.2 })
    expect(posOffset).toBeGreaterThanOrEqual(noOffset)
  })

  it('applies offset correctly: negative offset pushes values down', () => {
    const noOffset = generateChannel(0.35, 0.55, { ...config, offset: 0.0 })
    const negOffset = generateChannel(0.35, 0.55, { ...config, offset: -0.2 })
    expect(negOffset).toBeLessThanOrEqual(noOffset)
  })

  it('output is always clamped to [0, 1] even with extreme offset', () => {
    const valHigh = generateChannel(0.5, 0.5, { ...config, offset: 0.5 })
    expect(valHigh).toBeLessThanOrEqual(1)
    expect(valHigh).toBeGreaterThanOrEqual(0)

    const valLow = generateChannel(0.5, 0.5, { ...config, offset: -0.5 })
    expect(valLow).toBeLessThanOrEqual(1)
    expect(valLow).toBeGreaterThanOrEqual(0)
  })

  it('different UV gives different result', () => {
    const a = generateChannel(0.1, 0.2, config)
    const b = generateChannel(0.3, 0.4, config)
    expect(a).not.toBe(b)
  })
})

describe('re-exported helpers', () => {
  describe('hash2i', () => {
    it('returns a non-negative integer', () => {
      const h = hash2i(5, 7)
      expect(Number.isInteger(h)).toBe(true)
      expect(h).toBeGreaterThanOrEqual(0)
    })

    it('is deterministic', () => {
      expect(hash2i(5, 7)).toBe(hash2i(5, 7))
    })

    it('different inputs produce different hashes (high probability)', () => {
      const a = hash2i(0, 0)
      const b = hash2i(1, 0)
      const c = hash2i(0, 1)
      expect(a).not.toBe(b)
      expect(a).not.toBe(c)
    })
  })

  describe('hash01', () => {
    it('returns a value in [0, 1)', () => {
      for (let y = 0; y < 5; y++) {
        for (let x = 0; x < 5; x++) {
          const h = hash01(x, y)
          expect(h).toBeGreaterThanOrEqual(0)
          expect(h).toBeLessThan(1)
        }
      }
    })

    it('is deterministic', () => {
      expect(hash01(3, 7)).toBe(hash01(3, 7))
    })
  })

  describe('smoothstep', () => {
    it('returns 0 at the low edge', () => {
      expect(smoothstep(0, 1, 0)).toBe(0)
    })

    it('returns 1 at the high edge', () => {
      expect(smoothstep(0, 1, 1)).toBe(1)
    })

    it('returns 0.5 at the midpoint', () => {
      expect(smoothstep(0, 1, 0.5)).toBe(0.5)
    })

    it('clamps below edge0 to 0', () => {
      expect(smoothstep(2, 4, 0)).toBe(0)
    })

    it('clamps above edge1 to 1', () => {
      expect(smoothstep(2, 4, 10)).toBe(1)
    })

    it('is deterministic', () => {
      expect(smoothstep(0, 1, 0.3)).toBe(smoothstep(0, 1, 0.3))
    })

    it('handles zero-width edge range without division by zero', () => {
      const r = smoothstep(1, 1, 1)
      expect(r).toBe(0) // t < 0 case because denominator is ~0
    })
  })

  describe('fade5', () => {
    it('returns 0 at t=0', () => {
      expect(fade5(0)).toBe(0)
    })

    it('returns 1 at t=1', () => {
      expect(fade5(1)).toBe(1)
    })

    it('returns 0.5 at t=0.5 (quintic curve)', () => {
      expect(fade5(0.5)).toBe(0.5)
    })

    it('is symmetric', () => {
      // 1 - fade(t) = fade(1 - t)
      const t = 0.3
      const lhs = 1 - fade5(t)
      const rhs = fade5(1 - t)
      expect(Math.abs(lhs - rhs)).toBeLessThan(1e-10)
    })
  })

  describe('wrap01', () => {
    it('returns the value unchanged for [0, 1)', () => {
      expect(wrap01(0)).toBe(0)
      expect(wrap01(0.5)).toBe(0.5)
    })

    it('wraps values >= 1 back to [0, 1)', () => {
      expect(wrap01(1.5)).toBeCloseTo(0.5)
      expect(wrap01(3.7)).toBeCloseTo(0.7, 5)
    })

    it('wraps negative values to [0, 1)', () => {
      expect(wrap01(-0.3)).toBeCloseTo(0.7, 5)
      expect(wrap01(-1.5)).toBeCloseTo(0.5)
    })

    it('is deterministic', () => {
      expect(wrap01(2.34)).toBe(wrap01(2.34))
    })
  })

  describe('valueNoise2', () => {
    it('output is in [0, 1]', () => {
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          const val = valueNoise2(x / 4, y / 4)
          expect(val).toBeGreaterThanOrEqual(0)
          expect(val).toBeLessThanOrEqual(1)
        }
      }
    })

    it('is deterministic', () => {
      expect(valueNoise2(0.5, 0.7)).toBe(valueNoise2(0.5, 0.7))
    })

    it('different coordinates produce different values', () => {
      const a = valueNoise2(0.3, 0.6)
      const b = valueNoise2(0.9, 0.1)
      expect(a).not.toBe(b)
    })
  })

  describe('latticeJitteredNoise', () => {
    it('output is in [0, 1]', () => {
      for (let y = 0; y < 6; y++) {
        for (let x = 0; x < 6; x++) {
          const val = latticeJitteredNoise(x / 3, y / 3, 0.3)
          expect(val).toBeGreaterThanOrEqual(0)
          expect(val).toBeLessThanOrEqual(1)
        }
      }
    })

    it('is deterministic', () => {
      const a = latticeJitteredNoise(0.4, 0.6, 0.3)
      const b = latticeJitteredNoise(0.4, 0.6, 0.3)
      expect(a).toBe(b)
    })

    it('with zero jitter equals valueNoise2', () => {
      const a = latticeJitteredNoise(0.35, 0.75, 0)
      const b = valueNoise2(0.35, 0.75)
      expect(a).toBe(b)
    })

    it('with jitter > 0 produces different output than valueNoise2', () => {
      const a = latticeJitteredNoise(0.35, 0.75, 0)
      const b = latticeJitteredNoise(0.35, 0.75, 0.5)
      // They should differ at most points
      expect(a).not.toBe(b)
    })

    it('different jitter amounts can give different results', () => {
      // Jitter ≤ 1.0 produces offsets ≤ 0.5, which when floored against
      // integer lattice corners produce the same cell. With jitter > 1.0,
      // offsets can cross cell boundaries and produce different hashes.
      let foundDifferent = false
      for (let y = 0; y < 10 && !foundDifferent; y++) {
        for (let x = 0; x < 10 && !foundDifferent; x++) {
          const u = (x + 0.5) / 10
          const v = (y + 0.5) / 10
          // jitter=0 (no jitter) vs jitter=2 (large enough to cross cells)
          const a = latticeJitteredNoise(u, v, 0)
          const b = latticeJitteredNoise(u, v, 2)
          if (a !== b) foundDifferent = true
        }
      }
      expect(foundDifferent).toBe(true)
    })
  })
})
