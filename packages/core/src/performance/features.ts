import type { PerformanceTier } from './tier.js'

export type TierFeatureSet = {
  /** Allow brush textures (grain / weave / custom) at this tier. */
  readonly allowTextures: boolean
  /** Allow per-stamp dynamics jitter at this tier. */
  readonly allowStampJitter: boolean
  /** Upper bound on stamps emitted per appendInput() call — protects low-end CPUs. */
  readonly maxStampsPerBatch: number
  /** Minimum allowed spacing factor (tighter spacing is more stamps per px). */
  readonly minSpacingFactor: number
  /** Multiplier on smoothing history size / lookahead. */
  readonly smoothingQualityScale: number
}

const HIGH: TierFeatureSet = {
  allowTextures: true,
  allowStampJitter: true,
  maxStampsPerBatch: 4096,
  minSpacingFactor: 0.02,
  smoothingQualityScale: 1,
}

const MEDIUM: TierFeatureSet = {
  allowTextures: true,
  allowStampJitter: true,
  maxStampsPerBatch: 2048,
  minSpacingFactor: 0.04,
  smoothingQualityScale: 0.85,
}

const LOW: TierFeatureSet = {
  allowTextures: false,
  allowStampJitter: false,
  maxStampsPerBatch: 1024,
  minSpacingFactor: 0.08,
  smoothingQualityScale: 0.7,
}

export const featuresForTier = (tier: PerformanceTier): TierFeatureSet => {
  switch (tier) {
    case 'high': return HIGH
    case 'medium': return MEDIUM
    case 'low': return LOW
  }
}
