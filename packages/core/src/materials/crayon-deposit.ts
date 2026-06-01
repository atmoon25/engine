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

export function crayonDeposit(params: CrayonDepositParams): CrayonDepositResult {
  const { coverageAlpha, pressure, surface, passCount } = params

  if (!surface.present) {
    return { depositAlpha: coverageAlpha }
  }

  let alpha = coverageAlpha

  // Pass buildup: repeated stamps build coverage non-linearly.
  // First pass delivers roughly 50% coverage, subsequent passes
  // fill more (approaching full coverage asymptotically).
  const clampedPass = Math.max(1, passCount)
  if (clampedPass >= 4) {
    alpha *= 0.95
  } else if (clampedPass >= 2) {
    alpha *= 0.80
  } else {
    alpha *= 0.60
  }

  // Tooth modulation: rough surface breaks coverage at low pressure.
  // High tooth + low pressure = pigment misses the recesses.
  const toothEffect = surface.tooth * (1 - pressure)
  alpha *= (1 - toothEffect * 0.5)

  // Height modulation: for dry media, raised surface (height > 0.5)
  // catches more pigment; recesses (height < 0.5) receive less.
  // This inverts the prior formula which treated peaks as coverage
  // reducers (appropriate for liquid media, wrong for crayon).
  const heightDelta = (0.5 - surface.height) * 0.18
  alpha *= (1 - heightDelta)

  return { depositAlpha: Math.max(0, Math.min(1, alpha)) }
}
