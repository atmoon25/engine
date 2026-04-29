/**
 * Paint source resolution + sampling.
 *
 * Two layers of API:
 *
 *   `resolvePaintSource` — validate & normalize once per fill operation.
 *     Returns a `ResolvedPaintSource` with stops sorted, defaults
 *     applied, and color/coordinate channels finite. Doing this work
 *     once per op (rather than once per pixel) is the main perf knob
 *     for gradient fills.
 *
 *   `sampleResolvedPaintSourceAtPoint` — fast per-pixel sampler that
 *     assumes the input has been resolved already. The hot path inside
 *     the fill algorithm calls this.
 *
 * `samplePaintSourceAtPoint` is a convenience that runs both steps. Use
 * it from tests / one-off callers; never from a per-pixel hot loop.
 *
 * Coordinates are document-space throughout. A linear gradient from
 * (0,0)→(width,0) covers the entire document; filling a small region
 * samples the same continuous gradient. Demo UIs that want a
 * region-local look pass region-bound-derived endpoints in.
 */

import type { EngineResult } from '../../types/result.js'
import type { ColorRGBA, DocumentPoint } from '../../types/primitives.js'
import type {
  PaintSource, GradientStop, GradientColorSpace, GradientRepeatMode,
  LinearGradientPaintSource, RadialGradientPaintSource,
  RainbowGradientPaintSource, SolidPaintSource,
  ProceduralPatternPaintSource, ImagePatternPaintSource,
  ProceduralPatternKind, PatternRepeatMode, PatternColorMode,
  PaintTransform,
} from '../../types/fill.js'
import {
  DEFAULT_GRADIENT_COLOR_SPACE, DEFAULT_GRADIENT_REPEAT_MODE,
  DEFAULT_RAINBOW_ALPHA,
  DEFAULT_PATTERN_REPEAT_MODE, DEFAULT_PATTERN_COLOR_MODE,
  DEFAULT_PATTERN_OPACITY,
  DEFAULT_PATTERN_DOT_SIZE, DEFAULT_PATTERN_STRIPE_SIZE,
  DEFAULT_PATTERN_CHECKER_SIZE, DEFAULT_PATTERN_STAR_SIZE,
  DEFAULT_PATTERN_SPACING, DEFAULT_PATTERN_ANGLE,
} from '../../types/fill.js'
import type { PaintImageAsset } from '../../types/paint-image.js'
import type { PaintImageRegistry } from '../../paint/paint-image-registry.js'
import { ok, err } from '../../util/result.js'
import { srgbToLinear, linearToSrgb } from '../../materials/kubelka-munk.js'

// ---------------------------------------------------------------------------
// Resolved paint sources
// ---------------------------------------------------------------------------

export type ResolvedSolidPaintSource = {
  readonly kind: 'solid'
  readonly color: ColorRGBA
}

export type ResolvedLinearGradientPaintSource = {
  readonly kind: 'linear-gradient'
  readonly from: DocumentPoint
  readonly to: DocumentPoint
  readonly stops: readonly GradientStop[]
  readonly colorSpace: GradientColorSpace
  readonly repeat: GradientRepeatMode
  /** Cached `to - from` denominator length squared. > 0 by construction. */
  readonly lenSq: number
}

export type ResolvedRadialGradientPaintSource = {
  readonly kind: 'radial-gradient'
  readonly center: DocumentPoint
  readonly radius: number
  readonly stops: readonly GradientStop[]
  readonly colorSpace: GradientColorSpace
  readonly repeat: GradientRepeatMode
}

export type ResolvedRainbowGradientPaintSource = {
  readonly kind: 'rainbow-gradient'
  readonly from: DocumentPoint
  readonly to: DocumentPoint
  readonly alpha: number
  readonly repeat: GradientRepeatMode
  readonly lenSq: number
}

/**
 * Resolved 2D affine paint transform. All fields are concrete numbers
 * (no `undefined`) and the cosine / sine of `rotation` are pre-computed
 * so the per-pixel sampler avoids re-running `Math.cos` / `Math.sin`
 * for every coordinate.
 *
 * `invScaleX` / `invScaleY` are also cached: scale is applied to the
 * paint's local frame, so the sampler divides by it on the inverse
 * pass. Caching the reciprocal turns a per-pixel division into a
 * multiplication.
 */
export type ResolvedPaintTransform = {
  readonly translateX: number
  readonly translateY: number
  readonly scaleX: number
  readonly scaleY: number
  readonly rotation: number
  readonly cos: number
  readonly sin: number
  readonly invScaleX: number
  readonly invScaleY: number
}

export type ResolvedProceduralPatternPaintSource = {
  readonly kind: 'procedural-pattern'
  readonly pattern: ProceduralPatternKind
  readonly foreground: ColorRGBA
  readonly background: ColorRGBA | null
  readonly size: number
  readonly spacing: number
  readonly angle: number
  readonly opacity: number
  readonly transform: ResolvedPaintTransform
  readonly repeat: PatternRepeatMode
}

export type ResolvedImagePatternPaintSource = {
  readonly kind: 'image-pattern'
  readonly image: PaintImageAsset
  readonly opacity: number
  readonly tint: ColorRGBA | null
  readonly colorMode: PatternColorMode
  readonly transform: ResolvedPaintTransform
  readonly repeat: PatternRepeatMode
}

