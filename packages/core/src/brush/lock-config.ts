import type { BrushDefinition } from '../types/brush.js'
import type { ColorRGBA } from '../types/primitives.js'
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
 * texture sample. PaintSource strokes do not use the GPU brush-
 * texture upload (their texture coverage runs on the CPU coverage
 * rasterizer alongside the rest of the per-pixel work), so silently
 * stripping `brush.texture` for them would just turn a textured/
 * scratch-off brush into a flat round one mid-session — a "preview =
 * final" violation the user has no way to debug. Caller passes
 * `isPaintSourceStroke` so we only strip texture for the renderer-
 * side path.
 */
const applyTierGating = (
  brush: BrushDefinition,
  tier: PerformanceTier,
  features: TierFeatureSet,
  isPaintSourceStroke: boolean,
): BrushDefinition => {
  const out: BrushDefinition = { ...brush }

  if (!isPaintSourceStroke && !features.allowTextures && brush.texture) {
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

const PAINT_DEFAULT_COLOR: ColorRGBA = { r: 0, g: 0, b: 0, a: 0 }
const SOLID_DEFAULT_COLOR: ColorRGBA = { r: 0, g: 0, b: 0, a: 1 }

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v)

/**
 * Defensive runtime validation of `StrokeInvocation.color`. The public
 * type marks `color` as required, but plain JS / JSON callers can omit
 * it or pass malformed values — the engine must never throw on host
 * input. Returns:
 *
 *   - `null` when the field is missing — the caller picks a default
 *     (transparent for PaintSource strokes, opaque-black for
 *     normal solid strokes), and never reads through an undefined.
 *   - `invalid_argument` when the field is present but malformed.
 *   - the validated, channel-cloned color otherwise.
 */
const normalizeStrokeColor = (
  raw: unknown,
): EngineResult<ColorRGBA | null> => {
  if (raw === undefined || raw === null) return ok(null)
  if (typeof raw !== 'object') {
    return err('invalid_argument',
      'StrokeInvocation.color must be a ColorRGBA object')
  }
  const c = raw as Partial<ColorRGBA>
  if (!isFiniteNumber(c.r) || !isFiniteNumber(c.g)
      || !isFiniteNumber(c.b) || !isFiniteNumber(c.a)) {
    return err('invalid_argument',
      'StrokeInvocation.color channels must be finite numbers')
  }
  return ok({ r: c.r, g: c.g, b: c.b, a: c.a })
}

const colorMatches = (a: ColorRGBA, b: ColorRGBA): boolean =>
  a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a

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
        'either drop `paint` or pick a non-watercolor brush')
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
  const tiered = applyTierGating(cloned, tier, features, inv.paint !== undefined)

  // Reject paintSamplingSpace on non-PaintSource strokes up front so the
  // surface stays self-consistent; sampling space without a source is
  // meaningless and almost certainly a host bug.
  if (inv.paint === undefined && inv.paintSamplingSpace !== undefined) {
    return err('invalid_argument',
      'paintSamplingSpace requires `paint` to be set; ' +
      'normal solid-color strokes must omit paintSamplingSpace')
  }

  // Defensive: `color` is typed required, but JS/JSON callers can omit
  // or malform it. Normalize to either a validated ColorRGBA or null
  // (= "caller didn't provide color"). Throwing on undefined would
  // turn a public-API misuse into an uncaught engine error.
  const normalizedColor = normalizeStrokeColor(inv.color)
  if (!normalizedColor.ok) return normalizedColor

  // PaintSource path validation. Solid color strokes (paint === undefined)
  // skip every check below and stay on the optimized stamp renderer path.
  let resolvedPaint: ResolvedPaintSource | undefined
  let resolvedSamplingSpace: PaintSourceStrokeSamplingSpace | undefined
  let resolvedBrushCoverage: ResolvedBrushCoverage | undefined
  if (inv.paint !== undefined) {
    // color + paint is rejected — `color` must be either omitted or
    // equal to the conventional transparent default so existing
    // callers don't mix the two channels by accident. Omitted color
    // is treated as "transparent default" since `paint` is the true
    // color source for these strokes.
    if (normalizedColor.value !== null
        && !colorMatches(normalizedColor.value, PAINT_DEFAULT_COLOR)) {
      return err('invalid_argument',
        'StrokeInvocation cannot mix `color` and `paint` — ' +
        'pass `paint` for non-solid sources and omit `color` (or leave it ' +
        'at the default transparent (r=0,g=0,b=0,a=0))')
    }
    if (inv.toolMode === 'erase') {
      return err('invalid_argument',
        'StrokeInvocation cannot combine `paint` with toolMode "erase" — ' +
        'erase strokes are coverage-only by definition')
    }
    const featureCheck = validateAndResolvePaintSourceBrushFeatures(tiered, input.assetRegistry)
    if (!featureCheck.ok) return featureCheck
    resolvedBrushCoverage = featureCheck.value
    const sampling = validatePaintSamplingSpace(inv.paintSamplingSpace)
    if (!sampling.ok) return sampling
    resolvedSamplingSpace = sampling.value
    const resolved = resolvePaintSource(inv.paint, input.paintContext)
    if (!resolved.ok) return resolved
    resolvedPaint = resolved.value
  }

  // Resolve the final stored color. When the caller omitted `color`,
  // PaintSource strokes default to transparent (paint owns the color
  // channel) and solid strokes default to opaque black so they match
  // the historical behavior of the existing renderer path.
  const resolvedColor: ColorRGBA = normalizedColor.value
    ?? (inv.paint !== undefined ? PAINT_DEFAULT_COLOR : SOLID_DEFAULT_COLOR)

  return ok({
    strokeId: input.strokeId,
    brush: tiered,
    invocation: inv,
    resolvedColor: { ...resolvedColor },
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
