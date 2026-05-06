import type { AffineMatrix, DocumentPoint, Vec2 } from '../types/primitives.js'
import type { ViewportState, ViewportTransform } from '../types/viewport.js'
import { buildViewportTransform, documentToViewport } from './transform.js'

export type DocumentPresentation = {
  readonly transform: ViewportTransform
  readonly matrix: AffineMatrix
  readonly inverse: AffineMatrix
  readonly corners: {
    readonly topLeft: { x: number; y: number }
    readonly topRight: { x: number; y: number }
    readonly bottomRight: { x: number; y: number }
    readonly bottomLeft: { x: number; y: number }
  }
  readonly aabb: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
    readonly minX: number
    readonly minY: number
    readonly maxX: number
    readonly maxY: number
  }
  readonly documentSize: { readonly width: number; readonly height: number }
  readonly viewportSize: { readonly width: number; readonly height: number }
  readonly scale: number
  readonly rotation: number
  readonly mirrorX: boolean
}

export const buildDocumentPresentation = (state: ViewportState): DocumentPresentation => {
  const transform = buildViewportTransform(state)
  const { matrix, inverse } = transform

  const topLeft = documentToViewport(transform, { x: 0, y: 0 })
  const topRight = documentToViewport(transform, { x: state.documentSize.width, y: 0 })
  const bottomRight = documentToViewport(transform, { x: state.documentSize.width, y: state.documentSize.height })
  const bottomLeft = documentToViewport(transform, { x: 0, y: state.documentSize.height })

  const corners = { topLeft, topRight, bottomRight, bottomLeft }

  const xs = [topLeft.x, topRight.x, bottomRight.x, bottomLeft.x]
  const ys = [topLeft.y, topRight.y, bottomRight.y, bottomLeft.y]
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)

  return {
    transform,
    matrix,
    inverse,
    corners,
    aabb: { x: minX, y: minY, width: maxX - minX, height: maxY - minY, minX, maxY, minY, maxX },
    documentSize: state.documentSize,
    viewportSize: state.viewportSize,
    scale: state.scale,
    rotation: state.rotation ?? 0,
    mirrorX: state.mirrorX ?? false,
  }
}
