/**
 * Host consumption integration test — verifies that external host apps can
 * import from the public @drawtopia/engine-web barrel and use
 * buildDocumentPresentation for viewport math.
 */
import { describe, it, expect } from 'vitest'
import {
  buildDocumentPresentation,
  documentToScreenPoint,
  screenToDocumentPoint,
  fromEngineViewport,
} from '@drawtopia/engine-web'
import type { DocumentPresentation } from '@drawtopia/engine-web'

describe('host consumption pattern', () => {
  const engineViewport = {
    translation: { x: 100, y: 50 },
    scale: 2,
    rotation: 0,
    mirrorX: false,
    viewportSize: { width: 800, height: 600 },
    documentSize: { width: 1024, height: 768 },
    devicePixelRatio: 1,
  }

  it('buildDocumentPresentation returns DocumentPresentation shape', () => {
    const pres = buildDocumentPresentation(engineViewport)
    expect(pres).toHaveProperty('transform')
    expect(pres).toHaveProperty('matrix')
    expect(pres).toHaveProperty('inverse')
    expect(pres).toHaveProperty('corners')
    expect(pres.corners).toHaveProperty('topLeft')
    expect(pres.corners).toHaveProperty('topRight')
    expect(pres.corners).toHaveProperty('bottomRight')
    expect(pres.corners).toHaveProperty('bottomLeft')
    expect(pres).toHaveProperty('aabb')
    expect(pres).toHaveProperty('documentSize')
    expect(pres).toHaveProperty('viewportSize')
    expect(pres).toHaveProperty('scale')
    expect(pres).toHaveProperty('rotation')
    expect(pres).toHaveProperty('mirrorX')
    expect(pres.scale).toBe(2)
    expect(pres.rotation).toBe(0)
    expect(pres.mirrorX).toBe(false)
  })

  it('round-trip coordinate mapping via DocumentViewportState', () => {
    const docPoint = { x: 100, y: 200 }
    const state = fromEngineViewport(engineViewport)
    const screen = documentToScreenPoint(docPoint, state)
    const docBack = screenToDocumentPoint(screen, state)
    expect(docBack).not.toBeNull()
    expect(docBack!.x).toBeCloseTo(docPoint.x, 6)
    expect(docBack!.y).toBeCloseTo(docPoint.y, 6)
  })

  it('buildDocumentPresentation with mirrorX', () => {
    const mirrored = { ...engineViewport, mirrorX: true }
    const pres = buildDocumentPresentation(mirrored)
    expect(pres.mirrorX).toBe(true)
  })

  it('buildDocumentPresentation with rotation', () => {
    const rotated = { ...engineViewport, rotation: Math.PI / 4 }
    const pres = buildDocumentPresentation(rotated)
    expect(pres.rotation).toBeCloseTo(Math.PI / 4, 6)
    // Round-trip should be accurate under rotation
    const state = fromEngineViewport(rotated)
    const docPoint = { x: 200, y: 150 }
    const screen = documentToScreenPoint(docPoint, state)
    const docBack = screenToDocumentPoint(screen, state)
    expect(docBack).not.toBeNull()
    expect(docBack!.x).toBeCloseTo(docPoint.x, 6)
    expect(docBack!.y).toBeCloseTo(docPoint.y, 6)
  })
})
