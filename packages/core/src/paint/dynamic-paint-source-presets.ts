/**
 * Dynamic PaintSource preset library.
 *
 * A PaintSource preset describes **visible color/content behavior**
 * (`Coverage × PaintSource × Constraint × Composite × History` —
 * the PaintSource axis only). It is intentionally separate from
 * brush presets, which describe coverage / path / shape / texture
 * behavior. A product-facing preset may combine both later, but the
 * engine layer keeps the two concerns decomposed so hosts can mix and
 * match.
 *
 * Each preset declares the {@link PaintSourceStrokeSamplingSpace} the
 * authoring intent requires (`stroke` for trail-like behaviors that
 * need to flow along the stroke; `stamp` for brush-local behaviors
 * like two-tone markers and edge highlights). The accompanying
 * builder functions return a fully-formed {@link PaintSource} so
 * hosts can drop them straight into `engine.beginStroke({ paint, ... })`.
 *
 * No new PaintSource kinds were added — every preset is expressed in
 * terms of the existing canonical primitives (linear-gradient,
 * radial-gradient, rainbow-gradient, procedural-pattern). That keeps
 * preview/final parity, determinism, and the `BrushCoverageMask ×
 * PaintSource` separation intact.
 */

import type {
  PaintSource, LinearGradientPaintSource, RadialGradientPaintSource,
  RainbowGradientPaintSource, ProceduralPatternPaintSource,
  GradientStop,
} from '../types/fill.js'
import type { ColorRGBA } from '../types/primitives.js'
import type { PaintSourceStrokeSamplingSpace } from '../types/stroke.js'

/**
 * Stable identifier for a {@link DynamicPaintSourcePreset}. Used by the
 * demo harness and QA registry; hosts that surface a "dynamic
 * PaintSource" picker may key persistence off this value.
 */
export type DynamicPaintSourcePresetId =
  | 'rainbow-trail'
  | 'fire-trail'
  | 'ocean-trail'
  | 'sunset-trail'
  | 'two-tone-marker'
  | 'directional-two-tone'
  | 'tri-color-crayon'
  | 'candy-stripe'
  | 'edge-highlight'

export type DynamicPaintSourcePresetTag =
  | 'trail'
  | 'multi-color'
  | 'stripe'
  | 'highlight'

/**
 * A reusable PaintSource preset focused on stroke-time color
 * dynamics. The `paint` field is a fully-formed {@link PaintSource}
 * the host can pass to `engine.beginStroke` (or `engine.fillAtPoint`).
 *
 * `recommendedSamplingSpace` is the only stroke-side hint the preset
 * carries — everything else (brush shape, texture, smoothing,
 * constraint) is the host's choice. The paint dimensions used in
 * `from`/`to`/`center`/`radius` are configurable through the builder
 * options so a host can match the document size or the brush stamp
 * size without re-deriving the preset.
 */
export type DynamicPaintSourcePreset = {
  readonly id: DynamicPaintSourcePresetId
  readonly name: string
  readonly description: string
  readonly paint: PaintSource
  readonly recommendedSamplingSpace: PaintSourceStrokeSamplingSpace
  readonly tags: readonly DynamicPaintSourcePresetTag[]
}

// ---------------------------------------------------------------------------
// Common defaults
// ---------------------------------------------------------------------------

/**
 * Default U-axis period for stroke-sampled trails. The PaintSource
 * `from`/`to` for stroke-sampled gradients lives in stroke-local
 * coordinates — `from = (0, 0)` aligns with the stroke origin and
 * `to.x = period` is the cumulative path distance after which the
 * pattern wraps (when `repeat: 'repeat'`). 256 doc pixels feels like
 * a confident "color flows along the stroke" period for a smooth
 * brush at default sizes.
 */
const DEFAULT_STROKE_PERIOD = 256

/**
 * Default footprint half-extent for stamp-sampled gradients. Stamp
 * sampling reads at stamp-local `(dx, dy)`, so a left-to-right
 * gradient that spans a typical 32 px brush footprint should run
 * from `-16` to `+16`. Hosts can dial this in per-brush, but the
 * default reads cleanly on the QA brush (size 12) up through marker-
 * sized brushes (size ~64).
 */
const DEFAULT_STAMP_HALF_EXTENT = 32

const WHITE: ColorRGBA = { r: 1, g: 1, b: 1, a: 1 }

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

