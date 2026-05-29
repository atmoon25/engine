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

  // Pass buildup: repeated stamps build coverage non-linearly
  const clampedPass = Math.max(1, passCount)
  if (clampedPass >= 3) {
    alpha *= 0.95
  } else if (clampedPass === 2) {
    alpha *= 0.80
  } else {
    alpha *= 0.60
  }

  // Tooth modulation: rough surface breaks coverage at low pressure
  const toothEffect = surface.tooth * (1 - pressure)
  alpha *= (1 - toothEffect * 0.7)

  // Height modulation: peaks reduce coverage, valleys increase slightly
  const heightDelta = (surface.height - 0.5) * 0.20
  alpha *= (1 - heightDelta)

  return { depositAlpha: Math.max(0, Math.min(1, alpha)) }
}
