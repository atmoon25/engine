import type { LayerId, StrokeId } from './ids.js'
import type { BrushDefinition } from './brush.js'
import type { BlendMode } from './layer.js'
import type { ColorRGBA, DocumentPoint } from './primitives.js'
import type { PerformanceTier } from '../performance/tier.js'

export type ToolMode = 'draw' | 'erase'

export type StrokeInvocation = {
  readonly brushId: string
  readonly color: ColorRGBA
  readonly toolMode: ToolMode
  readonly eraserMode?: 'hard' | 'soft'
  readonly layerId: LayerId
}

export type LockedStrokeConfig = {
  readonly strokeId: StrokeId
  readonly brush: BrushDefinition
  readonly invocation: StrokeInvocation
  readonly resolvedColor: ColorRGBA
  readonly resolvedToolMode: ToolMode
  readonly targetLayerId: LayerId
  readonly startedAt: number
  readonly performanceTier: PerformanceTier
  /**
   * Final blend mode used when the active stroke composites into the target
   * layer. `'destination-out'` for erase strokes; otherwise resolved from the
   * brush's `composite.blendMode` if it names a valid BlendMode, falling back
   * to `'normal'` (in which case the renderer may use the layer's blend mode).
   */
  readonly resolvedBlendMode: BlendMode
}

export type EngineDerivedStrokeState = {
  pointHistory: DocumentPoint[]
  lastEmittedStampDistance: number
  totalStampsEmitted: number
  materialState?: unknown
  effectsState?: unknown
}

export type StrokePhase = 'idle' | 'active' | 'finalizing' | 'cancelled' | 'finalized'

export type StrokeSession = {
  readonly id: StrokeId
  readonly pointerId: number
  readonly config: LockedStrokeConfig
  readonly startedAt: number
  phase: StrokePhase
}