// ---------------------------------------------------------------------------
// Trail-style presets (stroke-distance sampling)
// ---------------------------------------------------------------------------

export type RainbowTrailPaintOptions = {
  /** U-axis period in stroke-local doc pixels. Default 256. */
  readonly period?: number
  /** Output alpha, in [0, 1]. Default 1. */
  readonly alpha?: number
}

/**
 * Rainbow Trail — color cycles through the full HSV hue wheel along
 * the stroke. Pair with `paintSamplingSpace: 'stroke'` so the cycle
 * follows cumulative stroke distance instead of the document grid.
 *
 * Internally uses the existing `rainbow-gradient` PaintSource — no
 * new kinds.
 */
export const createRainbowTrailPaint = (
  options: RainbowTrailPaintOptions = {},
): RainbowGradientPaintSource => {
  const period = options.period ?? DEFAULT_STROKE_PERIOD
  const alpha = options.alpha === undefined ? 1 : clamp01(options.alpha)
  return {
    kind: 'rainbow-gradient',
    from: { x: 0, y: 0 },
    to: { x: period, y: 0 },
    alpha,
    repeat: 'repeat',
  }
}

export type LinearTrailPaintOptions = {
  readonly period?: number
  /** Repeat mode for the trail wrap. Default 'repeat'. */
  readonly repeat?: 'clamp' | 'repeat' | 'mirror'
}

const buildLinearTrail = (
  stops: readonly GradientStop[],
  options: LinearTrailPaintOptions = {},
): LinearGradientPaintSource => {
  const period = options.period ?? DEFAULT_STROKE_PERIOD
  return {
    kind: 'linear-gradient',
    from: { x: 0, y: 0 },
    to: { x: period, y: 0 },
    stops,
    repeat: options.repeat ?? 'repeat',
  }
}

const withDefaultRepeat = (
  options: LinearTrailPaintOptions,
  fallback: 'clamp' | 'repeat' | 'mirror',
): LinearTrailPaintOptions => {
  const repeat = options.repeat ?? fallback
  return options.period === undefined
    ? { repeat }
    : { period: options.period, repeat }
}

/**
 * Fire Trail — pale yellow → orange → deep red along the stroke.
 * `mirror` repeat keeps the hot core re-igniting on long sweeps
 * without a hard color seam. Use with `paintSamplingSpace: 'stroke'`.
 */
export const createFireTrailPaint = (
  options: LinearTrailPaintOptions = {},
): LinearGradientPaintSource =>
  buildLinearTrail(
    [
      { offset: 0, color: { r: 1, g: 0.95, b: 0.55, a: 1 } },
      { offset: 0.35, color: { r: 1, g: 0.55, b: 0.10, a: 1 } },
      { offset: 0.7, color: { r: 0.85, g: 0.10, b: 0.05, a: 1 } },
      { offset: 1, color: { r: 0.30, g: 0.02, b: 0.02, a: 1 } },
    ],
    withDefaultRepeat(options, 'mirror'),
  )

/**
 * Ocean Trail — white-foam → cyan → blue → deep navy along the
 * stroke. `mirror` repeat keeps long sweeps from re-introducing
 * white on a blue sea.
 */
export const createOceanTrailPaint = (
  options: LinearTrailPaintOptions = {},
): LinearGradientPaintSource =>
  buildLinearTrail(
    [
      { offset: 0, color: { r: 0.96, g: 0.98, b: 1.0, a: 1 } },
      { offset: 0.30, color: { r: 0.30, g: 0.85, b: 0.95, a: 1 } },
      { offset: 0.65, color: { r: 0.10, g: 0.42, b: 0.85, a: 1 } },
      { offset: 1, color: { r: 0.02, g: 0.10, b: 0.30, a: 1 } },
    ],
    withDefaultRepeat(options, 'mirror'),
  )

/**
 * Sunset Trail — gold → coral → magenta → indigo. Reads as a warm
 * dusk gradient when swept; the `mirror` wrap means a back-and-forth
 * stroke retraces the palette instead of jumping at the seam.
 */
export const createSunsetTrailPaint = (
  options: LinearTrailPaintOptions = {},
): LinearGradientPaintSource =>
  buildLinearTrail(
    [
      { offset: 0, color: { r: 1.0, g: 0.85, b: 0.40, a: 1 } },
      { offset: 0.40, color: { r: 1.0, g: 0.40, b: 0.35, a: 1 } },
      { offset: 0.75, color: { r: 0.70, g: 0.20, b: 0.55, a: 1 } },
      { offset: 1, color: { r: 0.20, g: 0.10, b: 0.45, a: 1 } },
    ],
    withDefaultRepeat(options, 'mirror'),
  )

