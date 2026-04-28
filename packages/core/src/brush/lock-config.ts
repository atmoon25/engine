import type { BrushDefinition } from '../types/brush.js'
import type { StrokeId } from '../types/ids.js'
import type { BlendMode } from '../types/layer.js'
import type { EngineResult } from '../types/result.js'
import type {
  LockedStrokeConfig, StrokeInvocation, ToolMode,
  PaintSourceStrokeSamplingSpace,
} from '../types/stroke.js'
import type { ResolvedRasterConstraint } from '../types/constraint.js'
import { err, ok } from '../util/result.js'
import type { PerformanceTier } from '../performance/tier.js'
import { featuresForTier, type TierFeatureSet } from '../performance/features.js'
import {
  resolvePaintSource, type ResolvedPaintSource,
  type ResolvePaintSourceContext,
} from '../engine/operations/paint-source.js'
import {
  resolveBrushCoverage, type ResolvedBrushCoverage,
} from '../engine/operations/brush-coverage-assets.js'
import type { AssetRegistry } from '../registry/asset-registry.js'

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
  /**
   * Optional resolver context for {@link StrokeInvocation.paint}.
   * Required when the invocation references an `image-pattern` paint
   * source — the resolver looks the asset up against
   * `paintImages` once at lock time so a host releasing the asset
   * mid-stroke never affects the in-flight stroke.
   */
  readonly paintContext?: ResolvePaintSourceContext
  /**
   * Optional brush-asset registry. Resolved once at lock time so
   * PaintSource strokes that reference `brush.shape.assetRef` or
   * `brush.texture.assetRef` see CPU-readable bytes for the entire
   * stroke even if the host releases the asset mid-stroke.
   */
  readonly assetRegistry?: AssetRegistry
}

/**
 * Tier-gating for the renderer-side stamp shader path.
 *
 * `allowTextures` controls whether the GPU brush-texture upload is
 * worth keeping at this tier — historically, low-tier devices drop
 * the brush texture so the stamp shader runs without the extra
 * texture sample. Strokes on the masked-source CPU path do not use
 * the GPU brush-texture upload (their texture coverage runs on the
 * CPU coverage rasterizer alongside the rest of the per-pixel work),
 * so silently stripping `brush.texture` for them would just turn a
 * textured/scratch-off brush into a flat round one mid-session — a
 * "preview = final" violation the user has no way to debug. Caller
 * passes `usesMaskedSourcePath` so we only strip texture for the
 * renderer-side path.
 */