export type ResolvedPaintSource =
  | ResolvedSolidPaintSource
  | ResolvedLinearGradientPaintSource
  | ResolvedRadialGradientPaintSource
  | ResolvedRainbowGradientPaintSource
  | ResolvedProceduralPatternPaintSource
  | ResolvedImagePatternPaintSource

/**
 * Optional context that {@link resolvePaintSource} needs for paint
 * sources that reference engine-owned assets. v1 only image-pattern
 * sources need it; solid / gradient / procedural-pattern resolution
 * never reads from the context.
 *
 * Callers that only ever pass solid or gradient or procedural patterns
 * may safely omit the context and the function still works. Image
 * patterns without a context return `invalid_argument` so a caller
 * can't accidentally look up against a missing registry.
 */
export type ResolvePaintSourceContext = {
  readonly paintImages?: PaintImageRegistry
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

const finiteNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v)

const isFinitePoint = (p: unknown): p is DocumentPoint =>
  !!p && typeof p === 'object'
    && finiteNumber((p as DocumentPoint).x)
    && finiteNumber((p as DocumentPoint).y)

const validateColor = (c: unknown): EngineResult<ColorRGBA> => {
  if (!c || typeof c !== 'object') {
    return err('invalid_argument', 'color must be a ColorRGBA object')
  }
  const { r, g, b, a } = c as ColorRGBA
  if (!finiteNumber(r) || !finiteNumber(g) || !finiteNumber(b) || !finiteNumber(a)) {
    return err('invalid_argument', 'color channels must be finite numbers')
  }
  return ok({ r: clamp01(r), g: clamp01(g), b: clamp01(b), a: clamp01(a) })
}

/**
 * Validate, clamp, and sort a stop list. Returns the normalized array.
 *
 * Rules (from the spec):
 *  - Length >= 2.
 *  - Offsets must be finite; clamped to [0, 1].
 *  - Color channels finite, clamped to [0, 1].
 *  - Sorted ascending by offset.
 *  - Stable sort: equal-offset stops preserve relative input order.
 *    The sampler walks left-to-right, so the LAST equal-offset stop in
 *    the sorted array wins at exact match — deterministic behavior the
 *    spec calls out explicitly.
 */
export const normalizeGradientStops = (
  stops: readonly GradientStop[] | undefined | null,
): EngineResult<readonly GradientStop[]> => {
  if (!stops || !Array.isArray(stops)) {
    return err('invalid_argument', 'gradient stops must be an array')
  }
  if (stops.length < 2) {
    return err('invalid_argument',
      `gradient must have at least 2 stops (got ${stops.length})`)
  }
  const normalized: { offset: number; color: ColorRGBA; index: number }[] = []
  for (let i = 0; i < stops.length; i++) {
    const s = stops[i]!
    if (!s || typeof s !== 'object') {
      return err('invalid_argument', `gradient stop ${i} must be an object`)
    }
    if (!finiteNumber(s.offset)) {
      return err('invalid_argument',
        `gradient stop ${i} offset must be a finite number (got ${s.offset})`)
    }
    const color = validateColor(s.color)
    if (!color.ok) {
      return err('invalid_argument',
        `gradient stop ${i}: ${color.error.message}`)
    }
    normalized.push({ offset: clamp01(s.offset), color: color.value, index: i })
  }
  // Stable sort by offset ascending; tie-break on input index so that
  // duplicates keep their original order. The sampler interpolates
  // left-to-right, so when a sampled t exactly matches a duplicated
  // offset, the right-hand (last) duplicate is what gets returned.
  normalized.sort((a, b) =>
    a.offset !== b.offset ? a.offset - b.offset : a.index - b.index,
  )
  return ok(normalized.map(({ offset, color }) => ({ offset, color })))
}

