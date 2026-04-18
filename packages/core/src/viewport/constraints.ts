import type { Vec2 } from '../types/primitives.js'
import type { ViewportConstraints, ViewportState } from '../types/viewport.js'
import { clamp } from '../util/math.js'

export const defaultViewportConstraints: ViewportConstraints = {
  minScale: 0.05,
  maxScale: 32,
  rotationEnabled: false,
  boundsMode: 'none',
}

export const clampScale = (scale: number, c: ViewportConstraints): number =>
  clamp(scale, c.minScale, c.maxScale)

/**
 * Compute axis-aligned translation bounds that keep the document within the
 * viewport per the requested bounds mode. Returns the translation to apply
 * (same reference if unchanged). Rotation is ignored for pan-bounds math;
 * unrotated bounds are the stable, predictable interpretation.
 *
 * `padding` widens the allowable translation on every side (in viewport-pixel
 * space). `elastic` permits an extra 25% beyond hard bounds.
 */
export const applyPanBounds = (state: ViewportState, c: ViewportConstraints): Vec2 => {
  if (c.boundsMode === 'none') return state.translation
  const padding = c.padding ?? 0
  const vpW = state.viewportSize.width
  const vpH = state.viewportSize.height
  const docW = state.documentSize.width * state.scale
  const docH = state.documentSize.height * state.scale

  const { minX, maxX } = axisBounds(vpW, docW, padding)
  const { minX: minY, maxX: maxY } = axisBounds(vpH, docH, padding)

  const slackX = c.boundsMode === 'elastic' ? (maxX - minX) * 0.25 : 0
  const slackY = c.boundsMode === 'elastic' ? (maxY - minY) * 0.25 : 0

  const tx = clamp(state.translation.x, minX - slackX, maxX + slackX)
  const ty = clamp(state.translation.y, minY - slackY, maxY + slackY)

  if (tx === state.translation.x && ty === state.translation.y) return state.translation
  return { x: tx, y: ty }
}

/**
 * One-axis translation range such that the scaled document stays inside the
 * viewport. When the document is smaller than the viewport on this axis, the
 * translation is pinned so the document sits inside the viewport rather than
 * being allowed to slide offscreen.
 */
const axisBounds = (viewport: number, scaledDoc: number, padding: number): { minX: number; maxX: number } => {
  if (scaledDoc <= viewport) {
    const lo = -padding
    const hi = viewport - scaledDoc + padding
    return { minX: Math.min(lo, hi), maxX: Math.max(lo, hi) }
  }
  const lo = viewport - scaledDoc - padding
  const hi = padding
  return { minX: lo, maxX: hi }
}