// ---------------------------------------------------------------------------
// Brush-local multi-color presets (stamp sampling)
// ---------------------------------------------------------------------------

/**
 * Default soft-transition fraction for two-tone presets — fraction
 * of the FULL gradient span (= 2 * halfExtent / halfWidth, i.e. the
 * stamp width) consumed by the soft midline blend. 0.5 means the
 * middle 50% of the brush footprint is a smooth A↔B interpolation
 * and the outer 25% on each side is solid A / solid B. Setting
 * `transitionFraction: 0` recovers the old razor-sharp / aliased
 * step.
 */
export const DEFAULT_TWO_TONE_TRANSITION_FRACTION = 0.5

/**
 * Default soft-transition fraction for tri-color crayon — fraction
 * of EACH BAND's width consumed by the soft band-edge blend. 0.3
 * means each band is 70% flat color and 30% transition (split
 * between its two neighbours where applicable).
 */
export const DEFAULT_TRI_COLOR_TRANSITION_FRACTION = 0.3

/**
 * @deprecated Use `transitionFraction` instead. Kept as a
 * backwards-compatible absolute override that converts a doc-pixel
 * width to a gradient-offset eps; sets `transitionFraction` to a
 * computed equivalent if both are passed.
 */
export const DEFAULT_TWO_TONE_TRANSITION_PIXELS = 2

export type TwoToneMarkerOptions = {
  /** Stamp half-extent in doc pixels. Default 32. */
  readonly halfExtent?: number
  /**
   * Fraction of the stamp width consumed by the soft midline
   * transition. Range `[0, 1]`. `0` = razor-sharp aliased step.
   * `0.5` (default) = middle half of the brush is a smooth A↔B
   * blend with solid A / solid B at the outer edges. `1.0` = the
   * whole brush is a smooth A↔B gradient with no flat-color
   * halves. See {@link DEFAULT_TWO_TONE_TRANSITION_FRACTION}.
   */
  readonly transitionFraction?: number
  /**
   * Absolute override for the soft transition width, in doc
   * pixels. When set, takes precedence over
   * {@link transitionFraction}. Useful when you want a specific
   * physical AA width regardless of brush size.
   */
  readonly transitionPixels?: number
}

export type DirectionalTwoToneOptions = {
  /**
   * Half-width of the gradient along V (perpendicular to stroke
   * tangent), in doc pixels. Pixels at `V <= -halfWidth` clamp to
   * `colorLeft`; `V >= +halfWidth` clamp to `colorRight`. Match
   * this to the brush stamp size so the gradient spans the brush
   * footprint. Default 16.
   */
  readonly halfWidth?: number
  /**
   * Fraction of the stamp width consumed by the soft midline
   * transition. Range `[0, 1]`. Default 0.5 — middle half of the
   * brush is a smooth color-left ↔ color-right blend. See
   * {@link DEFAULT_TWO_TONE_TRANSITION_FRACTION}.
   */
  readonly transitionFraction?: number
  /**
   * Absolute override for the soft transition width, in doc
   * pixels. When set, takes precedence over
   * {@link transitionFraction}.
   */
  readonly transitionPixels?: number
}

/**
 * Directional Two-Tone — `colorLeft` on the left side of the stroke
 * direction, `colorRight` on the right side. The split rotates with
 * the stroke: drawing in a curve, the colors stay anchored to "left
 * of motion" and "right of motion" respectively (the snake metaphor).
 *
 * Built on `linear-gradient` + `paintSamplingSpace: 'stroke'`. The
 * engine feeds the PaintSource `(U, V)` where U is cumulative path
 * distance and V is perpendicular distance from the stamp tangent.
 * A gradient running along V (`from: (0, -halfWidth), to: (0, +halfWidth)`)
 * therefore splits the brush footprint by stroke-perpendicular
 * position, with the split orientation rotating with the path.
 *
 * Compared to {@link createTwoToneMarkerPaint} which splits along
 * stamp-local x (always document-axis-aligned), this preset is
 * insensitive to brush position jitter — adjacent stamps share the
 * same path tangent, so the V axis is stable across overlapping
 * stamps even on jittery brushes like Pencil or Crayon.
 *
 * Hard mid-stops keep the two halves flat-color rather than
 * blending through the middle. The `repeat` mode is `clamp` (the
 * default) so anything past the half-width edges stays at the
 * dominant side instead of wrapping back.
 */