const applyRepeat = (t: number, mode: GradientRepeatMode): number => {
  if (!Number.isFinite(t)) return 0
  switch (mode) {
    case 'clamp': return clamp01(t)
    case 'repeat': {
      const f = t - Math.floor(t)
      return f < 0 ? f + 1 : f
    }
    case 'mirror': {
      // Period of 2: t mod 2 in [0, 2); fold the [1, 2) half back to
      // [0, 1] (descending) for a ping-pong.
      const m = ((t % 2) + 2) % 2
      return m <= 1 ? m : 2 - m
    }
  }
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

const lerpColorSrgb = (a: ColorRGBA, b: ColorRGBA, t: number): ColorRGBA => ({
  r: lerp(a.r, b.r, t),
  g: lerp(a.g, b.g, t),
  b: lerp(a.b, b.b, t),
  a: lerp(a.a, b.a, t),
})

const lerpColorLinearRgb = (a: ColorRGBA, b: ColorRGBA, t: number): ColorRGBA => {
  // Convert RGB to linear space, interpolate, convert back. Alpha is
  // straight-linear by convention — it represents coverage, not light.
  const ar = srgbToLinear(a.r), ag = srgbToLinear(a.g), ab = srgbToLinear(a.b)
  const br = srgbToLinear(b.r), bg = srgbToLinear(b.g), bb = srgbToLinear(b.b)
  return {
    r: clamp01(linearToSrgb(lerp(ar, br, t))),
    g: clamp01(linearToSrgb(lerp(ag, bg, t))),
    b: clamp01(linearToSrgb(lerp(ab, bb, t))),
    a: clamp01(lerp(a.a, b.a, t)),
  }
}

/**
 * Sample a normalized + sorted stop list at offset `t` in [0, 1].
 *
 * `t` is expected to be already clamped/wrapped by `applyRepeat`. The
 * function still defends against `t` outside [0, 1] by clamping before
 * the search — a tiny float drift past 1 must not produce a NaN.
 */
export const sampleGradientStops = (
  stops: readonly GradientStop[],
  t: number,
  colorSpace: GradientColorSpace,
): ColorRGBA => {
  const tt = clamp01(t)
  const last = stops.length - 1
  if (tt < stops[0]!.offset) return stops[0]!.color
  if (tt >= stops[last]!.offset) return stops[last]!.color
  // Linear scan: typical gradient has 2–8 stops. Use `>=` so the
  // walker SKIPS over stops whose offset exactly equals tt — the
  // rightmost duplicate becomes the new `prev`, which is what the
  // spec calls for ("later stop wins at exact same offset"). Past
  // those duplicates, `s.offset > tt`, and we interpolate prev → s
  // with `localT = 0` returning the right-hand duplicate color.
  for (let i = 1; i < stops.length; i++) {
    const s = stops[i]!
    if (tt >= s.offset) continue
    const prev = stops[i - 1]!
    const span = s.offset - prev.offset
    if (span <= 0) {
      // Defensive: should not happen given the >= skip above, but if
      // a caller bypasses normalization, fall back to the right stop.
      return s.color
    }
    const localT = (tt - prev.offset) / span
    return colorSpace === 'linear-rgb'
      ? lerpColorLinearRgb(prev.color, s.color, localT)
      : lerpColorSrgb(prev.color, s.color, localT)
  }
  return stops[last]!.color
}

/**
 * HSV → sRGB. Used by the rainbow gradient. h in degrees, s and v in
 * [0, 1]. Result components are sRGB in [0, 1].
 *
 * Math: standard textbook HSV-to-RGB; rewritten to inline the sector
 * branches so V8 keeps the body monomorphic when called in a tight loop.
 */
const hsvToSrgb = (h: number, s: number, v: number): ColorRGBA => {
  const hh = (((h % 360) + 360) % 360) / 60
  const i = Math.floor(hh)
  const f = hh - i
  const p = v * (1 - s)
  const q = v * (1 - s * f)
  const t = v * (1 - s * (1 - f))
  let r = 0, g = 0, b = 0
  switch (i) {
    case 0: r = v; g = t; b = p; break
    case 1: r = q; g = v; b = p; break
    case 2: r = p; g = v; b = t; break
    case 3: r = p; g = q; b = v; break
    case 4: r = t; g = p; b = v; break
    case 5: r = v; g = p; b = q; break
  }
  return { r, g, b, a: 1 }
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

const EPSILON = 1e-9

/**
 * Validate a runtime `repeat` mode. The TypeScript union narrows it at
 * compile time, but plain JS / JSON callers can pass arbitrary strings —
 * silently falling back to a default would be a footgun, so we reject
 * unknown values explicitly.
 */
const resolveGradientRepeatMode = (
  value: unknown,
): EngineResult<GradientRepeatMode> => {
  if (value === undefined) return ok(DEFAULT_GRADIENT_REPEAT_MODE)
  if (value === 'clamp' || value === 'repeat' || value === 'mirror') return ok(value)
  return err('invalid_argument',
    `invalid gradient repeat mode '${String(value)}'` +
    ` (expected 'clamp' | 'repeat' | 'mirror')`)
}

/**
 * Validate a runtime `colorSpace`. Same rationale as
 * {@link resolveGradientRepeatMode}: silently ignoring an unknown
 * colorSpace would change interpolation semantics in ways the caller
 * can't notice, so we reject unknown values.
 */
const resolveGradientColorSpace = (
  value: unknown,
): EngineResult<GradientColorSpace> => {
  if (value === undefined) return ok(DEFAULT_GRADIENT_COLOR_SPACE)
  if (value === 'srgb' || value === 'linear-rgb') return ok(value)
  return err('invalid_argument',
    `invalid gradient colorSpace '${String(value)}'` +
    ` (expected 'srgb' | 'linear-rgb')`)
}

/**
 * Validate a runtime pattern repeat mode. Defaults to `'repeat'` —
 * patterns naturally tile, unlike gradients which naturally clamp.
 */
const resolvePatternRepeatMode = (
  value: unknown,
): EngineResult<PatternRepeatMode> => {
  if (value === undefined) return ok(DEFAULT_PATTERN_REPEAT_MODE)
  if (value === 'repeat' || value === 'mirror' || value === 'clamp') return ok(value)
  return err('invalid_argument',
    `invalid pattern repeat mode '${String(value)}'` +
    ` (expected 'repeat' | 'mirror' | 'clamp')`)
}

/**
 * Validate a runtime image-pattern color mode. v1 only supports
 * `'replace'` (with optional multiply tint); `'tint'` is reserved for
 * future expansion and rejects today rather than silently behaving like
 * `'replace'`.
 */
const resolvePatternColorMode = (
  value: unknown,
): EngineResult<PatternColorMode> => {
  if (value === undefined) return ok(DEFAULT_PATTERN_COLOR_MODE)
  if (value === 'replace') return ok('replace')
  if (value === 'tint') {
    return err('invalid_argument',
      `image-pattern colorMode 'tint' is reserved for a future PR` +
      ` — use 'replace' with the optional 'tint' multiply field`)
  }
  return err('invalid_argument',
    `invalid pattern colorMode '${String(value)}'` +
    ` (expected 'replace')`)
}

const TRANSFORM_SCALE_EPSILON = 1e-6

/**
 * Validate + cache a {@link PaintTransform}. The cached `cos` / `sin`
 * and reciprocal scales are used by the per-pixel sampler to avoid
 * re-running trig and division inside the hot loop.
 *
 * Rotation is in radians; tiny / zero scale values reject so the
 * inverse mapping can't produce NaN or Infinity.
 */
const resolvePaintTransform = (
  transform: PaintTransform | undefined,
): EngineResult<ResolvedPaintTransform> => {
  if (transform === undefined) {
    return ok({
      translateX: 0, translateY: 0,
      scaleX: 1, scaleY: 1,
      rotation: 0, cos: 1, sin: 0,
      invScaleX: 1, invScaleY: 1,
    })
  }
  if (!transform || typeof transform !== 'object') {
    return err('invalid_argument', 'paint transform must be an object')
  }
  const tx = transform.translateX === undefined ? 0 : transform.translateX
  const ty = transform.translateY === undefined ? 0 : transform.translateY
  const sx = transform.scaleX === undefined ? 1 : transform.scaleX
  const sy = transform.scaleY === undefined ? 1 : transform.scaleY
  const rot = transform.rotation === undefined ? 0 : transform.rotation
  if (!finiteNumber(tx) || !finiteNumber(ty)) {
    return err('invalid_argument',
      'paint transform translate must be finite numbers')
  }
  if (!finiteNumber(sx) || !finiteNumber(sy)) {
    return err('invalid_argument',
      'paint transform scale must be finite numbers')
  }
  if (Math.abs(sx) < TRANSFORM_SCALE_EPSILON || Math.abs(sy) < TRANSFORM_SCALE_EPSILON) {
    return err('invalid_argument',
      `paint transform scale must not be zero (got scaleX=${sx}, scaleY=${sy})`)
  }
  if (!finiteNumber(rot)) {
    return err('invalid_argument',
      'paint transform rotation must be a finite number (radians)')
  }
  return ok({
    translateX: tx, translateY: ty,
    scaleX: sx, scaleY: sy,
    rotation: rot,
    cos: Math.cos(rot), sin: Math.sin(rot),
    invScaleX: 1 / sx, invScaleY: 1 / sy,
  })
}

const resolveOpacity = (
  value: number | undefined,
  field: string,
): EngineResult<number> => {
  if (value === undefined) return ok(DEFAULT_PATTERN_OPACITY)
  if (!finiteNumber(value)) {
    return err('invalid_argument',
      `${field} must be a finite number (got ${value})`)
  }
  return ok(clamp01(value))
}

const resolveProceduralPatternKind = (
  value: unknown,
): EngineResult<ProceduralPatternKind> => {
  if (value === 'dots' || value === 'stripes' || value === 'checker'
      || value === 'stars' || value === 'paper-grain') {
    return ok(value)
  }
  return err('invalid_argument',
    `invalid procedural pattern kind '${String(value)}'` +
    ` (expected 'dots' | 'stripes' | 'checker' | 'stars' | 'paper-grain')`)
}

const defaultProceduralSize = (kind: ProceduralPatternKind): number => {
  switch (kind) {
    case 'dots': return DEFAULT_PATTERN_DOT_SIZE
    case 'stripes': return DEFAULT_PATTERN_STRIPE_SIZE
    case 'checker': return DEFAULT_PATTERN_CHECKER_SIZE
    case 'stars': return DEFAULT_PATTERN_STAR_SIZE
    // paper-grain doesn't use `size`; pick something positive so the
    // resolved record stays well-formed.
    case 'paper-grain': return DEFAULT_PATTERN_DOT_SIZE
  }
}

/**
 * Validate + normalize a paint source for use by fill ops. Cheap to
 * call once per fill; expensive to call once per pixel (it sorts stops
 * and runs trig).
 *
 * The returned resolved value is what `sampleResolvedPaintSourceAtPoint`
 * expects — it skips re-validation, applies cached lengths, and assumes
 * stops are sorted.
 *
 * `context.paintImages` is required for `image-pattern` sources but is
 * otherwise ignored. Callers that only ever pass solid / gradient /
 * procedural-pattern sources may safely omit it.
 */
export const resolvePaintSource = (
  paint: PaintSource,
  context?: ResolvePaintSourceContext,
): EngineResult<ResolvedPaintSource> => {
  if (!paint || typeof paint !== 'object') {
    return err('invalid_argument', 'paint source is required')
  }
  switch (paint.kind) {
    case 'solid': return resolveSolid(paint)
    case 'linear-gradient': return resolveLinear(paint)
    case 'radial-gradient': return resolveRadial(paint)
    case 'rainbow-gradient': return resolveRainbow(paint)
    case 'procedural-pattern': return resolveProceduralPattern(paint)
    case 'image-pattern': return resolveImagePattern(paint, context)
    default:
      return err('invalid_argument',
        `unknown PaintSource kind '${(paint as { kind: string }).kind}'`)
  }
}

const resolveSolid = (
  paint: SolidPaintSource,
): EngineResult<ResolvedSolidPaintSource> => {
  const c = validateColor(paint.color)
  if (!c.ok) return c
  return ok({ kind: 'solid', color: c.value })
}

const resolveLinear = (
  paint: LinearGradientPaintSource,
): EngineResult<ResolvedLinearGradientPaintSource> => {
  if (!isFinitePoint(paint.from)) {
    return err('invalid_argument', 'linear gradient from must have finite x/y')
  }
  if (!isFinitePoint(paint.to)) {
    return err('invalid_argument', 'linear gradient to must have finite x/y')
  }
  const dx = paint.to.x - paint.from.x
  const dy = paint.to.y - paint.from.y
  const lenSq = dx * dx + dy * dy
  if (lenSq <= EPSILON) {
    return err('invalid_argument',
      'linear gradient from and to must not be identical')
  }
  const stops = normalizeGradientStops(paint.stops)
  if (!stops.ok) return stops
  const colorSpace = resolveGradientColorSpace(paint.colorSpace)
  if (!colorSpace.ok) return colorSpace
  const repeat = resolveGradientRepeatMode(paint.repeat)
  if (!repeat.ok) return repeat
  return ok({
    kind: 'linear-gradient',
    from: { x: paint.from.x, y: paint.from.y },
    to: { x: paint.to.x, y: paint.to.y },
    stops: stops.value,
    colorSpace: colorSpace.value,
    repeat: repeat.value,
    lenSq,
  })
}

const resolveRadial = (
  paint: RadialGradientPaintSource,
): EngineResult<ResolvedRadialGradientPaintSource> => {
  if (!isFinitePoint(paint.center)) {
    return err('invalid_argument', 'radial gradient center must have finite x/y')
  }
  if (!finiteNumber(paint.radius) || paint.radius <= 0) {
    return err('invalid_argument',
      `radial gradient radius must be a finite positive number (got ${paint.radius})`)
  }
  const stops = normalizeGradientStops(paint.stops)
  if (!stops.ok) return stops
  const colorSpace = resolveGradientColorSpace(paint.colorSpace)
  if (!colorSpace.ok) return colorSpace
  const repeat = resolveGradientRepeatMode(paint.repeat)
  if (!repeat.ok) return repeat
  return ok({
    kind: 'radial-gradient',
    center: { x: paint.center.x, y: paint.center.y },
    radius: paint.radius,
    stops: stops.value,
    colorSpace: colorSpace.value,
    repeat: repeat.value,
  })
}

const resolveRainbow = (
  paint: RainbowGradientPaintSource,
): EngineResult<ResolvedRainbowGradientPaintSource> => {
  if (!isFinitePoint(paint.from)) {
    return err('invalid_argument', 'rainbow gradient from must have finite x/y')
  }
  if (!isFinitePoint(paint.to)) {
    return err('invalid_argument', 'rainbow gradient to must have finite x/y')
  }
  const dx = paint.to.x - paint.from.x
  const dy = paint.to.y - paint.from.y
  const lenSq = dx * dx + dy * dy
  if (lenSq <= EPSILON) {
    return err('invalid_argument',
      'rainbow gradient from and to must not be identical')
  }
  const alpha = paint.alpha === undefined
    ? DEFAULT_RAINBOW_ALPHA
    : (finiteNumber(paint.alpha) ? clamp01(paint.alpha) : NaN)
  if (!finiteNumber(alpha)) {
    return err('invalid_argument',
      `rainbow gradient alpha must be a finite number (got ${paint.alpha})`)
  }
  const repeat = resolveGradientRepeatMode(paint.repeat)
  if (!repeat.ok) return repeat
  return ok({
    kind: 'rainbow-gradient',
    from: { x: paint.from.x, y: paint.from.y },
    to: { x: paint.to.x, y: paint.to.y },
    alpha,
    repeat: repeat.value,
    lenSq,
  })
}

const resolveProceduralPattern = (
  paint: ProceduralPatternPaintSource,
): EngineResult<ResolvedProceduralPatternPaintSource> => {
  const kind = resolveProceduralPatternKind(paint.pattern)
  if (!kind.ok) return kind
  const fg = validateColor(paint.foreground)
  if (!fg.ok) return err('invalid_argument',
    `procedural pattern foreground: ${fg.error.message}`)
  let bg: ColorRGBA | null = null
  if (paint.background !== undefined) {
    const r = validateColor(paint.background)
    if (!r.ok) return err('invalid_argument',
      `procedural pattern background: ${r.error.message}`)
    bg = r.value
  }
  // `size` and `spacing` are pattern-local pixel counts; rejecting non-
  // finite or non-positive keeps the inverse-transform math from
  // dividing by zero or producing NaN inside the per-pixel loop.
  const size = paint.size === undefined
    ? defaultProceduralSize(kind.value)
    : paint.size
  if (!finiteNumber(size) || size <= 0) {
    return err('invalid_argument',
      `procedural pattern size must be a finite positive number (got ${paint.size})`)
  }
  const spacing = paint.spacing === undefined
    ? DEFAULT_PATTERN_SPACING
    : paint.spacing
  if (!finiteNumber(spacing) || spacing <= 0) {
    return err('invalid_argument',
      `procedural pattern spacing must be a finite positive number (got ${paint.spacing})`)
  }
  const angle = paint.angle === undefined ? DEFAULT_PATTERN_ANGLE : paint.angle
  if (!finiteNumber(angle)) {
    return err('invalid_argument',
      `procedural pattern angle must be a finite number in radians (got ${paint.angle})`)
  }
  const opacity = resolveOpacity(paint.opacity, 'procedural pattern opacity')
  if (!opacity.ok) return opacity
  const transform = resolvePaintTransform(paint.transform)
  if (!transform.ok) return transform
  const repeat = resolvePatternRepeatMode(paint.repeat)
  if (!repeat.ok) return repeat
  return ok({
    kind: 'procedural-pattern',
    pattern: kind.value,
    foreground: fg.value,
    background: bg,
    size,
    spacing,
    angle,
    opacity: opacity.value,
    transform: transform.value,
    repeat: repeat.value,
  })
}

const resolveImagePattern = (
  paint: ImagePatternPaintSource,
  context: ResolvePaintSourceContext | undefined,
): EngineResult<ResolvedImagePatternPaintSource> => {
  if (typeof paint.imageId !== 'string' || paint.imageId.length === 0) {
    return err('missing_target',
      'image-pattern imageId must be a non-empty string')
  }
  if (!context || !context.paintImages) {
    return err('invalid_argument',
      'image-pattern paint source requires a paint image registry context')
  }
  // Zero-copy lookup: per-pixel sampling iterates the asset's data
  // buffer directly, so copying the whole image on every fill would
  // be a regression. The internal `getForSampling` getter is
  // documented as engine-only; the public host API
  // (`DrawingEngine.getPaintImage`) still returns a defensive copy.
  const image = context.paintImages.getForSampling(paint.imageId)
  if (!image) {
    return err('missing_target',
      `paint image '${paint.imageId}' not registered`)
  }
  const opacity = resolveOpacity(paint.opacity, 'image-pattern opacity')
  if (!opacity.ok) return opacity
  let tint: ColorRGBA | null = null
  if (paint.tint !== undefined) {
    const r = validateColor(paint.tint)
    if (!r.ok) return err('invalid_argument',
      `image-pattern tint: ${r.error.message}`)
    tint = r.value
  }
  const colorMode = resolvePatternColorMode(paint.colorMode)
  if (!colorMode.ok) return colorMode
  const transform = resolvePaintTransform(paint.transform)
  if (!transform.ok) return transform
  const repeat = resolvePatternRepeatMode(paint.repeat)
  if (!repeat.ok) return repeat
  return ok({
    kind: 'image-pattern',
    image,
    opacity: opacity.value,
    tint,
    colorMode: colorMode.value,
    transform: transform.value,
    repeat: repeat.value,
  })
}

// ---------------------------------------------------------------------------
// Pattern sampling helpers
// ---------------------------------------------------------------------------

/**
 * Inverse-map a document-space point into the paint source's local
 * frame, undoing the resolved transform. Mirror of the apply-transform
 * the host conceptually used: scale → rotate → translate. To go back
 * we subtract the translate, rotate by `-rotation`, then divide by
 * scale (multiply by the cached reciprocal).
 *
 * Result is written into the supplied output object to avoid GC churn
 * inside the per-pixel sampler hot loop.
 */
const invertTransform = (
  t: ResolvedPaintTransform,
  px: number, py: number,
  out: { x: number; y: number },
): void => {
  const sx = px - t.translateX
  const sy = py - t.translateY
  // Inverse rotation: (cos, -sin) / (sin, cos) → (cos, sin) / (-sin, cos).
  const rx = sx * t.cos + sy * t.sin
  const ry = -sx * t.sin + sy * t.cos
  out.x = rx * t.invScaleX
  out.y = ry * t.invScaleY
}

/**
 * Wrap an integer index into `[0, size)` according to the supplied
 * repeat mode. `size` must be a positive integer; the caller is
 * responsible for floor()ing the input first.
 */
const wrapIndex = (i: number, size: number, mode: PatternRepeatMode): number => {
  if (size <= 0) return 0
  switch (mode) {
    case 'clamp': {
      if (i < 0) return 0
      if (i >= size) return size - 1
      return i
    }
    case 'repeat': {
      const m = i % size
      return m < 0 ? m + size : m
    }
    case 'mirror': {
      // Period is 2*size: indices in [0, size) walk forward, indices
      // in [size, 2*size) walk back. Using a positive modulo first
      // handles negative inputs cleanly.
      const period = size * 2
      let m = i % period
      if (m < 0) m += period
      return m < size ? m : period - 1 - m
    }
  }
}

/**
 * Wrap a floating-point coordinate into `[0, size)` according to the
 * supplied repeat mode. Used for the procedural pattern sampler where
 * cell-local coordinates need to live inside a unit-cell range.
 */
const wrapFloat = (v: number, size: number, mode: PatternRepeatMode): number => {
  if (!Number.isFinite(v) || size <= 0) return 0
  switch (mode) {
    case 'clamp': {
      if (v < 0) return 0
      if (v >= size) return size - EPSILON
      return v
    }
    case 'repeat': {
      const m = v - Math.floor(v / size) * size
      return m < 0 ? m + size : m
    }
    case 'mirror': {
      const period = size * 2
      let m = v - Math.floor(v / period) * period
      if (m < 0) m += period
      return m < size ? m : period - m
    }
  }
}

/**
 * Nearest-neighbor sample from a registered paint image, with the
 * specified repeat mode applied to out-of-range coordinates. Returns
 * an RGBA in [0, 1] — the caller is responsible for applying any
 * tint / opacity / colorMode logic.
 */
const sampleImageNearest = (
  image: PaintImageAsset,
  x: number,
  y: number,
  repeat: PatternRepeatMode,
): ColorRGBA => {
  const ix = wrapIndex(Math.floor(x), image.width, repeat)
  const iy = wrapIndex(Math.floor(y), image.height, repeat)
  const idx = (iy * image.width + ix) * 4
  const data = image.data
  return {
    r: (data[idx] ?? 0) / 255,
    g: (data[idx + 1] ?? 0) / 255,
    b: (data[idx + 2] ?? 0) / 255,
    a: (data[idx + 3] ?? 0) / 255,
  }
}

/**
 * Deterministic hash of two integer coordinates → `[0, 1)`. Used by
 * the paper-grain procedural pattern. No `Math.random`: every call
 * with the same input returns the same float, so undo / redo / re-fill
 * all produce byte-identical bytes.
 *
 * The mixing constants are large primes; the bit-twiddling produces
 * acceptable visual entropy without pulling in a real hash function.
 */
const hash2D = (x: number, y: number): number => {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263
  h = (h ^ (h >>> 13)) * 1274126177
  h = h ^ (h >>> 16)
  return ((h >>> 0) & 0xffffff) / 0x1000000
}

const TRANSPARENT: ColorRGBA = { r: 0, g: 0, b: 0, a: 0 }

const sampleProceduralPattern = (
  paint: ResolvedProceduralPatternPaintSource,
  point: DocumentPoint,
): ColorRGBA => {
  // Apply both the transform's rotation and the pattern's intrinsic
  // `angle`. We bake `angle` into the pre-cached transform values by
  // composing them at sample time — could be hoisted into the
  // resolved record, but we keep it inline so callers can see the
  // separate transform vs angle paths in the source.
  const t = paint.transform
  // Subtract translate.
  const sx = point.x - t.translateX
  const sy = point.y - t.translateY
  // Combined inverse rotation: -(transform.rotation + pattern.angle).
  // Pre-compute trig up front; the pattern's `angle` is rarely
  // changed during a fill so the extra cos/sin per pixel is fine.
  const totalRotation = t.rotation + paint.angle
  const cos = totalRotation === t.rotation ? t.cos : Math.cos(totalRotation)
  const sin = totalRotation === t.rotation ? t.sin : Math.sin(totalRotation)
  const rx = sx * cos + sy * sin
  const ry = -sx * sin + sy * cos
  const lx = rx * t.invScaleX
  const ly = ry * t.invScaleY

  const fg = paint.foreground
  const bg = paint.background ?? TRANSPARENT
  const opacity = paint.opacity

  let inside = false
  switch (paint.pattern) {
    case 'dots': {
      // Each tile is `spacing` × `spacing`; the dot is a circle of
      // radius `size` centered in the tile.
      const cx = wrapFloat(lx, paint.spacing, paint.repeat) - paint.spacing / 2
      const cy = wrapFloat(ly, paint.spacing, paint.repeat) - paint.spacing / 2
      inside = (cx * cx + cy * cy) <= paint.size * paint.size
      break
    }
    case 'stripes': {
      // Tile period = `spacing`, filled width = `size`. Walk the local
      // x axis only; rotation lives in the inverse transform we
      // already applied.
      const m = wrapFloat(lx, paint.spacing, paint.repeat)
      inside = m < paint.size
      break
    }
    case 'checker': {
      const ix = Math.floor(lx / paint.size)
      const iy = Math.floor(ly / paint.size)
      // `(ix + iy) & 1` gives the checker parity, but we want
      // identical output for negative cells too — the bitwise AND
      // already handles negatives correctly because the JS spec
      // converts to int32 first.
      inside = ((ix + iy) & 1) === 0
      break
    }
    case 'stars': {
      // Simple plus / cross shape inside a `spacing` × `spacing` cell.
      // Yields obvious-looking stars without needing a polygon
      // rasterizer. The half-size of each arm is `paint.size`.
      const cx = wrapFloat(lx, paint.spacing, paint.repeat) - paint.spacing / 2
      const cy = wrapFloat(ly, paint.spacing, paint.repeat) - paint.spacing / 2
      const arm = paint.size
      const half = arm / 2
      const horizArm = Math.abs(cy) <= half && Math.abs(cx) <= arm
      const vertArm = Math.abs(cx) <= half && Math.abs(cy) <= arm
      // Diagonal accents — a small square at 45° inside the cross
      // gives a more star-like silhouette than a plain plus.
      const dArm = (Math.abs(cx) + Math.abs(cy)) <= arm * 0.85
        && Math.abs(cx) <= arm * 0.7 && Math.abs(cy) <= arm * 0.7
      inside = horizArm || vertArm || dArm
      break
    }
    case 'paper-grain': {
      // Deterministic noise modulates between bg and fg. Hash the
      // floored local coordinate so the grain is stable per pixel and
      // survives repeats / re-fills. No `size` / `spacing` math —
      // grain is a per-pixel thing.
      const ix = Math.floor(lx)
      const iy = Math.floor(ly)
      const n = hash2D(ix, iy)
      // Low-amplitude mix towards foreground. The threshold here is
      // tuned for visible-but-subtle grain.
      const mix = 0.25 + n * 0.5
      const r = bg.r + (fg.r - bg.r) * mix
      const g = bg.g + (fg.g - bg.g) * mix
      const b = bg.b + (fg.b - bg.b) * mix
      // For paper-grain we always emit a solid pixel (no transparent
      // gaps). When background is omitted we collapse to fg-only.
      const a = paint.background === null
        ? fg.a * opacity
        : (bg.a + (fg.a - bg.a) * mix) * opacity
      return { r, g, b, a: clamp01(a) }
    }
  }
  if (inside) {
    return { r: fg.r, g: fg.g, b: fg.b, a: clamp01(fg.a * opacity) }
  }
  return { r: bg.r, g: bg.g, b: bg.b, a: clamp01(bg.a * opacity) }
}

const _scratchUV = { x: 0, y: 0 }

const sampleImagePattern = (
  paint: ResolvedImagePatternPaintSource,
  point: DocumentPoint,
): ColorRGBA => {
  invertTransform(paint.transform, point.x, point.y, _scratchUV)
  const sample = sampleImageNearest(
    paint.image, _scratchUV.x, _scratchUV.y, paint.repeat,
  )
  let r = sample.r, g = sample.g, b = sample.b, a = sample.a
  // colorMode: 'replace' is the only value v1 accepts; the optional
  // tint is a multiply against the sampled image color.
  if (paint.tint) {
    r *= paint.tint.r
    g *= paint.tint.g
    b *= paint.tint.b
    a *= paint.tint.a
  }
  a *= paint.opacity
  return { r, g, b, a: clamp01(a) }
}

// ---------------------------------------------------------------------------
// Sampling
// ---------------------------------------------------------------------------

/** Sample a resolved paint source at a document-space point. Hot path. */
export const sampleResolvedPaintSourceAtPoint = (
  paint: ResolvedPaintSource,
  point: DocumentPoint,
): ColorRGBA => {
  switch (paint.kind) {
    case 'solid':
      return paint.color
    case 'linear-gradient': {
      const dx = paint.to.x - paint.from.x
      const dy = paint.to.y - paint.from.y
      const px = point.x - paint.from.x
      const py = point.y - paint.from.y
      const t = (px * dx + py * dy) / paint.lenSq
      return sampleGradientStops(paint.stops, applyRepeat(t, paint.repeat), paint.colorSpace)
    }
    case 'radial-gradient': {
      const dx = point.x - paint.center.x
      const dy = point.y - paint.center.y
      const t = Math.sqrt(dx * dx + dy * dy) / paint.radius
      return sampleGradientStops(paint.stops, applyRepeat(t, paint.repeat), paint.colorSpace)
    }
    case 'rainbow-gradient': {
      const dx = paint.to.x - paint.from.x
      const dy = paint.to.y - paint.from.y
      const px = point.x - paint.from.x
      const py = point.y - paint.from.y
      const t = (px * dx + py * dy) / paint.lenSq
      const wrapped = applyRepeat(t, paint.repeat)
      const c = hsvToSrgb(wrapped * 360, 1, 1)
      return { r: c.r, g: c.g, b: c.b, a: paint.alpha }
    }
    case 'procedural-pattern':
      return sampleProceduralPattern(paint, point)
    case 'image-pattern':
      return sampleImagePattern(paint, point)
  }
}

/**
 * Convenience: validate + sample. Use for tests / one-off lookups; do
 * NOT call from a per-pixel hot loop — it re-runs validation and
 * stop-sorting every call.
 *
 * For image-pattern paint sources, pass a `context.paintImages`
 * registry so the resolver can look up the asset by id.
 */
export const samplePaintSourceAtPoint = (input: {
  readonly paint: PaintSource
  readonly point: DocumentPoint
  readonly context?: ResolvePaintSourceContext
}): EngineResult<ColorRGBA> => {
  const resolved = resolvePaintSource(input.paint, input.context)
  if (!resolved.ok) return resolved
  if (!isFinitePoint(input.point)) {
    return err('invalid_argument', 'sample point must have finite x/y')
  }
  return ok(sampleResolvedPaintSourceAtPoint(resolved.value, input.point))
}

/**
 * Convert a sampled color to RGBA8 bytes. Mirrors `colorRGBAToBytes` in
 * the fill algorithm but lives here so the sampler can be used outside
 * the fill module without pulling in the whole algorithm.
 */
export const sampledColorToBytes = (
  color: ColorRGBA,
): { r: number; g: number; b: number; a: number } => ({
  r: Math.round(clamp01(color.r) * 255),
  g: Math.round(clamp01(color.g) * 255),
  b: Math.round(clamp01(color.b) * 255),
  a: Math.round(clamp01(color.a) * 255),
})

/**
 * Single representative color for a resolved PaintSource. Used by
 * paths that fundamentally need one color value — the optimized
 * solid stamp renderer (which only sees solid paint), the watercolor
 * K/S `custom-rgb` preset, and FX hooks reading a stroke's broadcast
 * color. The masked-source CPU path samples per-pixel and never
 * consults this — it goes directly through
 * {@link sampleResolvedPaintSourceAtPoint}.
 *
 *   - solid              → the paint's color
 *   - linear / radial    → the first stop's color
 *   - rainbow            → opaque red (the rainbow's hue origin)
 *   - procedural-pattern → the foreground color
 *   - image-pattern      → the optional tint, falling back to opaque white
 */
export const representativeColorFromResolvedPaint = (
  paint: ResolvedPaintSource,
): ColorRGBA => {
  switch (paint.kind) {
    case 'solid':
      return paint.color
    case 'linear-gradient':
    case 'radial-gradient':
      return paint.stops[0]?.color ?? { r: 0, g: 0, b: 0, a: 1 }
    case 'rainbow-gradient':
      return { r: 1, g: 0, b: 0, a: paint.alpha }
    case 'procedural-pattern':
      return paint.foreground
    case 'image-pattern':
      return paint.tint ?? { r: 1, g: 1, b: 1, a: 1 }
  }
}
