import type { LockedStrokeConfig } from '../types/stroke.js'
import { clamp } from '../util/math.js'

/**
 * Base distance (in document pixels) between stamps for the given stroke config.
 * `sizeMultiplier` reflects the current dynamics-adjusted stamp size so spacing
 * widens when speed/pressure grows the stamp.
 */
export const nextStampDistance = (config: LockedStrokeConfig, sizeMultiplier = 1): number => {
  const baseSize = config.brush.stamp.size * sizeMultiplier
  const spacingFactor = config.brush.path.spacing.base
  const minDistance = config.brush.path.spacing.minDistance
  return Math.max(minDistance, baseSize * spacingFactor)
}

/**
 * When `path.spacing.dynamic` is enabled, extreme slow motion increases spacing
 * (fewer stamps → less buildup) and extreme fast motion tightens it back
 * toward the base value. The returned multiplier is applied to the base
 * distance to produce the next emit threshold.
 */
export const dynamicSpacingMultiplier = (
  config: LockedStrokeConfig,
  segmentSpeed: number,
): number => {
  const dyn = config.brush.path.spacing.dynamic
  if (!dyn || !dyn.enabled) return 1
  const minFactor = dyn.minFactor ?? 0.5
  // Speed is in px/ms. 0.1 px/ms ≈ idle, 1 px/ms ≈ quick. We expand spacing at
  // idle so the brush doesn't blob while the user holds still.
  const idleThreshold = 0.1
  const quickThreshold = 1.0
  if (segmentSpeed >= quickThreshold) return minFactor
  if (segmentSpeed <= idleThreshold) return 1
  const t = clamp((segmentSpeed - idleThreshold) / (quickThreshold - idleThreshold), 0, 1)
  return 1 + (minFactor - 1) * t
}

export const shouldEmitStamp = (
  travelled: number,
  threshold: number,
): boolean => travelled >= threshold
