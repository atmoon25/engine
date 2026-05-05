import type { AffineMatrix, DocumentPoint, ScreenPoint, Vec2, ViewportPoint } from '../types/primitives.js'
import type { ViewportState, ViewportTransform } from '../types/viewport.js'
import { mat3 } from '../util/math.js'

/**
 * Build the document → viewport (CSS-pixel) matrix for a viewport state.
 *
 * Normal mode (mirrorX = false):
 *   screen = translate(tx, ty) * rotate(r) * scale(s) * doc
 *
 * Mirrored mode (mirrorX = true):
 *   The document is horizontally flipped around a vertical line through the
 *   document's center. This is equivalent to:
 *     translate(tx + docW*scale, ty) * scale(-scale, scale) * rotate(r) * doc
 *   where docW is the document width in logical pixels.
 *
 *   Mathematically:
 *     screenX = tx + docW*scale + (-scale) * (docX*cos(r) - docY*sin(r))
 *     screenY = ty + scale * (docX*sin(r) + docY*cos(r))
 *
 *   For r=0 (no rotation):
 *     screenX = tx + docW*scale - scale*docX = tx + scale*(docW - docX)
 *     screenY = ty + scale*docY
 *
 *   The inverse of the mirrored matrix correctly maps screen points to
 *   document coordinates so drawing appears under the pointer while mirrored.
 */
export const composeViewportMatrix = (state: ViewportState): AffineMatrix => {
  const { translation: t, scale, rotation } = state
  const docW = state.documentSize.width

  if (state.mirrorX) {
    // Mirror: flip horizontally around the document's right edge.
    // Equivalent to: translate(tx + docW*scale, ty) * scale(-scale, scale) * rotate(r)
    const m = mat3.rotate(rotation)
    const mirrored = mat3.multiply(mat3.translate(docW * scale, 0), mat3.scale(-scale, scale))
    const withRotate = mat3.multiply(mat3.translate(t.x, t.y), mat3.multiply(mirrored, m))
    return withRotate
  }

  const r = mat3.rotate(rotation)
  const s = mat3.scale(scale, scale)
  return mat3.multiply(mat3.translate(t.x, t.y), mat3.multiply(r, s))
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
