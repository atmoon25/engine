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
 * texture sample. Strokes routed through the masked-source CPU
 * coverage path instead sample the texture as part of per-pixel
 * coverage; silently stripping `brush.texture` for them would
 * downgrade a textured/scratch-off brush into a flat round one
 * mid-session — a "preview = final" violation the user has no way
 * to debug. Caller passes `usesMaskedSourcePath` so we only strip
 * texture for the renderer-side path. In the canonical PaintSource
 * model, any brush with a coverage-affecting texture or custom-tip
 * shape always takes the masked-source path regardless of paint
 * kind, so the strip never silently fires for textured brushes.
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
 * True when the brush carries a coverage-affecting feature that the
 * optimized GPU stamp shader cannot reproduce byte-identically with
 * the CPU rasterizer — a custom-tip shape mask or a non-`'none'`
 * texture (procedural grain/weave/dots, or a custom asset). Brushes
 * like that force the masked-source CPU coverage path even for solid
 * paint, so the texture/custom-tip is never silently stripped.
 *
 * In the canonical PaintSource model:
 *
 *   PaintSource = what appears
 *   Brush texture / custom tip = coverage
 *
 * A solid paint on a textured brush means "solid color through
 * textured coverage" — not "flat solid color." Treating those two
 * as equivalent (for example by tier-stripping the texture) would
 * downgrade the visible result without the host being able to see
 * or veto it.
 */
const brushHasMaskedSourceCoverage = (brush: BrushDefinition): boolean => {
  if (brush.shape.kind === 'custom') return true
  const tex = brush.texture?.kind
  if (tex && tex !== 'none') return true
  return false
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
 *   - non-`'normal'` `composite.stampBlendMode`,
 *   - `texture.mapping === 'rolling'`,
 *   - non-CPU-decodable brush asset variants (`image-bitmap`, `image-data`),
 *   - missing `assetRef` for a `'custom'` shape/texture,
 *   - `assetRef` that is not registered with the engine.
 *
 * Watercolor brushes (`material.family === 'watercolor'`) are routed
 * separately through the wet pipeline and never enter this function —
 * see {@link strokeUsesMaskedSourcePath} below.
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
  const stampBlend = brush.composite?.stampBlendMode
  if (typeof stampBlend === 'string' && stampBlend.length > 0 && stampBlend !== 'normal') {
    return err('unsupported_feature',
      `PaintSource strokes do not support brush composite.stampBlendMode === '${stampBlend}'`)
  }
  return resolveBrushCoverage(brush, registry)
}

/**
 * Phase 1 watercolor + PaintSource feature gate. Watercolor consumes
 * PaintSource as the initial pigment deposit (sampled per stamp by
 * the wet-deposit pipeline), so all resolved PaintSource kinds are
 * accepted in principle. The rejected combinations are the ones
 * where Phase 1 cannot honor the user's intent without silently
 * approximating it:
 *
 *   - `paintSamplingSpace: 'stamp'` with non-solid PaintSource. The
 *     wet pipeline deposits a single K per stamp footprint; per-pixel
 *     variation across the footprint is gated on Phase 2 (brush
 *     texture deposition affecting watercolor deposit). Stamp-local
 *     sampling would collapse to a constant K per stamp — exactly
 *     the silent fallback the spec forbids.
 *
 * Solid PaintSource accepts every sampling space (solid color is
 * spatially constant — sampling space doesn't change the result).
 *
 * Other feature gates (renderer wet-mask support for constrained
 * strokes; wet-sim module / GPU support for the layer at all) live
 * in `stroke-ops.ts`'s `beginStrokeOp` rather than here, because
 * they depend on runtime capabilities not visible at lock time.
 */
const validateWatercolorPaintSourceFeatures = (
  paint: ResolvedPaintSource,
  samplingSpace: PaintSourceStrokeSamplingSpace,
): EngineResult<undefined> => {
  if (paint.kind === 'solid') return ok(undefined)
  if (samplingSpace === 'stamp') {
    return err('unsupported_feature',
      "watercolor with non-solid PaintSource does not yet support " +
      "paintSamplingSpace 'stamp' — each wet splat deposits a single K per " +
      "stamp footprint, so stamp-local sampling would collapse to a " +
      "constant K (silent fallback). Use 'document' or 'stroke' instead; " +
      'Phase 2 will add per-stamp footprint variation via brush texture ' +
      'deposition.')
  }
  return ok(undefined)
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

  // Watercolor brushes are routed through the wet pipeline (per-stamp
  // K-M deposit), not the masked-source CPU coverage path. Even when
  // the resolved PaintSource is non-solid (gradient, rainbow, pattern,
  // image), the watercolor deposit code samples per stamp position
  // and feeds the result as per-stamp K. So we keep
  // `usesMaskedSourcePath` false for watercolor regardless of paint
  // kind — the wet pipeline already handles non-solid PaintSource
  // correctly and the masked-source CPU rasterizer cannot replicate
  // K-M behaviour.
  const isWatercolor = cloned.material?.family === 'watercolor'
  // Tier gating. The renderer-side stamp shader can drop GPU brush
  // textures at low tier without changing visible output for the
  // optimized stamp path; the masked-source CPU rasterizer cannot,
  // because its coverage byte multiplies the brush texture's alpha
  // directly. Under the canonical PaintSource model the brush
  // texture / custom-tip mask IS the stroke's coverage shape — so
  // any brush carrying one always takes the masked-source path
  // (regardless of paint kind), and tier gating preserves the
  // texture for it. Erase strokes (no `paint`) and draw strokes on
  // plain analytic brushes remain drop-eligible.
  const usesMaskedSourcePath =
    !isWatercolor &&
    resolvedPaint !== undefined &&
    (resolvedPaint.kind !== 'solid' || brushHasMaskedSourceCoverage(cloned))
  const tiered = applyTierGating(cloned, tier, features, usesMaskedSourcePath)

  if (usesMaskedSourcePath) {
    const featureCheck = validateAndResolvePaintSourceBrushFeatures(tiered, input.assetRegistry)
    if (!featureCheck.ok) return featureCheck
    resolvedBrushCoverage = featureCheck.value
  } else if (isWatercolor && resolvedPaint !== undefined && resolvedSamplingSpace !== undefined) {
    // Phase 1 watercolor + PaintSource feature gate. Validates the
    // sampling space against what the wet pipeline can honor without
    // silently downgrading. Solid paint accepts every sampling space
    // (the result is identical).
    const wcCheck = validateWatercolorPaintSourceFeatures(resolvedPaint, resolvedSamplingSpace)
    if (!wcCheck.ok) return wcCheck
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
