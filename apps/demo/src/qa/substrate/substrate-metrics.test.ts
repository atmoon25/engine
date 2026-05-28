import { describe, expect, it } from 'vitest'
import {
  measureEdgeSeamEnergy,
  measureGridAutocorrelation,
  measureChannelHistogram,
  makeCheckerboardTestPattern,
  makeBlueNoiseLikeTestPattern,
} from './substrate-metrics.js'

describe('substrate metrics', () => {
  it('checkerboard pattern has high grid autocorrelation', () => {
    const pattern = makeCheckerboardTestPattern(64, 64)
    const score = measureGridAutocorrelation(pattern, 64, 64)
    expect(score).toBeGreaterThan(0.3)
  })

  it('blue-noise-like pattern has low grid autocorrelation', () => {
    const pattern = makeBlueNoiseLikeTestPattern(64, 64, 42)
    const score = measureGridAutocorrelation(pattern, 64, 64)
    expect(score).toBeLessThan(0.2)
  })

  it('seam energy is 0 for uniform data', () => {
    const pixels = new Uint8Array(64 * 64 * 4).fill(128)
    const energy = measureEdgeSeamEnergy(pixels, 64, 64)
    expect(energy).toBe(0)
  })

  it('channel histogram reports correct values for known data', () => {
    const data = new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0])
    const hist = measureChannelHistogram(data)
    expect(hist.min).toBeCloseTo(0.1)
    expect(hist.max).toBeCloseTo(1.0)
    expect(hist.mean).toBeCloseTo(0.55)
    expect(hist.stddev).toBeGreaterThan(0)
  })
})
