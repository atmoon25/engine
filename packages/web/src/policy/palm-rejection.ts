import type { PointerType } from '@drawtopia/engine-core'

export type PalmRejectionDecision = 'accept' | 'reject'

export type PalmRejectionPolicy = {
  readonly id: string
  readonly evaluate: (info: {
    pointerType: PointerType
    contactRadius?: number
    stylusActive: boolean
  }) => PalmRejectionDecision
}

/** No rejection: all touches accepted. */
export const noneRejection = (): PalmRejectionPolicy => ({
  id: 'none',
  evaluate: () => 'accept',
})

/**
 * Standard rejection: when a stylus is currently active, large-radius touches
 * are rejected. Touches with no radius information are accepted.
 */
export const standardRejection = (largeRadiusThreshold = 30): PalmRejectionPolicy => ({
  id: 'standard',
  evaluate: ({ pointerType, contactRadius, stylusActive }) => {
    if (pointerType !== 'touch') return 'accept'
    if (!stylusActive) return 'accept'
    if (typeof contactRadius === 'number' && contactRadius >= largeRadiusThreshold) return 'reject'
    return 'accept'
  },
})