export const createDirectionalTwoTonePaint = (
  colorLeft: ColorRGBA,
  colorRight: ColorRGBA,
  options: DirectionalTwoToneOptions = {},
): LinearGradientPaintSource => {
  const half = options.halfWidth ?? 16
  const eps = resolveTwoToneEps(options, half, DEFAULT_TWO_TONE_TRANSITION_FRACTION)
  return {
    kind: 'linear-gradient',
    from: { x: 0, y: -half },
    to: { x: 0, y: half },
    stops: [
      { offset: 0, color: colorLeft },
      { offset: 0.5 - eps, color: colorLeft },
      { offset: 0.5 + eps, color: colorRight },
      { offset: 1, color: colorRight },
    ],
  }
}

/**
 * Resolve the half-width of the soft transition zone in
 * gradient-offset units, given either:
 *
 *   - an absolute `transitionPixels` (converted using the gradient's
 *     half-span in doc pixels), OR
 *   - a `transitionFraction` of the full gradient span (default).
 *
 * The transition zone is centred on the midline and spans
 * `2 * eps` of offset (so e.g. fraction = 0.5 ⇒ eps = 0.25 ⇒
 * transition occupies offsets `[0.25, 0.75]`). Returns a tiny
 * positive minimum when callers explicitly ask for `0` so the
 * gradient sampler never sees two stops at literally the same
 * offset (its stable-sort tie-break would still work, but the
 * zero-width zone effectively degenerates back to a step).
 */
const resolveTwoToneEps = (
  options: { transitionFraction?: number; transitionPixels?: number },
  halfSpanDocPixels: number,
  defaultFraction: number,
): number => {
  if (options.transitionPixels !== undefined) {
    if (options.transitionPixels <= 0) return 0.001
    const eps = options.transitionPixels / (4 * Math.max(1e-6, halfSpanDocPixels))
    return Math.min(0.499, eps)
  }
  const fraction = options.transitionFraction ?? defaultFraction
  if (!Number.isFinite(fraction) || fraction <= 0) return 0.001
  // Fraction is fraction of the full span; eps is half the
  // transition's offset width. Offset spans 0..1 across the full
  // gradient, so a `fraction = 0.5` zone has 2*eps = 0.5 ⇒
  // eps = 0.25.
  const eps = Math.min(1, fraction) / 2
  return Math.min(0.499, eps)
}

/**
 * Tri-color band-edge eps: each band is naturally `1/3` of the
 * gradient's offset range, and `transitionFraction` here means the
 * fraction of a single band consumed by transition zones (split
 * between its two edges where applicable). At fraction = 1, the
 * middle band is entirely transition with no flat-color core.
 */
const resolveTriColorEdgeEps = (
  options: { transitionFraction?: number; transitionPixels?: number },
  halfSpanDocPixels: number,
  defaultFraction: number,
): number => {
  const BAND_WIDTH = 1 / 3
  if (options.transitionPixels !== undefined) {
    if (options.transitionPixels <= 0) return 0.001
    const eps = options.transitionPixels / (4 * Math.max(1e-6, halfSpanDocPixels))
    return Math.min(BAND_WIDTH / 2 - 1e-4, eps)
  }
  const fraction = options.transitionFraction ?? defaultFraction
  if (!Number.isFinite(fraction) || fraction <= 0) return 0.001
  // fraction of band width consumed by transitions ⇒ per-edge
  // half-width = (fraction * BAND_WIDTH) / 2.
  const eps = (Math.min(1, fraction) * BAND_WIDTH) / 2
  return Math.min(BAND_WIDTH / 2 - 1e-4, eps)
}

/**
 * Two-Tone Marker — left half is `colorA`, right half is `colorB`.
 * Use with `paintSamplingSpace: 'stamp'`: stamp-local x runs from
 * `-halfExtent` to `+halfExtent` across the brush footprint, so the
 * gradient transitions cleanly through the brush center.
 *
 * The midline is anti-aliased over `transitionPixels` doc pixels
 * (default 2) by spacing the two mid-stops a corresponding amount
 * apart in offset space — the engine's gradient sampler then
 * linearly blends across that zone, producing a smooth 3-pixel
 * transition at any brush size. Set `transitionPixels: 0` for the
 * old razor-sharp / aliased step.
 */
