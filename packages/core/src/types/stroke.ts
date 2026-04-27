import type { LayerId, StrokeId } from './ids.js'
import type { BrushDefinition } from './brush.js'
import type { BlendMode } from './layer.js'
import type { ColorRGBA, DocumentPoint } from './primitives.js'
import type { PerformanceTier } from '../performance/tier.js'
import type { RasterConstraint, ResolvedRasterConstraint } from './constraint.js'

export type ToolMode = 'draw' | 'erase'

export type StrokeInvocation = {
  readonly brushId: string
  readonly color: ColorRGBA
  readonly toolMode: ToolMode
  readonly eraserMode?: 'hard' | 'soft'
  readonly layerId: LayerId
  /**
   * Optional raster constraint applied at composite/write time. Stroke
   * path generation is unaffected — input points are processed normally
   * and stamps render into the active stroke surface as usual. The
   * constraint clips the final pixels written to the target layer at
   * finalize. See `docs/constraints.md`.
   */
  readonly constraint?: RasterConstraint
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
  /**
   * Locked, copy-owned constraint resolved from
   * {@link StrokeInvocation.constraint} at `beginStroke`. `kind: 'none'`
   * for unconstrained strokes — the renderer takes the existing fast
   * path. The mask buffer here is owned by the stroke and unaffected by
   * later host mutation of the original source.
   */
  readonly resolvedConstraint: ResolvedRasterConstraint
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
