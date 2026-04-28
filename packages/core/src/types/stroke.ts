import type { LayerId, StrokeId } from './ids.js'
import type { BrushDefinition } from './brush.js'
import type { BlendMode } from './layer.js'
import type { ColorRGBA, DocumentPoint } from './primitives.js'
import type { PerformanceTier } from '../performance/tier.js'
import type { RasterConstraint, ResolvedRasterConstraint } from './constraint.js'
import type { PaintSource } from './fill.js'
import type { ResolvedPaintSource } from '../engine/operations/paint-source.js'
import type { ResolvedBrushCoverage } from '../engine/operations/brush-coverage-assets.js'

export type ToolMode = 'draw' | 'erase'

/**
 * How a {@link StrokeInvocation.paint} PaintSource is sampled along a
 * brush stroke. Mirrors the conceptual difference between fills (the
 * source is fixed in document space) and stamp-tiled brush effects (the
 * source travels with each dab).
 *
 *  - `'document'` — sample at the document-space pixel position. Two
 *    strokes drawing across the same canvas region see the same
 *    underlying paint. Behaves like a fill that the brush coverage mask
 *    reveals.
 *  - `'stroke'`   — sample in stroke-local coordinates. The U axis runs
 *    along the stroke (cumulative path distance + projection along the
 *    current segment tangent) and the V axis runs perpendicular to it.
 *    Pattern phase is reset at the start of every stroke.
 *  - `'stamp'`    — sample in stamp-local coordinates. The pattern
 *    repeats centered on every stamp / dab, so dotted, striped, and
 *    star patterns appear once per dab regardless of stroke length.
 */
export type PaintSourceStrokeSamplingSpace =
  | 'document'
  | 'stroke'
  | 'stamp'

export type StrokeInvocation = {
  readonly brushId: string
  /**
   * Solid stroke color. Optional so plain JS / JSON callers can omit
   * it for PaintSource strokes (where `paint` is the true color
   * source). When omitted:
   *   - PaintSource strokes (`paint` set) treat it as fully
   *     transparent — coverage is colored only via the PaintSource.
   *   - Normal solid strokes (`paint` omitted) treat it as opaque
   *     black, matching the existing renderer-path default.
   *
   * Setting both `color` and `paint` is rejected unless `color`
   * equals the conventional transparent default — see
   * `docs/paint-source-strokes.md`.
   */
  readonly color?: ColorRGBA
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
  /**
   * Optional PaintSource. When set, the stroke is rendered as a brush
   * coverage mask × PaintSource compositing operation rather than as
   * colored stamps. The brush only contributes coverage (where + how
   * strongly the brush touched); the PaintSource contributes color
   * (gradient / pattern / image / solid). Preview and final share the
   * same colored tile data, so previews never differ from the final
   * commit.
   *
   * When set, the legacy {@link StrokeInvocation.color} field MUST be
   * the conventional default — `r=0,g=0,b=0,a=0` (transparent) is
   * accepted as "no caller-provided color"; any other value is an
   * `invalid_argument` error. See `docs/paint-source-strokes.md`.
   *
   * Existing callers that only pass `color` continue to work unchanged
   * and stay on the optimized stamp renderer path.
   */
  readonly paint?: PaintSource
  /**
   * How {@link StrokeInvocation.paint} is sampled along the stroke.
   * Defaults to `'document'`. Ignored (and required-absent) when
   * `paint` is omitted.
   */
  readonly paintSamplingSpace?: PaintSourceStrokeSamplingSpace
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
  /**
   * Resolved PaintSource for stroke compositing. Present when the
   * invocation supplied a `paint` — null/undefined for normal solid
   * color strokes, which take the existing optimized stamp path.
   * Image-pattern paints hold a zero-copy reference to the registry
   * asset registered at `beginStroke` so a host releasing the asset
   * mid-stroke never affects the in-flight stroke.
   */
  readonly resolvedPaint?: ResolvedPaintSource
  /**
   * Locked sampling space for the resolved PaintSource. Defaults to
   * `'document'` when `paint` is supplied. `undefined` when the stroke
   * is a normal solid-color stroke.
   */
  readonly resolvedPaintSamplingSpace?: PaintSourceStrokeSamplingSpace
  /**
   * Resolved brush-coverage asset bundle for PaintSource strokes.
   * Populated when a PaintSource stroke uses a custom shape/tip mask
   * or a brush texture/grain — the CPU rasterizer multiplies these
   * alpha sources into the per-pixel coverage so preview and final
   * see byte-identical pixels. `undefined` for normal solid-color
   * strokes (which take the existing renderer-side stamp path) and
   * for PaintSource strokes that ride a plain analytic brush.
   */
  readonly resolvedBrushCoverage?: ResolvedBrushCoverage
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