export const createTwoToneMarkerPaint = (
  colorA: ColorRGBA,
  colorB: ColorRGBA,
  options: TwoToneMarkerOptions = {},
): LinearGradientPaintSource => {
  const half = options.halfExtent ?? DEFAULT_STAMP_HALF_EXTENT
  const eps = resolveTwoToneEps(options, half, DEFAULT_TWO_TONE_TRANSITION_FRACTION)
  return {
    kind: 'linear-gradient',
    from: { x: -half, y: 0 },
    to: { x: half, y: 0 },
    // Pixel-aware mid-stops: the two halves stay flat-color outside
    // a thin AA zone centred on the midline. `repeat` is `'clamp'`
    // (the default) so anything past the footprint edges stays at
    // the dominant side instead of wrapping back.
    stops: [
      { offset: 0, color: colorA },
      { offset: 0.5 - eps, color: colorA },
      { offset: 0.5 + eps, color: colorB },
      { offset: 1, color: colorB },
    ],
  }
}

export type TriColorCrayonOptions = {
  readonly halfExtent?: number
  /**
   * Fraction of EACH BAND's width consumed by the soft transition
   * to its neighbour. Range `[0, 1]`. Default
   * {@link DEFAULT_TRI_COLOR_TRANSITION_FRACTION} (0.3) — each band
   * is 70% flat color and 30% transition (split between its two
   * edges where applicable).
   */
  readonly transitionFraction?: number
  /**
   * Absolute override for the soft transition width, in doc
   * pixels. When set, takes precedence over
   * {@link transitionFraction}.
   */
  readonly transitionPixels?: number
}

/**
 * Tri-Color Crayon — three flat color bands across the brush
 * footprint. Each band is a flat color separated by a soft AA seam
 * sized as a fraction of band width (default 30%). Use
 * `paintSamplingSpace: 'stamp'`.
 */
export const createTriColorCrayonPaint = (
  colorA: ColorRGBA,
  colorB: ColorRGBA,
  colorC: ColorRGBA,
  options: TriColorCrayonOptions = {},
): LinearGradientPaintSource => {
  const half = options.halfExtent ?? DEFAULT_STAMP_HALF_EXTENT
  const eps = resolveTriColorEdgeEps(options, half, DEFAULT_TRI_COLOR_TRANSITION_FRACTION)
  // Three equal bands with pixel-aware AA transitions at offsets
  // 1/3 and 2/3. The transition zones produce smooth 3-pixel band
  // edges at any brush size; outside them each band stays a flat
  // color.
  const t1 = 1 / 3
  const t2 = 2 / 3
  return {
    kind: 'linear-gradient',
    from: { x: -half, y: 0 },
    to: { x: half, y: 0 },
    stops: [
      { offset: 0, color: colorA },
      { offset: t1 - eps, color: colorA },
      { offset: t1 + eps, color: colorB },
      { offset: t2 - eps, color: colorB },
      { offset: t2 + eps, color: colorC },
      { offset: 1, color: colorC },
    ],
  }
}

export type CandyStripeOptions = {
  /** Stripe period in stroke-local doc pixels. Default 24. */
  readonly period?: number
  /** Soft transitions between stripes. Default false (hard stripes). */
  readonly softEdges?: boolean
  /**
   * Sampling space the host plans to use. Picks reasonable defaults
   * for `from`/`to` in the chosen frame so the stripes read at a
   * good period out of the box. Defaults to `'stroke'`.
   */
  readonly samplingSpace?: PaintSourceStrokeSamplingSpace
}

/**
 * Candy Stripe — repeating bands of N colors. The pattern reads as
 * a continuous stripe along the stroke when paired with stroke
 * sampling, or as fixed brush-local bands under stamp sampling.
 *
 * Built on `linear-gradient` with `repeat: 'repeat'` and the colors
 * laid out as flat bands (sub-pixel hard edges) by default, or
 * smooth blends if `softEdges: true`.
 */
