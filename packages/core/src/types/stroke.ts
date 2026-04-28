import type { LayerId, StrokeId } from './ids.js'
import type { BrushDefinition } from './brush.js'
import type { BlendMode } from './layer.js'
import type { DocumentPoint } from './primitives.js'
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

/**
 * One paint operation: brush coverage × PaintSource × constraint ×
 * composite × history. PaintSource is the canonical visible-paint
 * model — solid color is just `paint: { kind: 'solid', color }`.
 *
 * Rules enforced at lock time:
 *   - `toolMode: 'draw'` requires `paint`.
 *   - `toolMode: 'erase'` MUST omit `paint` (erase strokes are
 *     coverage-only by definition).
 *   - `paintSamplingSpace` is meaningful only when `paint` is set;
 *     erase strokes must omit it.
 */
export type StrokeInvocation = {
  readonly brushId: string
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
   * Visible paint content. Required for `toolMode: 'draw'`; rejected
   * for `toolMode: 'erase'`. A plain picked color is just
   * `{ kind: 'solid', color }`. The engine may internally fast-path
   * solid paint onto its optimized stamp renderer, but the public
   * input shape is the same for every stroke.
   *
   * Optional in TypeScript only because the same invocation type
   * covers both draw and erase — runtime validation enforces the
   * draw-vs-erase rules. See `docs/paint-source-strokes.md`.
   */
  readonly paint?: PaintSource
  /**
   * How {@link StrokeInvocation.paint} is sampled along the stroke.
   * Defaults to `'document'`. Required-absent for erase strokes.
   */
  readonly paintSamplingSpace?: PaintSourceStrokeSamplingSpace
}

export type LockedStrokeConfig = {
  readonly strokeId: StrokeId
  readonly brush: BrushDefinition
  readonly invocation: StrokeInvocation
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
   * Resolved PaintSource for stroke compositing. Always present for
   * draw strokes (PaintSource is the canonical model — solid is just
   * `kind: 'solid'`); `undefined` only for erase strokes, which are
   * coverage-only. Image-pattern paints hold a zero-copy reference
   * to the registry asset registered at `beginStroke` so a host
   * releasing the asset mid-stroke never affects the in-flight stroke.
   */
  readonly resolvedPaint?: ResolvedPaintSource
  /**
   * Locked sampling space for the resolved PaintSource. Defaults to
   * `'document'` for draw strokes. `undefined` for erase strokes.
   */
  readonly resolvedPaintSamplingSpace?: PaintSourceStrokeSamplingSpace
  /**
   * Resolved brush-coverage asset bundle for PaintSource strokes that
   * route through the masked-source renderer path (i.e. anything more
   * advanced than the optimized solid fast path). Populated when the
   * brush uses a custom shape/tip mask or a brush texture/grain — the
   * CPU rasterizer multiplies these alpha sources into the per-pixel
   * coverage so preview and final see byte-identical pixels.
   * `undefined` for draw strokes that take the renderer-side stamp
   * path (solid PaintSource on a plain analytic brush).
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
