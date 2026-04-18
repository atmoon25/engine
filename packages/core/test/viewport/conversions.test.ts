import { describe, it, expect } from 'vitest'
import {
  buildViewportTransform,
  documentToViewport, viewportToDocument,
  documentToScreen, screenToDocument,
  visibleDocumentRect,
} from '../../src/viewport/transform.js'
import type { ViewportState } from '../../src/types/viewport.js'

const state: ViewportState = {
  translation: { x: 10, y: 20 },
  scale: 2,
  rotation: 0,
  viewportSize: { width: 200, height: 200 },
  devicePixelRatio: 1,
  documentSize: { width: 100, height: 100 },
}

describe('viewport <-> document conversions', () => {
  it('documentToViewport mirrors documentToScreen at DPR=1', () => {
    const t = buildViewportTransform(state)
    const v = documentToViewport(t, { x: 7, y: 3 })
    const s = documentToScreen(t, { x: 7, y: 3 })
    expect(v).toEqual(s)
  })

  it('viewportToDocument round-trips', () => {
    const t = buildViewportTransform(state)
    const p = { x: 4, y: 6 }
    const v = documentToViewport(t, p)
    const back = viewportToDocument(t, v)
    expect(back.x).toBeCloseTo(p.x, 9)
    expect(back.y).toBeCloseTo(p.y, 9)
  })

  it('screenToDocument accounts for devicePixelRatio', () => {
    const t = buildViewportTransform({ ...state, translation: { x: 0, y: 0 }, scale: 1 })
    // A point at screen (physical) (4, 4) at DPR=2 is viewport (2, 2), which for
    // an identity (translation/scale) state maps straight through to document space.
    const doc = screenToDocument(t, { x: 4, y: 4 }, 2)
    expect(doc.x).toBeCloseTo(2, 9)
    expect(doc.y).toBeCloseTo(2, 9)
  })

  it('documentToScreen scales output by devicePixelRatio', () => {
    const t = buildViewportTransform({ ...state, translation: { x: 0, y: 0 }, scale: 1 })
    const p = documentToScreen(t, { x: 3, y: 5 }, 2)
    expect(p.x).toBeCloseTo(6, 9)
    expect(p.y).toBeCloseTo(10, 9)
  })
})

describe('visibleDocumentRect', () => {
  it('returns the full document when identity', () => {
    const t = buildViewportTransform({ ...state, translation: { x: 0, y: 0 }, scale: 1, rotation: 0 })
    const r = visibleDocumentRect(t, state.viewportSize)
    expect(r).toEqual({ x: 0, y: 0, width: 200, height: 200 })
  })

  it('shrinks under zoom-in', () => {
    const t = buildViewportTransform({ ...state, translation: { x: 0, y: 0 }, scale: 2, rotation: 0 })
    const r = visibleDocumentRect(t, { width: 200, height: 200 })
    expect(r.width).toBeCloseTo(100, 6)
    expect(r.height).toBeCloseTo(100, 6)
  })

  it('still produces an axis-aligned rect under rotation', () => {
    const t = buildViewportTransform({
      ...state,
      translation: { x: 0, y: 0 },
      scale: 1,
      rotation: Math.PI / 4,
    })
    const r = visibleDocumentRect(t, { width: 100, height: 100 })
    // Rotated square diagonal = 100*sqrt(2) ≈ 141.42 on each axis.
    expect(r.width).toBeCloseTo(100 * Math.SQRT2, 4)
    expect(r.height).toBeCloseTo(100 * Math.SQRT2, 4)
  })
})
