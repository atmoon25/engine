import type { PointerType } from '@drawtopia/engine-core'

export type TouchRoutingDecision = 'draw' | 'gesture' | 'ignore'

export type TouchRoutingPolicy = {
  readonly id: string
  readonly route: (info: {
    pointerType: PointerType
    activePointers: number
    isPrimary: boolean
  }) => TouchRoutingDecision
}

/** Standard policy: pen → draw, mouse primary → draw, two-finger touch → gesture, single touch → draw. */
export const standardPolicy = (): TouchRoutingPolicy => ({
  id: 'standard',
  route: ({ pointerType, activePointers, isPrimary }) => {
    if (pointerType === 'pen') return 'draw'
    if (pointerType === 'touch') {
      if (activePointers >= 2) return 'gesture'
      return 'draw'
    }
    return isPrimary ? 'draw' : 'ignore'
  },
})

/** Permissive policy: every pointer routes to draw. */
export const nonePolicy = (): TouchRoutingPolicy => ({
  id: 'none',
  route: () => 'draw',
})
