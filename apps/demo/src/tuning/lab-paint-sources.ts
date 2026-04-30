/**
 * Reusable PaintSource factories for lab strips. Each factory takes
 * the strip rect (document-space) + a params bag (set per-strip via
 * `paintSourceControls`) and returns a fully-formed `PaintSource`.
 *
 * Keeping these in one module means every step's lab spec can show
 * a real gradient / rainbow / pattern stroke without repeating the
 * math, and exposing every meaningful PaintSource knob gives the
 * user something to tune beyond just brush size + opacity.
 */

import type {
  ColorRGBA, GradientRepeatMode, PaintSource, PatternRepeatMode,
  ProceduralPatternKind,
} from '@drawtopia/engine-core'
import type {
  LabPaintSourceControl, LabPaintSourceFactory, LabPaintSourceParams,
  LabStripRect,
} from './lab-types.js'

const HEX_PATTERN = /^#?([\da-f]{6})$/i

const hexToColor = (hex: string, alpha = 1): ColorRGBA => {
  const m = hex.match(HEX_PATTERN)
  if (!m) return { r: 0, g: 0, b: 0, a: alpha }
  const v = parseInt(m[1]!, 16)
  return {
    r: ((v >> 16) & 0xff) / 255,
    g: ((v >> 8) & 0xff) / 255,
    b: (v & 0xff) / 255,
    a: alpha,
  }
}