export const createCandyStripePaint = (
  colors: readonly ColorRGBA[],
  options: CandyStripeOptions = {},
): LinearGradientPaintSource => {
  if (colors.length < 2) {
    throw new Error('createCandyStripePaint: need at least 2 colors')
  }
  const period = options.period ?? 24
  const soft = options.softEdges ?? false
  const stops: GradientStop[] = []
  const n = colors.length
  for (let i = 0; i < n; i++) {
    const start = i / n
    const end = (i + 1) / n
    if (soft) {
      // Smooth: anchor each color at its band center; the lerp
      // between adjacent stops produces the soft transition.
      stops.push({ offset: (start + end) / 2, color: colors[i]! })
    } else {
      // Hard: define each band as flat-color from start to end with
      // sub-pixel transitions to neighbouring bands.
      const eps = 0.0005
      stops.push({ offset: i === 0 ? 0 : start + eps, color: colors[i]! })
      stops.push({ offset: i === n - 1 ? 1 : end - eps, color: colors[i]! })
    }
  }
  if (soft) {
    // Anchor the endpoints so `clamp` / `mirror` don't snap to a
    // mid-band color at offset 0 / 1.
    stops.unshift({ offset: 0, color: colors[0]! })
    stops.push({ offset: 1, color: colors[n - 1]! })
  }
  return {
    kind: 'linear-gradient',
    from: { x: 0, y: 0 },
    to: { x: period, y: 0 },
    stops,
    repeat: 'repeat',
  }
}

export type EdgeHighlightOptions = {
  /**
   * Stamp footprint radius in doc pixels — pixels at this distance
   * from the stamp center sample the edge color. Default 32.
   */
  readonly radius?: number
  /**
   * Where the center color ends and the edge color begins, in
   * `[0, 1]`. Lower values produce a thicker edge. Default 0.6.
   */
  readonly centerStop?: number
}

/**
 * Edge Highlight — center color in the middle of the stamp footprint,
 * edge color around the rim. Built on a `radial-gradient` so the
 * highlight is rotationally symmetric. Use `paintSamplingSpace:
 * 'stamp'`.
 */
export const createEdgeHighlightPaint = (
  centerColor: ColorRGBA,
  edgeColor: ColorRGBA,
  options: EdgeHighlightOptions = {},
): RadialGradientPaintSource => {
  const radius = options.radius ?? DEFAULT_STAMP_HALF_EXTENT
  const centerStop = clamp01(options.centerStop ?? 0.6)
  return {
    kind: 'radial-gradient',
    center: { x: 0, y: 0 },
    radius,
    stops: [
      { offset: 0, color: centerColor },
      { offset: centerStop, color: centerColor },
      { offset: 1, color: edgeColor },
    ],
    repeat: 'clamp',
  }
}

// ---------------------------------------------------------------------------
// Procedural-pattern alternative for candy stripe
// ---------------------------------------------------------------------------

export type ProceduralStripeAlternative = {
  readonly foreground: ColorRGBA
  readonly background: ColorRGBA
  readonly stripeWidth?: number
  readonly stripeSpacing?: number
}

/**
 * Procedural-pattern variant of {@link createCandyStripePaint} for
 * exactly two colors. Some hosts prefer the procedural path because
 * it keeps the foreground/background concept explicit rather than
 * encoded into gradient stops. Both forms are equally valid; pick
 * whichever is more legible to your UI.
 */
export const createTwoColorStripeProceduralPaint = (
  options: ProceduralStripeAlternative,
): ProceduralPatternPaintSource => ({
  kind: 'procedural-pattern',
  pattern: 'stripes',
  foreground: options.foreground,
  background: options.background,
  size: options.stripeWidth ?? 8,
  spacing: options.stripeSpacing ?? 16,
  angle: 0,
  opacity: 1,
})

// ---------------------------------------------------------------------------
// Preset registry
// ---------------------------------------------------------------------------

/**
 * Default candy-stripe palette — a confectionary red/white pair that
 * reads as a barber-pole / candy cane. Hosts can call
 * {@link createCandyStripePaint} directly with their own palette.
 */
const CANDY_STRIPE_DEFAULT_COLORS: readonly ColorRGBA[] = [
  { r: 0.95, g: 0.20, b: 0.25, a: 1 },
  WHITE,
]

/**
 * Built-in dynamic PaintSource preset library. Use these for
 * out-of-the-box demo / QA wiring; for product UI you'll typically
 * want to call the builder functions directly so colors / periods
 * stay in lock-step with host palette state.
 */
