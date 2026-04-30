/**
 * Reusable PaintSource factories for lab strips. Each factory takes
 * the strip rect (document-space) and returns a fully-formed
 * `PaintSource`. Keeping these in one module means every step's lab
 * spec can show a real gradient / rainbow / pattern stroke without
 * repeating the math.
 */

import type {
  ColorRGBA, GradientStop, PaintSource, ProceduralPatternKind,
} from '@drawtopia/engine-core'
import type { LabStripRect } from './lab-types.js'

const DEFAULT_RAINBOW_STOPS: readonly GradientStop[] = [
  { offset: 0.00, color: { r: 0.92, g: 0.18, b: 0.18, a: 1 } },
  { offset: 0.20, color: { r: 0.94, g: 0.65, b: 0.18, a: 1 } },
  { offset: 0.40, color: { r: 0.96, g: 0.91, b: 0.20, a: 1 } },
  { offset: 0.60, color: { r: 0.20, g: 0.78, b: 0.30, a: 1 } },
  { offset: 0.80, color: { r: 0.20, g: 0.42, b: 0.92, a: 1 } },
  { offset: 1.00, color: { r: 0.62, g: 0.20, b: 0.92, a: 1 } },
]

/**
 * Linear gradient from the strip's left edge to its right edge.
 * Useful for "color flows along the stroke" visualizations under
 * document sampling — the stroke stays straight in the lab so the
 * gradient lines up with stroke direction.
 */
export const horizontalLinearGradient = (
  stops: readonly GradientStop[] = DEFAULT_RAINBOW_STOPS,
) => (rect: LabStripRect): PaintSource => ({
  kind: 'linear-gradient',
  from: { x: rect.x + 16, y: rect.y + rect.height / 2 },
  to: { x: rect.x + rect.width - 16, y: rect.y + rect.height / 2 },
  stops,
})

export const verticalLinearGradient = (
  a: ColorRGBA, b: ColorRGBA,
) => (rect: LabStripRect): PaintSource => ({
  kind: 'linear-gradient',
  from: { x: rect.x + rect.width / 2, y: rect.y + 4 },
  to: { x: rect.x + rect.width / 2, y: rect.y + rect.height - 4 },
  stops: [
    { offset: 0, color: a },
    { offset: 1, color: b },
  ],
})

export const radialGradient = (
  inner: ColorRGBA, outer: ColorRGBA,
) => (rect: LabStripRect): PaintSource => ({
  kind: 'radial-gradient',
  center: { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 },
  radius: Math.max(rect.width, rect.height) / 2,
  stops: [
    { offset: 0, color: inner },
    { offset: 1, color: outer },
  ],
})

export const horizontalRainbow = () => (rect: LabStripRect): PaintSource => ({
  kind: 'rainbow-gradient',
  from: { x: rect.x + 16, y: rect.y + rect.height / 2 },
  to: { x: rect.x + rect.width - 16, y: rect.y + rect.height / 2 },
  alpha: 1,
})

export const proceduralPattern = (
  pattern: ProceduralPatternKind,
  fg: ColorRGBA,
  size = 6,
  spacing = 12,
) => (_rect: LabStripRect): PaintSource => ({
  kind: 'procedural-pattern',
  pattern,
  foreground: fg,
  size,
  spacing,
})

export const RAINBOW_STOPS = DEFAULT_RAINBOW_STOPS
