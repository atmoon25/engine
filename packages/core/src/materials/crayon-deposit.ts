import type { SurfaceSample } from '../types/surface-sampling.js'

export type CrayonDepositParams = {
  readonly coverageAlpha: number
  readonly pressure: number
  readonly surface: SurfaceSample
  readonly passCount: number
}

export type CrayonDepositResult = {
  readonly depositAlpha: number
}

/**
 * Smoothstep — returns 0 for t <= low, 1 for t >= high, smooth cubic in between.
 * Creates a sharp contact threshold for dry media dropout.
 */
function smoothstep(t: number, low: number, high: number): number {
  if (t <= low) return 0
  if (t >= high) return 1
  const x = (t - low) / (high - low)
  return x * x * (3 - 2 * x)
}

/**
 * Tiny deterministic per-pixel grain to break up perfectly smooth
 * threshold edges. Only fires when tooth > 0 so smooth surfaces
 * stay completely even. Maximum effect ±0.01 — barely visible, just
 * prevents unnaturally clean contour lines.
 */
function microGrain(height: number, tooth: number): number {
  if (tooth <= 0) return 0
  const frac = Math.abs(height - Math.floor(height))
  const h = Math.floor(frac * 65536)
  return ((h ^ (h >> 4)) & 0x03) === 0 ? 0.01 : -0.01
}

export function crayonDeposit(params: CrayonDepositParams): CrayonDepositResult {
  const { coverageAlpha, pressure, surface, passCount } = params

  if (!surface.present) {
    return { depositAlpha: coverageAlpha }
  }

  // =========================================================================
  // Contact threshold dry-media model
  //
  // Dry crayon contacts raised paper fibers (peaks) and skips over
  // recessed valleys. This is modeled as a stepped contact threshold,
  // not a smooth alpha multiplier:
  //
  //   1. rawContact = height amplified by tooth
  //   2. smoothstep threshold transition — narrow 0.12 width creates
  //      crisp paper-gap edges, not soft cloudy transitions
  //   3. Pressure lowers the threshold (fills more valleys)
  //   4. Repeated passes also lower the threshold (cumulative fill)
  //   5. Weave adds directional thread dropout for canvas surfaces
  // =========================================================================

  // Primary contact driver: raised paper catches pigment
  const contactHeight = surface.height

  // Tooth amplifies height: rough paper = more dramatic peak/valley swing
  const rawContact = contactHeight * (1 + surface.tooth * 0.6)

  // Threshold drops with pressure (fills valleys) and passes (build-up)
  const effectiveThreshold = 0.38
    - pressure * 0.22
    - (passCount - 1) * 0.07
  const clampedThreshold = Math.max(0.05, effectiveThreshold)

  // Narrow smoothstep width (0.12) = crisp gaps, not soft clouds
  const contact = smoothstep(rawContact, clampedThreshold, clampedThreshold + 0.12)

  // Weave adds directional thread dropout for canvas surfaces.
  // A pixel on a weave thread-ridge (weave signal high) deposits normally;
  // a pixel in a weave thread-gap (weave signal low) drops out.
  // Only fires when weave > 0 so smooth paper is unaffected.
  let weaveFactor = 1
  if (surface.weave > 0) {
    // Weave directional dropout: higher weave = more thread gap
    const weaveDropout = surface.weave * 0.30 * (1 - pressure * 0.5)
    weaveFactor = Math.max(0.5, 1 - weaveDropout)
  }

  // Tiny grain to break up stair-step edges on rough surfaces only
  const grain = microGrain(contactHeight, surface.tooth)

  const deposit = Math.min(1, Math.max(0, contact * weaveFactor + grain))

  return { depositAlpha: coverageAlpha * deposit }
}