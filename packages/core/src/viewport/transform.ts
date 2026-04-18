import type { AffineMatrix, DocumentPoint, ScreenPoint, Vec2, ViewportPoint } from '../types/primitives.js'
import type { ViewportState, ViewportTransform } from '../types/viewport.js'
import { mat3 } from '../util/math.js'

/**
 * Build the document → viewport (CSS-pixel) matrix for a viewport state.
 * Order: doc → translate(-doc-anchor) → scale → rotate → translate(viewport-anchor)
 *
 * The viewport state stores a translation in viewport-pixel space and treats
 * (0,0) of the document as the rotation/scale origin, then applies the
 * translation.
 */
export const composeViewportMatrix = (state: ViewportState): AffineMatrix => {
  const t = mat3.translate(state.translation.x, state.translation.y)
  const r = mat3.rotate(state.rotation)
  const s = mat3.scale(state.scale, state.scale)
  return mat3.multiply(t, mat3.multiply(r, s))
}

export const buildViewportTransform = (state: ViewportState): ViewportTransform => {
  const matrix = composeViewportMatrix(state)
  return { matrix, inverse: mat3.invert(matrix) }
}

export const documentToViewport = (transform: ViewportTransform, p: DocumentPoint): ViewportPoint =>
  mat3.apply(transform.matrix, p)

export const viewportToDocument = (transform: ViewportTransform, p: ViewportPoint): DocumentPoint =>
  mat3.apply(transform.inverse, p)

// Screen-space conversions account for device-pixel-ratio. "Screen" here means
// physical device pixels (what the backbuffer ultimately addresses); "viewport"
// is CSS/logical pixels (what browser input events report).
export const documentToScreen = (
  transform: ViewportTransform,
  p: DocumentPoint,
  devicePixelRatio = 1,
): ScreenPoint => {
  const v = mat3.apply(transform.matrix, p)
  return devicePixelRatio === 1 ? v : { x: v.x * devicePixelRatio, y: v.y * devicePixelRatio }
}

export const screenToDocument = (
  transform: ViewportTransform,
  p: ScreenPoint,
  devicePixelRatio = 1,
): DocumentPoint =>
  devicePixelRatio === 1
    ? mat3.apply(transform.inverse, p)
    : mat3.apply(transform.inverse, { x: p.x / devicePixelRatio, y: p.y / devicePixelRatio })

export const apply = (m: AffineMatrix, p: Vec2): Vec2 => mat3.apply(m, p)
export const invertMatrix = (m: AffineMatrix): AffineMatrix => mat3.invert(m)

/**
 * Axis-aligned bounding rect in document space of the viewport window (the
 * visible region). Useful for minimap and viewport-culling.
 */
export const visibleDocumentRect = (
  transform: ViewportTransform,
  viewportSize: { readonly width: number; readonly height: number },
): { x: number; y: number; width: number; height: number } => {
  const corners: ViewportPoint[] = [
    { x: 0, y: 0 },
    { x: viewportSize.width, y: 0 },
    { x: viewportSize.width, y: viewportSize.height },
    { x: 0, y: viewportSize.height },
  ]
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const c of corners) {
    const p = mat3.apply(transform.inverse, c)
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}
