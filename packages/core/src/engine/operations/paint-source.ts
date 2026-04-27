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
} from '../../types/fill.js'
import {
  DEFAULT_GRADIENT_COLOR_SPACE, DEFAULT_GRADIENT_REPEAT_MODE,
  DEFAULT_RAINBOW_ALPHA,
} from '../../types/fill.js'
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

export type ResolvedPaintSource =
  | ResolvedSolidPaintSource
  | ResolvedLinearGradientPaintSource
  | ResolvedRadialGradientPaintSource
  | ResolvedRainbowGradientPaintSource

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
 * Validate + normalize a paint source for use by fill ops. Cheap to
 * call once per fill; expensive to call once per pixel (it sorts stops).
 *
 * The returned resolved value is what `sampleResolvedPaintSourceAtPoint`
 * expects — it skips re-validation, applies cached lengths, and assumes
 * stops are sorted.
 */
export const resolvePaintSource = (
  paint: PaintSource,
): EngineResult<ResolvedPaintSource> => {
  if (!paint || typeof paint !== 'object') {
    return err('invalid_argument', 'paint source is required')
  }
  switch (paint.kind) {
    case 'solid': return resolveSolid(paint)
    case 'linear-gradient': return resolveLinear(paint)
    case 'radial-gradient': return resolveRadial(paint)
    case 'rainbow-gradient': return resolveRainbow(paint)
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
  }
}

/**
 * Convenience: validate + sample. Use for tests / one-off lookups; do
 * NOT call from a per-pixel hot loop — it re-runs validation and
 * stop-sorting every call.
 */
export const samplePaintSourceAtPoint = (input: {
  readonly paint: PaintSource
  readonly point: DocumentPoint
}): EngineResult<ColorRGBA> => {
  const resolved = resolvePaintSource(input.paint)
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
