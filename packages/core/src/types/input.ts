export type PointerType = 'mouse' | 'pen' | 'touch' | 'unknown'

export type InputPhase = 'begin' | 'move' | 'end' | 'cancel'

export type NormalizedInputSample = {
  readonly pointerId: number
  readonly pointerType: PointerType
  readonly phase: InputPhase
  readonly x: number
  readonly y: number
  readonly timestamp: number
  readonly pressure: number
  readonly tiltX: number
  readonly tiltY: number
  readonly isPrimary: boolean
  readonly contactRadius?: number
}

export type NormalizedInputEvent =
  | { readonly kind: 'begin'; readonly sample: NormalizedInputSample }
  | { readonly kind: 'move'; readonly samples: readonly NormalizedInputSample[] }
  | { readonly kind: 'end'; readonly sample: NormalizedInputSample }
  | { readonly kind: 'cancel'; readonly pointerId: number; readonly timestamp: number }