export const builtInDynamicPaintSourcePresets: readonly DynamicPaintSourcePreset[] =
  Object.freeze([
    {
      id: 'rainbow-trail',
      name: 'Rainbow Trail',
      description:
        'Hue cycles through the rainbow along the stroke. Stroke sampling so the cycle follows path distance.',
      paint: createRainbowTrailPaint(),
      recommendedSamplingSpace: 'stroke',
      tags: ['trail', 'multi-color'],
    },
    {
      id: 'fire-trail',
      name: 'Fire Trail',
      description:
        'Yellow → orange → red → dark red along the stroke. Mirrors so long sweeps stay hot.',
      paint: createFireTrailPaint(),
      recommendedSamplingSpace: 'stroke',
      tags: ['trail'],
    },
    {
      id: 'ocean-trail',
      name: 'Ocean Trail',
      description:
        'White foam → cyan → blue → deep navy. Stroke sampling reads as a wake-trailing wave.',
      paint: createOceanTrailPaint(),
      recommendedSamplingSpace: 'stroke',
      tags: ['trail'],
    },
    {
      id: 'sunset-trail',
      name: 'Sunset Trail',
      description:
        'Gold → coral → magenta → indigo. Warm dusk that retraces under back-and-forth strokes.',
      paint: createSunsetTrailPaint(),
      recommendedSamplingSpace: 'stroke',
      tags: ['trail'],
    },
    {
      id: 'two-tone-marker',
      name: 'Two-Tone Marker',
      description:
        'Brush footprint splits left (color A) / right (color B). Stamp sampling so the split travels with each dab.',
      paint: createTwoToneMarkerPaint(
        { r: 0.95, g: 0.20, b: 0.25, a: 1 },
        { r: 0.10, g: 0.42, b: 0.85, a: 1 },
      ),
      recommendedSamplingSpace: 'stamp',
      tags: ['multi-color'],
    },
    {
      id: 'directional-two-tone',
      name: 'Directional Two-Tone',
      description:
        'Like a snake: left of stroke direction = color A, right of stroke direction = color B. The split rotates with the path. Insensitive to brush position jitter (works on Pencil too).',
      paint: createDirectionalTwoTonePaint(
        { r: 0.95, g: 0.20, b: 0.25, a: 1 },
        { r: 0.10, g: 0.42, b: 0.85, a: 1 },
        { halfWidth: 16 },
      ),
      recommendedSamplingSpace: 'stroke',
      tags: ['multi-color'],
    },
    {
      id: 'tri-color-crayon',
      name: 'Tri-Color Crayon',
      description:
        'Three flat color bands across the brush footprint. Stamp sampling reads as three parallel crayons.',
      paint: createTriColorCrayonPaint(
        { r: 0.95, g: 0.30, b: 0.30, a: 1 },
        { r: 0.95, g: 0.85, b: 0.20, a: 1 },
        { r: 0.30, g: 0.55, b: 0.95, a: 1 },
      ),
      recommendedSamplingSpace: 'stamp',
      tags: ['multi-color', 'stripe'],
    },
    {
      id: 'candy-stripe',
      name: 'Candy Stripe',
      description:
        'Repeating red/white candy-cane bands along the stroke. Pair with stroke sampling for a continuous stripe; stamp sampling for fixed brush-local bands.',
      paint: createCandyStripePaint(CANDY_STRIPE_DEFAULT_COLORS, { period: 24 }),
      recommendedSamplingSpace: 'stroke',
      tags: ['stripe'],
    },
    {
      id: 'edge-highlight',
      name: 'Edge Highlight',
      description:
        'Brush center keeps its base color; the rim transitions to a highlight. Stamp sampling so every dab carries the same vignette.',
      paint: createEdgeHighlightPaint(
        { r: 1.0, g: 0.85, b: 0.30, a: 1 },
        { r: 0.65, g: 0.20, b: 0.10, a: 1 },
      ),
      recommendedSamplingSpace: 'stamp',
      tags: ['highlight'],
    },
  ])

const PRESETS_BY_ID = new Map<DynamicPaintSourcePresetId, DynamicPaintSourcePreset>(
  builtInDynamicPaintSourcePresets.map(p => [p.id, p]),
)

/** Look up a built-in preset by id. */
export const getDynamicPaintSourcePreset = (
  id: DynamicPaintSourcePresetId,
): DynamicPaintSourcePreset | undefined => PRESETS_BY_ID.get(id)
