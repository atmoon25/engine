import type { BrushDefinition } from '../types/brush.js'
import type { StrokeId } from '../types/ids.js'
import type { BlendMode } from '../types/layer.js'
import type { EngineResult } from '../types/result.js'
import type { LockedStrokeConfig, StrokeInvocation, ToolMode } from '../types/stroke.js'
import type { ResolvedRasterConstraint } from '../types/constraint.js'
import { err, ok } from '../util/result.js'
import type { PerformanceTier } from '../performance/tier.js'
import { featuresForTier, type TierFeatureSet } from '../performance/features.js'

const VALID_BLEND_MODES = new Set<BlendMode>([
  'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'destination-out',
])

const resolveBlendMode = (brush: BrushDefinition, toolMode: ToolMode): BlendMode => {
  if (toolMode === 'erase') return 'destination-out'
  const declared = brush.composite?.blendMode
  if (typeof declared === 'string' && VALID_BLEND_MODES.has(declared as BlendMode)) {
    return declared as BlendMode
  }
  return 'normal'
}

export type LockStrokeConfigInput = {
  readonly brush: BrushDefinition
  readonly invocation: StrokeInvocation
  readonly strokeId: StrokeId
  readonly startedAt: number
  readonly performanceTier?: PerformanceTier
  /**
   * Optional explicit feature set override. When supplied, replaces the
   * features derived from `performanceTier` — used so the engine can pass
   * in the degraded feature set when the performance manager has tripped.
   */
  readonly features?: TierFeatureSet
  /**
   * Locked, copy-owned constraint resolved at `beginStroke`. Defaults to
   * `{ kind: 'none' }` when no constraint was supplied.
   */
  readonly resolvedConstraint?: ResolvedRasterConstraint
}

const applyTierGating = (
  brush: BrushDefinition,
  tier: PerformanceTier,
  features: TierFeatureSet,
): BrushDefinition => {
  const out: BrushDefinition = { ...brush }

  if (!features.allowTextures && brush.texture) {
    const { texture: _omit, ...rest } = out
    void _omit
    return applyPathClamp(rest as BrushDefinition, features.minSpacingFactor, tier, features)
  }
  return applyPathClamp(out, features.minSpacingFactor, tier, features)
}

const applyPathClamp = (
  brush: BrushDefinition,
  minSpacingFactor: number,
  tier: PerformanceTier,
  features: { readonly allowStampJitter: boolean },
): BrushDefinition => {
  const spacingBase = Math.max(brush.path.spacing.base, minSpacingFactor)
  const nextBrush: BrushDefinition = {
    ...brush,
    path: {
      ...brush.path,
      spacing: { ...brush.path.spacing, base: spacingBase },
    },
  }
  if (!features.allowStampJitter && brush.dynamics?.jitter) {
    const { jitter: _omit, ...restDynamics } = brush.dynamics
    void _omit
    return {
      ...nextBrush,
      dynamics: restDynamics,
    }
  }
  void tier
  return nextBrush
}

export const lockStrokeConfig = (input: LockStrokeConfigInput): EngineResult<LockedStrokeConfig> => {
  if (input.brush.id !== input.invocation.brushId) {
    return err('invalid_argument', 'brush.id does not match invocation.brushId')
  }
  const tier: PerformanceTier = input.performanceTier ?? 'high'
  const features: TierFeatureSet = input.features ?? featuresForTier(tier)
  const cloned: BrushDefinition = JSON.parse(JSON.stringify(input.brush))
  const tiered = applyTierGating(cloned, tier, features)
  return ok({
    strokeId: input.strokeId,
    brush: tiered,
    invocation: input.invocation,
    resolvedColor: { ...input.invocation.color },
    resolvedToolMode: input.invocation.toolMode,
    targetLayerId: input.invocation.layerId,
    startedAt: input.startedAt,
    performanceTier: tier,
    resolvedBlendMode: resolveBlendMode(tiered, input.invocation.toolMode),
    resolvedConstraint: input.resolvedConstraint ?? { kind: 'none' },
  })
}