const numParam = (params: LabPaintSourceParams, id: string, fallback: number): number => {
  const v = params[id]
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

const strParam = <T extends string>(
  params: LabPaintSourceParams, id: string, fallback: T,
): T => {
  const v = params[id]
  return typeof v === 'string' ? (v as T) : fallback
}

const colorParam = (params: LabPaintSourceParams, id: string, fallback: string, alpha = 1): ColorRGBA => {
  const v = params[id]
  return hexToColor(typeof v === 'string' ? v : fallback, alpha)
}

const REPEAT_OPTIONS: readonly { value: GradientRepeatMode; label: string }[] = [
  { value: 'clamp', label: 'Clamp' },
  { value: 'repeat', label: 'Repeat' },
  { value: 'mirror', label: 'Mirror' },
]

const PATTERN_REPEAT_OPTIONS: readonly { value: PatternRepeatMode; label: string }[] = [
  { value: 'repeat', label: 'Repeat' },
  { value: 'mirror', label: 'Mirror' },
  { value: 'clamp', label: 'Clamp' },
]

const COLOR_SPACE_OPTIONS = [
  { value: 'srgb', label: 'sRGB' },
  { value: 'linear-rgb', label: 'Linear RGB' },
] as const

// ---------------------------------------------------------------------------
// Linear gradient
// ---------------------------------------------------------------------------

/**
 * Two-stop linear gradient. Exposes:
 *  - `colorA` / `colorB`        — the two endpoint colors
 *  - `extent`                   — fraction of the strip the gradient
 *                                 covers (0.05 = steep transition,
 *                                 1.0 = full-strip slow gradient)
 *  - `position`                 — center of the gradient as a fraction
 *                                 along the strip (0..1)
 *  - `direction`                — horizontal / vertical / diagonal
 *  - `repeat`                   — clamp / repeat / mirror outside the
 *                                 declared range
 *  - `colorSpace`               — sRGB or linear-RGB interpolation
 */
const withControls = (
  fn: (rect: LabStripRect, params: LabPaintSourceParams) => PaintSource,
  controls: readonly LabPaintSourceControl[],
): LabPaintSourceFactory => Object.assign(fn, { defaultControls: controls })

export const linearGradient = (overrides?: {
  colorA?: string
  colorB?: string
  extent?: number
  position?: number
  direction?: 'horizontal' | 'vertical' | 'diagonal'
  repeat?: GradientRepeatMode
  colorSpace?: 'srgb' | 'linear-rgb'
}): LabPaintSourceFactory => withControls((rect, params) => {
  const colorA = colorParam(params, 'colorA', overrides?.colorA ?? '#e63232')
  const colorB = colorParam(params, 'colorB', overrides?.colorB ?? '#326be8')
  const extent = numParam(params, 'extent', overrides?.extent ?? 1.0)
  const position = numParam(params, 'position', overrides?.position ?? 0.5)
  const direction = strParam(params, 'direction', overrides?.direction ?? 'horizontal')
  const repeat = strParam(params, 'repeat', overrides?.repeat ?? 'clamp') as GradientRepeatMode
  const colorSpace = strParam(params, 'colorSpace', overrides?.colorSpace ?? 'srgb') as 'srgb' | 'linear-rgb'

  const cx = rect.x + rect.width * position
  const cy = rect.y + rect.height * position
  const halfX = (rect.width * extent) / 2
  const halfY = (rect.height * extent) / 2
  let from: { x: number; y: number }
  let to: { x: number; y: number }
  if (direction === 'vertical') {
    from = { x: cx, y: cy - halfY }
    to = { x: cx, y: cy + halfY }
  } else if (direction === 'diagonal') {
    from = { x: cx - halfX, y: cy - halfY }
    to = { x: cx + halfX, y: cy + halfY }
  } else {
    from = { x: cx - halfX, y: cy }
    to = { x: cx + halfX, y: cy }
  }
  return {
    kind: 'linear-gradient',
    from, to,
    stops: [
      { offset: 0, color: colorA },
      { offset: 1, color: colorB },
    ],
    colorSpace,
    repeat,
  }
}, linearGradientControls(overrides))

export const linearGradientControls = (overrides?: {
  colorA?: string
  colorB?: string
  extent?: number
  position?: number
  direction?: 'horizontal' | 'vertical' | 'diagonal'
  repeat?: GradientRepeatMode
  colorSpace?: 'srgb' | 'linear-rgb'
}): readonly LabPaintSourceControl[] => [
  { kind: 'color', id: 'colorA', label: 'Color A', defaultValue: overrides?.colorA ?? '#e63232' },
  { kind: 'color', id: 'colorB', label: 'Color B', defaultValue: overrides?.colorB ?? '#326be8' },
  {
    kind: 'slider', id: 'extent', label: 'Extent (0..1)',
    min: 0.05, max: 2, step: 0.01, defaultValue: overrides?.extent ?? 1.0,
  },
  {
    kind: 'slider', id: 'position', label: 'Center (0..1)',
    min: 0, max: 1, step: 0.01, defaultValue: overrides?.position ?? 0.5,
  },
  {
    kind: 'select', id: 'direction', label: 'Direction',
    options: [
      { value: 'horizontal', label: 'Horizontal' },
      { value: 'vertical', label: 'Vertical' },
      { value: 'diagonal', label: 'Diagonal' },
    ],
    defaultValue: overrides?.direction ?? 'horizontal',
  },
  {
    kind: 'select', id: 'repeat', label: 'Repeat',
    options: [...REPEAT_OPTIONS],
    defaultValue: overrides?.repeat ?? 'clamp',
  },
  {
    kind: 'select', id: 'colorSpace', label: 'Color space',
    options: [...COLOR_SPACE_OPTIONS],
    defaultValue: overrides?.colorSpace ?? 'srgb',
  },
]

// ---------------------------------------------------------------------------
// Radial gradient
// ---------------------------------------------------------------------------

export const radialGradient = (overrides?: {
  innerColor?: string
  outerColor?: string
  radiusScale?: number
  centerOffsetX?: number
  centerOffsetY?: number
  repeat?: GradientRepeatMode
}): LabPaintSourceFactory => withControls((rect, params) => {
  const inner = colorParam(params, 'innerColor', overrides?.innerColor ?? '#f5e833')
  const outer = colorParam(params, 'outerColor', overrides?.outerColor ?? '#9e33ed')
  const radiusScale = numParam(params, 'radiusScale', overrides?.radiusScale ?? 1.0)
  const offX = numParam(params, 'centerOffsetX', overrides?.centerOffsetX ?? 0)
  const offY = numParam(params, 'centerOffsetY', overrides?.centerOffsetY ?? 0)
  const repeat = strParam(params, 'repeat', overrides?.repeat ?? 'clamp') as GradientRepeatMode

  return {
    kind: 'radial-gradient',
    center: {
      x: rect.x + rect.width / 2 + offX * rect.width / 2,
      y: rect.y + rect.height / 2 + offY * rect.height / 2,
    },
    radius: (Math.max(rect.width, rect.height) / 2) * radiusScale,
    stops: [
      { offset: 0, color: inner },
      { offset: 1, color: outer },
    ],
    repeat,
  }
}, radialGradientControls(overrides))

export const radialGradientControls = (overrides?: {
  innerColor?: string
  outerColor?: string
  radiusScale?: number
  centerOffsetX?: number
  centerOffsetY?: number
  repeat?: GradientRepeatMode
}): readonly LabPaintSourceControl[] => [
  { kind: 'color', id: 'innerColor', label: 'Inner color', defaultValue: overrides?.innerColor ?? '#f5e833' },
  { kind: 'color', id: 'outerColor', label: 'Outer color', defaultValue: overrides?.outerColor ?? '#9e33ed' },
  {
    kind: 'slider', id: 'radiusScale', label: 'Radius scale',
    min: 0.1, max: 4, step: 0.05, defaultValue: overrides?.radiusScale ?? 1.0,
  },
  {
    kind: 'slider', id: 'centerOffsetX', label: 'Center X (-1..1)',
    min: -1, max: 1, step: 0.05, defaultValue: overrides?.centerOffsetX ?? 0,
  },
  {
    kind: 'slider', id: 'centerOffsetY', label: 'Center Y (-1..1)',
    min: -1, max: 1, step: 0.05, defaultValue: overrides?.centerOffsetY ?? 0,
  },
  {
    kind: 'select', id: 'repeat', label: 'Repeat',
    options: [...REPEAT_OPTIONS],
    defaultValue: overrides?.repeat ?? 'clamp',
  },
]

// ---------------------------------------------------------------------------
// Rainbow gradient
// ---------------------------------------------------------------------------

export const rainbowGradient = (overrides?: {
  alpha?: number
  extent?: number
  position?: number
  direction?: 'horizontal' | 'vertical'
  repeat?: GradientRepeatMode
}): LabPaintSourceFactory => withControls((rect, params) => {
  const alpha = numParam(params, 'alpha', overrides?.alpha ?? 1)
  const extent = numParam(params, 'extent', overrides?.extent ?? 1)
  const position = numParam(params, 'position', overrides?.position ?? 0.5)
  const direction = strParam(params, 'direction', overrides?.direction ?? 'horizontal') as 'horizontal' | 'vertical'
  const repeat = strParam(params, 'repeat', overrides?.repeat ?? 'clamp') as GradientRepeatMode

  const cx = rect.x + rect.width * position
  const cy = rect.y + rect.height * position
  const halfX = (rect.width * extent) / 2
  const halfY = (rect.height * extent) / 2
  const from = direction === 'vertical' ? { x: cx, y: cy - halfY } : { x: cx - halfX, y: cy }
  const to = direction === 'vertical' ? { x: cx, y: cy + halfY } : { x: cx + halfX, y: cy }
  return {
    kind: 'rainbow-gradient',
    from, to,
    alpha,
    repeat,
  }
}, rainbowGradientControls(overrides))

export const rainbowGradientControls = (overrides?: {
  alpha?: number
  extent?: number
  position?: number
  direction?: 'horizontal' | 'vertical'
  repeat?: GradientRepeatMode
}): readonly LabPaintSourceControl[] => [
  {
    kind: 'slider', id: 'alpha', label: 'Alpha',
    min: 0, max: 1, step: 0.01, defaultValue: overrides?.alpha ?? 1,
  },
  {
    kind: 'slider', id: 'extent', label: 'Extent (0..1)',
    min: 0.05, max: 2, step: 0.01, defaultValue: overrides?.extent ?? 1,
  },
  {
    kind: 'slider', id: 'position', label: 'Center (0..1)',
    min: 0, max: 1, step: 0.01, defaultValue: overrides?.position ?? 0.5,
  },
  {
    kind: 'select', id: 'direction', label: 'Direction',
    options: [
      { value: 'horizontal', label: 'Horizontal' },
      { value: 'vertical', label: 'Vertical' },
    ],
    defaultValue: overrides?.direction ?? 'horizontal',
  },
  {
    kind: 'select', id: 'repeat', label: 'Repeat',
    options: [...REPEAT_OPTIONS],
    defaultValue: overrides?.repeat ?? 'clamp',
  },
]

// ---------------------------------------------------------------------------
// Procedural pattern
// ---------------------------------------------------------------------------

/**
 * Mathematical pattern. Exposes the actual pattern parameters:
 *  - `foreground` / `background`
 *  - `size`           — pattern-local feature size (dot radius,
 *                       stripe width, checker square edge, etc.)
 *  - `spacing`        — tile period
 *  - `angle`          — rotation in degrees (converted to radians for
 *                       the engine)
 *  - `opacity`
 *  - `repeat`         — repeat / mirror / clamp outside the pattern
 *
 * `pattern` is selected per-strip by the lab spec, but the user can
 * also override it via the `pattern` control if the spec exposes it.
 */
export const proceduralPattern = (
  defaultKind: ProceduralPatternKind,
  overrides?: {
    foreground?: string
    background?: string
    size?: number
    spacing?: number
    angle?: number
    opacity?: number
    repeat?: PatternRepeatMode
  },
): LabPaintSourceFactory => withControls((_rect, params) => {
  const kind = strParam(params, 'pattern', defaultKind) as ProceduralPatternKind
  const foreground = colorParam(params, 'foreground', overrides?.foreground ?? '#202020')
  const backgroundHex = strParam(params, 'background', overrides?.background ?? 'transparent')
  const background = backgroundHex === 'transparent'
    ? undefined
    : colorParam(params, 'background', backgroundHex)
  const size = numParam(params, 'size', overrides?.size ?? 6)
  const spacing = numParam(params, 'spacing', overrides?.spacing ?? 14)
  const angleDeg = numParam(params, 'angle', overrides?.angle ?? 0)
  const opacity = numParam(params, 'opacity', overrides?.opacity ?? 1)
  const repeat = strParam(params, 'repeat', overrides?.repeat ?? 'repeat') as PatternRepeatMode

  return {
    kind: 'procedural-pattern',
    pattern: kind,
    foreground,
    ...(background ? { background } : {}),
    size,
    spacing,
    angle: (angleDeg * Math.PI) / 180,
    opacity,
    repeat,
  }
}, proceduralPatternControls({ ...overrides, pattern: defaultKind }))

export const proceduralPatternControls = (overrides?: {
  pattern?: ProceduralPatternKind
  foreground?: string
  background?: string
  size?: number
  spacing?: number
  angle?: number
  opacity?: number
  repeat?: PatternRepeatMode
  /** Set to false to omit the pattern-kind select. */
  includePatternSelect?: boolean
}): readonly LabPaintSourceControl[] => {
  const list: LabPaintSourceControl[] = []
  if (overrides?.includePatternSelect !== false) {
    list.push({
      kind: 'select', id: 'pattern', label: 'Pattern kind',
      options: [
        { value: 'dots', label: 'Dots' },
        { value: 'stripes', label: 'Stripes' },
        { value: 'checker', label: 'Checker' },
        { value: 'stars', label: 'Stars' },
        { value: 'paper-grain', label: 'Paper grain' },
      ],
      defaultValue: overrides?.pattern ?? 'dots',
    })
  }
  list.push({ kind: 'color', id: 'foreground', label: 'Foreground', defaultValue: overrides?.foreground ?? '#202020' })
  list.push({
    kind: 'select', id: 'background', label: 'Background',
    options: [
      { value: 'transparent', label: 'Transparent' },
      { value: '#ffffff', label: 'White' },
      { value: '#101010', label: 'Black' },
      { value: '#fff5e0', label: 'Cream' },
    ],
    defaultValue: overrides?.background ?? 'transparent',
  })
  list.push({
    kind: 'slider', id: 'size', label: 'Pattern size',
    min: 1, max: 32, step: 1, defaultValue: overrides?.size ?? 6, unit: 'px',
  })
  list.push({
    kind: 'slider', id: 'spacing', label: 'Pattern spacing',
    min: 2, max: 64, step: 1, defaultValue: overrides?.spacing ?? 14, unit: 'px',
  })
  list.push({
    kind: 'slider', id: 'angle', label: 'Angle',
    min: 0, max: 180, step: 1, defaultValue: overrides?.angle ?? 0, unit: '°',
  })
  list.push({
    kind: 'slider', id: 'opacity', label: 'Pattern opacity',
    min: 0, max: 1, step: 0.01, defaultValue: overrides?.opacity ?? 1,
  })
  list.push({
    kind: 'select', id: 'repeat', label: 'Repeat',
    options: [...PATTERN_REPEAT_OPTIONS],
    defaultValue: overrides?.repeat ?? 'repeat',
  })
  return list
}

// ---------------------------------------------------------------------------
// Solid PaintSource — exposes color + alpha so the user can tune.
// ---------------------------------------------------------------------------

export const solidPaint = (overrides?: { color?: string; alpha?: number }): LabPaintSourceFactory =>
  withControls((_rect, params) => ({
    kind: 'solid',
    color: colorParam(
      params, 'color', overrides?.color ?? '#e63232',
      numParam(params, 'alpha', overrides?.alpha ?? 1),
    ),
  }), solidPaintControls(overrides))

export const solidPaintControls = (overrides?: {
  color?: string
  alpha?: number
}): readonly LabPaintSourceControl[] => [
  { kind: 'color', id: 'color', label: 'Color', defaultValue: overrides?.color ?? '#e63232' },
  {
    kind: 'slider', id: 'alpha', label: 'Alpha',
    min: 0, max: 1, step: 0.01, defaultValue: overrides?.alpha ?? 1,
  },
]