const applyTierGating = (
  brush: BrushDefinition,
  tier: PerformanceTier,
  features: TierFeatureSet,
  usesMaskedSourcePath: boolean,
): BrushDefinition => {
  const out: BrushDefinition = { ...brush }

  if (!usesMaskedSourcePath && !features.allowTextures && brush.texture) {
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

const VALID_PAINT_SAMPLING_SPACES = new Set<PaintSourceStrokeSamplingSpace>([
  'document', 'stroke', 'stamp',
])

/**
 * Strokes whose {@link StrokeInvocation.paint} can be served by the
 * optimized solid stamp renderer rather than the masked-source CPU
 * coverage path. The fast path is correctness-equivalent for plain
 * solid paint on a brush that doesn't need PaintSource-specific
 * coverage features; everything else (gradient/pattern/image paint,
 * custom-tip masks, brush textures via assetRef, brush-coverage
 * grain/weave/dots) goes through the masked-source path so the
 * preview and final see byte-identical pixels.
 */
const canUseOptimizedSolidPath = (
  resolvedPaint: ResolvedPaintSource,
  brush: BrushDefinition,
): boolean => {
  if (resolvedPaint.kind !== 'solid') return false
  // Custom shape masks must run through the CPU rasterizer.
  if (brush.shape.kind === 'custom') return false
  // Procedural / custom textures other than 'none' need the masked-
  // source path to keep preview = final byte-identical.
  const tex = brush.texture?.kind
  if (tex && tex !== 'none') return false
  return true
}

/**
 * PaintSource strokes are masked-source compositing rather than colored
 * stamps. The CPU coverage rasterizer can honor:
 *
 *   - analytic shapes (`circle`, `soft-circle`, `ring`, `rectangle`),
 *   - custom shape/tip masks via `brush.shape.assetRef` when the
 *     asset is registered as `kind: 'rgba'`,
 *   - procedural textures (`grain`, `weave`, `dots`),
 *   - custom textures via `brush.texture.assetRef` (also `'rgba'`),
 *   - texture mappings `'per-stamp'` and `'per-stroke'`.
 *
 * Variants the rasterizer does not yet honor are rejected explicitly
 * so callers do not get a silently approximated soft-circle preview
 * that would diverge from the underlying brush:
 *
 *   - non-`'none'` `material.family` (watercolor / wet pipeline),
 *   - non-`'normal'` `composite.stampBlendMode`,
 *   - `texture.mapping === 'rolling'`,
 *   - non-CPU-decodable brush asset variants (`image-bitmap`, `image-data`),
 *   - missing `assetRef` for a `'custom'` shape/texture,
 *   - `assetRef` that is not registered with the engine.
 *
 * The shape / texture resolution is delegated to
 * {@link resolveBrushCoverage}; the returned {@link ResolvedBrushCoverage}
 * is stored on the {@link LockedStrokeConfig} so the rasterizer can
 * read it on the hot path with no further branching on brush shape.
 */
const validateAndResolvePaintSourceBrushFeatures = (
  brush: BrushDefinition,
  registry: AssetRegistry | undefined,
): EngineResult<ResolvedBrushCoverage> => {
  if (brush.material?.family && brush.material.family !== 'none') {
    if (brush.material.family === 'watercolor') {
      return err('unsupported_feature',
        'PaintSource strokes do not support watercolor / wet material brushes; ' +
        'either pick a non-watercolor brush or paint on a non-watercolor layer')
    }
    return err('unsupported_feature',
      `PaintSource strokes do not support material family '${brush.material.family}'`)
  }
  const stampBlend = brush.composite?.stampBlendMode
  if (typeof stampBlend === 'string' && stampBlend.length > 0 && stampBlend !== 'normal') {
    return err('unsupported_feature',
      `PaintSource strokes do not support brush composite.stampBlendMode === '${stampBlend}'`)
  }
  return resolveBrushCoverage(brush, registry)
}

const validatePaintSamplingSpace = (
  raw: unknown,
): EngineResult<PaintSourceStrokeSamplingSpace> => {
  if (raw === undefined) return ok('document')
  if (typeof raw !== 'string' || !VALID_PAINT_SAMPLING_SPACES.has(raw as PaintSourceStrokeSamplingSpace)) {
    return err('invalid_argument',
      `invalid paintSamplingSpace '${String(raw)}' — expected 'document' | 'stroke' | 'stamp'`)
  }
  return ok(raw as PaintSourceStrokeSamplingSpace)
}

export const lockStrokeConfig = (input: LockStrokeConfigInput): EngineResult<LockedStrokeConfig> => {
  if (input.brush.id !== input.invocation.brushId) {
    return err('invalid_argument', 'brush.id does not match invocation.brushId')
  }
  const tier: PerformanceTier = input.performanceTier ?? 'high'
  const features: TierFeatureSet = input.features ?? featuresForTier(tier)
  const cloned: BrushDefinition = JSON.parse(JSON.stringify(input.brush))
  const inv = input.invocation

  // ----- Draw vs. erase rules. -----
  // Draw strokes MUST supply `paint`; erase strokes MUST NOT.
  if (inv.toolMode === 'erase') {
    if (inv.paint !== undefined) {
      return err('invalid_argument',
        'StrokeInvocation cannot combine `paint` with toolMode "erase" — ' +
        'erase strokes are coverage-only by definition')
    }
    if (inv.paintSamplingSpace !== undefined) {
      return err('invalid_argument',
        'paintSamplingSpace is meaningless on erase strokes; omit it')
    }
  } else {
    if (inv.paint === undefined) {
      return err('invalid_argument',
        'StrokeInvocation.paint is required for draw strokes — ' +
        'pass `{ kind: \'solid\', color }` for a plain picked color, or ' +
        'a gradient / pattern / image PaintSource for advanced paint')
    }
  }

  // ----- Paint resolution (draw only). -----
  let resolvedPaint: ResolvedPaintSource | undefined
  let resolvedSamplingSpace: PaintSourceStrokeSamplingSpace | undefined
  let resolvedBrushCoverage: ResolvedBrushCoverage | undefined
  if (inv.paint !== undefined) {
    const resolved = resolvePaintSource(inv.paint, input.paintContext)
    if (!resolved.ok) return resolved
    resolvedPaint = resolved.value
    const sampling = validatePaintSamplingSpace(inv.paintSamplingSpace)
    if (!sampling.ok) return sampling
    resolvedSamplingSpace = sampling.value
  }

  // Tier gating. The renderer-side stamp shader can drop GPU brush
  // textures at low tier without changing visible output for the
  // optimized stamp path; the masked-source CPU rasterizer cannot,
  // because its coverage byte multiplies the brush texture's alpha
  // directly. We therefore preserve textures only when the stroke
  // unambiguously needs the masked-source path *before* tier gating
  // — i.e. non-solid paint or a custom-tip shape. Solid paint on a
  // plain analytic brush stays drop-eligible: at low tier we strip
  // the texture and route the stroke through the optimized stamp
  // shader; at higher tiers the texture survives and the stroke
  // takes the masked-source path so the textured preview matches
  // the textured final commit.
  const needsMaskedSourceRegardless =
    resolvedPaint !== undefined &&
    (resolvedPaint.kind !== 'solid' || cloned.shape.kind === 'custom')
  const tiered = applyTierGating(cloned, tier, features, needsMaskedSourceRegardless)

  // Final path decision is made against the tier-gated brush — a
  // texture stripped above means solid paint can ride the optimized
  // stamp path even though the un-gated brush named one. Sampling
  // space is meaningful only for non-solid paint; for solid paint
  // we accept it for input symmetry and otherwise ignore it.
  const usesMaskedSourcePath =
    resolvedPaint !== undefined &&
    !canUseOptimizedSolidPath(resolvedPaint, tiered)

  if (usesMaskedSourcePath) {
    const featureCheck = validateAndResolvePaintSourceBrushFeatures(tiered, input.assetRegistry)
    if (!featureCheck.ok) return featureCheck
    resolvedBrushCoverage = featureCheck.value
  }

  return ok({
    strokeId: input.strokeId,
    brush: tiered,
    invocation: inv,
    resolvedToolMode: inv.toolMode,
    targetLayerId: inv.layerId,
    startedAt: input.startedAt,
    performanceTier: tier,
    resolvedBlendMode: resolveBlendMode(tiered, inv.toolMode),
    resolvedConstraint: input.resolvedConstraint ?? { kind: 'none' },
    ...(resolvedPaint !== undefined ? { resolvedPaint } : {}),
    ...(resolvedSamplingSpace !== undefined ? { resolvedPaintSamplingSpace: resolvedSamplingSpace } : {}),
    ...(resolvedBrushCoverage !== undefined ? { resolvedBrushCoverage } : {}),
  })
}
