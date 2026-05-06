import { describe, it, expect } from 'vitest'
import { buildDocumentPresentation } from '../../src/viewport/presentation.js'
import { buildViewportTransform, documentToViewport, viewportToDocument } from '../../src/viewport/transform.js'
import type { ViewportState } from '../../src/types/viewport.js'

const baseState: ViewportState = {
  translation: { x: 10, y: 20 },
  scale: 2,
  rotation: 0,
  viewportSize: { width: 200, height: 200 },
  devicePixelRatio: 1,
  documentSize: { width: 100, height: 100 },
}

describe('buildDocumentPresentation', () => {
  it('returns correct transform/matrix/inverse', () => {
    const presentation = buildDocumentPresentation(baseState)
    const expectedTransform = buildViewportTransform(baseState)

    expect(presentation.transform).toEqual(expectedTransform)
    expect(presentation.matrix).toEqual(expectedTransform.matrix)
    expect(presentation.inverse).toEqual(expectedTransform.inverse)
  })

  it('corners at rotation=0 match old unrotated bounds', () => {
    const presentation = buildDocumentPresentation(baseState)

    // At (0,0) scale 2, translation (10, 20):
    // - topLeft: (10, 20)
    // - topRight: (10 + 100*2, 20) = (210, 20)
    // - bottomRight: (210, 20 + 100*2) = (210, 220)
    // - bottomLeft: (10, 220)
    expect(presentation.corners.topLeft).toEqual({ x: 10, y: 20 })
    expect(presentation.corners.topRight).toEqual({ x: 210, y: 20 })
    expect(presentation.corners.bottomRight).toEqual({ x: 210, y: 220 })
    expect(presentation.corners.bottomLeft).toEqual({ x: 10, y: 220 })
  })

  it('corners under rotation=90deg are transformed correctly', () => {
    const state = { ...baseState, rotation: Math.PI / 2 }
    const presentation = buildDocumentPresentation(state)

    // At 90 degrees, the document rotates clockwise
    // (0,0) -> (0,0) in rotated space = origin
    const expectedTransform = buildViewportTransform(state)
    const expectedTopLeft = documentToViewport(expectedTransform, { x: 0, y: 0 })
    const expectedTopRight = documentToViewport(expectedTransform, { x: 100, y: 0 })
    const expectedBottomRight = documentToViewport(expectedTransform, { x: 100, y: 100 })
    const expectedBottomLeft = documentToViewport(expectedTransform, { x: 0, y: 100 })

    expect(presentation.corners.topLeft.x).toBeCloseTo(expectedTopLeft.x, 6)
    expect(presentation.corners.topLeft.y).toBeCloseTo(expectedTopLeft.y, 6)
    expect(presentation.corners.topRight.x).toBeCloseTo(expectedTopRight.x, 6)
    expect(presentation.corners.topRight.y).toBeCloseTo(expectedTopRight.y, 6)
    expect(presentation.corners.bottomRight.x).toBeCloseTo(expectedBottomRight.x, 6)
    expect(presentation.corners.bottomRight.y).toBeCloseTo(expectedBottomRight.y, 6)
    expect(presentation.corners.bottomLeft.x).toBeCloseTo(expectedBottomLeft.x, 6)
    expect(presentation.corners.bottomLeft.y).toBeCloseTo(expectedBottomLeft.y, 6)
  })

  it('AABB is computed from corners (not from documentSize directly)', () => {
    const state = { ...baseState, rotation: Math.PI / 4 }
    const presentation = buildDocumentPresentation(state)

    // AABB should be computed from transformed corners, not document size
    const xs = [
      presentation.corners.topLeft.x,
      presentation.corners.topRight.x,
      presentation.corners.bottomRight.x,
      presentation.corners.bottomLeft.x,
    ]
    const ys = [
      presentation.corners.topLeft.y,
      presentation.corners.topRight.y,
      presentation.corners.bottomRight.y,
      presentation.corners.bottomLeft.y,
    ]

    expect(presentation.aabb.minX).toBe(Math.min(...xs))
    expect(presentation.aabb.maxX).toBe(Math.max(...xs))
    expect(presentation.aabb.minY).toBe(Math.min(...ys))
    expect(presentation.aabb.maxY).toBe(Math.max(...ys))
    expect(presentation.aabb.x).toBe(presentation.aabb.minX)
    expect(presentation.aabb.y).toBe(presentation.aabb.minY)
    expect(presentation.aabb.width).toBe(presentation.aabb.maxX - presentation.aabb.minX)
    expect(presentation.aabb.height).toBe(presentation.aabb.maxY - presentation.aabb.minY)
  })

  it('AABB changes under rotation', () => {
    const presentation0 = buildDocumentPresentation(baseState)
    const presentation90 = buildDocumentPresentation({ ...baseState, rotation: Math.PI / 2 })
    const presentation45 = buildDocumentPresentation({ ...baseState, rotation: Math.PI / 4 })

    // 0 deg and 90 deg should have same AABB dimensions (axis-aligned)
    expect(presentation0.aabb.width).toBeCloseTo(200, 6) // 100 * 2
    expect(presentation0.aabb.height).toBeCloseTo(200, 6) // 100 * 2

    // 45 deg should have larger AABB due to diagonal
    const diagonal = 100 * Math.sqrt(2) * 2
    expect(presentation45.aabb.width).toBeCloseTo(diagonal, 1)
    expect(presentation45.aabb.height).toBeCloseTo(diagonal, 1)
  })

  it('AABB changes under mirror+rotation', () => {
    const mirrored = buildDocumentPresentation({ ...baseState, mirrorX: true })
    const mirroredRotated = buildDocumentPresentation({ ...baseState, mirrorX: true, rotation: Math.PI / 4 })

    // Mirrored should still have same AABB size for axis-aligned
    expect(mirrored.aabb.width).toBeCloseTo(200, 6)
    expect(mirrored.aabb.height).toBeCloseTo(200, 6)

    // But corners should be mirrored
    expect(mirrored.corners.topLeft.x).toBeGreaterThan(mirrored.corners.topRight.x)

    // Mirrored+rotated should have larger AABB
    const diagonal = 100 * Math.sqrt(2) * 2
    expect(mirroredRotated.aabb.width).toBeCloseTo(diagonal, 1)
  })

  it('inverse maps transformed corners back to document corners', () => {
    const presentation = buildDocumentPresentation(baseState)

    const backTopLeft = viewportToDocument(presentation.transform, presentation.corners.topLeft)
    const backTopRight = viewportToDocument(presentation.transform, presentation.corners.topRight)
    const backBottomRight = viewportToDocument(presentation.transform, presentation.corners.bottomRight)
    const backBottomLeft = viewportToDocument(presentation.transform, presentation.corners.bottomLeft)

    expect(backTopLeft.x).toBeCloseTo(0, 9)
    expect(backTopLeft.y).toBeCloseTo(0, 9)
    expect(backTopRight.x).toBeCloseTo(100, 9)
    expect(backTopRight.y).toBeCloseTo(0, 9)
    expect(backBottomRight.x).toBeCloseTo(100, 9)
    expect(backBottomRight.y).toBeCloseTo(100, 9)
    expect(backBottomLeft.x).toBeCloseTo(0, 9)
    expect(backBottomLeft.y).toBeCloseTo(100, 9)
  })

  it('rotation=0 mirrorX=false matches old unrotated behavior', () => {
    const presentation = buildDocumentPresentation({
      translation: { x: 0, y: 0 },
      scale: 1,
      rotation: 0,
      viewportSize: { width: 800, height: 600 },
      devicePixelRatio: 1,
      documentSize: { width: 400, height: 300 },
    })

    expect(presentation.rotation).toBe(0)
    expect(presentation.mirrorX).toBe(false)
    expect(presentation.corners.topLeft).toEqual({ x: 0, y: 0 })
    expect(presentation.corners.topRight).toEqual({ x: 400, y: 0 })
    expect(presentation.corners.bottomRight).toEqual({ x: 400, y: 300 })
    expect(presentation.corners.bottomLeft).toEqual({ x: 0, y: 300 })
    expect(presentation.aabb.width).toBe(400)
    expect(presentation.aabb.height).toBe(300)
  })

  it('includes documentSize, viewportSize, scale, rotation, mirrorX', () => {
    const presentation = buildDocumentPresentation(baseState)

    expect(presentation.documentSize).toEqual(baseState.documentSize)
    expect(presentation.viewportSize).toEqual(baseState.viewportSize)
    expect(presentation.scale).toBe(baseState.scale)
    expect(presentation.rotation).toBe(baseState.rotation)
    expect(presentation.mirrorX).toBe(false)
  })

  it('uses defaults for optional rotation and mirrorX', () => {
    const stateWithoutOptional = {
      translation: { x: 0, y: 0 },
      scale: 1,
      viewportSize: { width: 800, height: 600 },
      devicePixelRatio: 1,
      documentSize: { width: 400, height: 300 },
    } as ViewportState

    const presentation = buildDocumentPresentation(stateWithoutOptional)

    expect(presentation.rotation).toBe(0)
    expect(presentation.mirrorX).toBe(false)
  })
})
