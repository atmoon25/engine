import { describe, it, expect } from 'vitest'
import { buildViewportTransform, documentToScreen, screenToDocument } from '../../src/viewport/transform.js'
import type { ViewportState } from '../../src/types/viewport.js'

const baseState: ViewportState = {
  translation: { x: 10, y: 20 },
  scale: 2,
  rotation: 0,
  viewportSize: { width: 200, height: 200 },
  devicePixelRatio: 1,
  documentSize: { width: 100, height: 100 },
}

describe('viewport transform', () => {
  it('round-trips screen<->document', () => {
    const t = buildViewportTransform(baseState)
    const docPt = { x: 5, y: 7 }
    const screenPt = documentToScreen(t, docPt)
    const back = screenToDocument(t, screenPt)
    expect(back.x).toBeCloseTo(docPt.x, 9)
    expect(back.y).toBeCloseTo(docPt.y, 9)
  })

  it('applies translation + scale', () => {
    const t = buildViewportTransform(baseState)
    const screenPt = documentToScreen(t, { x: 0, y: 0 })
    expect(screenPt).toEqual({ x: 10, y: 20 })
    const screenPt2 = documentToScreen(t, { x: 1, y: 0 })
    expect(screenPt2).toEqual({ x: 12, y: 20 })
  })

  it('applies rotation', () => {
    const t = buildViewportTransform({ ...baseState, translation: { x: 0, y: 0 }, scale: 1, rotation: Math.PI / 2 })
    const out = documentToScreen(t, { x: 1, y: 0 })
    expect(out.x).toBeCloseTo(0, 6)
    expect(out.y).toBeCloseTo(1, 6)
  })
})
