import { describe, it, expect } from 'vitest'
import {
  classifyTier, frameTimingScore, tierFromScore,
} from '../../src/performance/tier.js'
import { featuresForTier } from '../../src/performance/features.js'

describe('classifyTier', () => {
  it('returns low for software renderers', () => {
    expect(classifyTier({ gpu: { renderer: 'ANGLE (SwiftShader Device)' } })).toBe('low')
    expect(classifyTier({ gpu: { renderer: 'llvmpipe (LLVM 15.0)' } })).toBe('low')
  })

  it('returns low for tiny hardware concurrency', () => {
    expect(classifyTier({ hardwareConcurrency: 2 })).toBe('low')
  })

  it('returns low for very small device memory', () => {
    expect(classifyTier({ hardwareConcurrency: 8, deviceMemoryGB: 2 })).toBe('low')
  })

  it('returns low for low-end GPU hints', () => {
    expect(classifyTier({
      hardwareConcurrency: 8, deviceMemoryGB: 8,
      gpu: { renderer: 'Intel(R) HD Graphics 4000', maxTextureSize: 8192 },
    })).toBe('low')
  })

  it('returns high for modern Apple silicon', () => {
    expect(classifyTier({
      hardwareConcurrency: 10, deviceMemoryGB: 16,
      gpu: { renderer: 'Apple M1 Pro', maxTextureSize: 16384 },
    })).toBe('high')
  })

  it('returns medium for ambiguous mid-range devices', () => {
    expect(classifyTier({
      hardwareConcurrency: 4, deviceMemoryGB: 4,
      gpu: { renderer: 'generic webgl', maxTextureSize: 8192 },
    })).toBe('medium')
  })
})

describe('frameTimingScore', () => {
  it('gives 0.5 when no frames are sampled', () => {
    expect(frameTimingScore({ averageFrameMs: 0, sampledFrames: 0 })).toBe(0.5)
  })
  it('scores 16ms as 1.0', () => {
    expect(frameTimingScore({ averageFrameMs: 16, sampledFrames: 60 })).toBe(1)
  })
  it('scores 50ms as 0', () => {
    expect(frameTimingScore({ averageFrameMs: 50, sampledFrames: 60 })).toBe(0)
  })
})

describe('tierFromScore', () => {
  it('maps high scores to high', () => {
    expect(tierFromScore(0.9)).toBe('high')
  })
  it('maps mid scores to medium', () => {
    expect(tierFromScore(0.5)).toBe('medium')
  })
  it('maps low scores to low', () => {
    expect(tierFromScore(0.2)).toBe('low')
  })
})

describe('featuresForTier', () => {
  it('low tier disables textures and jitter', () => {
    const f = featuresForTier('low')
    expect(f.allowTextures).toBe(false)
    expect(f.allowStampJitter).toBe(false)
  })
  it('high tier enables everything', () => {
    const f = featuresForTier('high')
    expect(f.allowTextures).toBe(true)
    expect(f.allowStampJitter).toBe(true)
  })
  it('low tier has tighter stamp batching limits than high', () => {
    expect(featuresForTier('low').maxStampsPerBatch).toBeLessThan(
      featuresForTier('high').maxStampsPerBatch,
    )
  })
})
