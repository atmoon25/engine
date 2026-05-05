/**
 * Phase 2A — Canvas View: mirror transform tests
 *
 * These tests prove that mirrorX is applied at the engine viewport-transform
 * level, NOT via CSS scaleX hacks. The buildViewportTransform() function must
 * include mirrorX in its matrix so that the inverse transform automatically
 * maps screen points to correct document coordinates while mirrored.
 */
import { describe, it, expect } from 'vitest'
import { buildViewportTransform, documentToScreen, screenToDocument } from '../../src/viewport/transform.js'
import type { ViewportState } from '../../src/types/viewport.js'

const docW = 100
const docH = 100
const vpW = 200
const vpH = 200

const baseState: ViewportState = {
  translation: { x: 10, y: 20 },
  scale: 2,
  rotation: 0,
  viewportSize: { width: vpW, height: vpH },
  devicePixelRatio: 1,
  documentSize: { width: docW, height: docH },
}

describe('mirrorX off (normal)', () => {
  it('doc left maps to screen left', () => {
    const t = buildViewportTransform(baseState)
    const screen = documentToScreen(t, { x: 0, y: 0 })
    // doc(0,0) + translation(10,20) + scale*2 = screen(10,20)
    expect(screen.x).toBeCloseTo(10, 6)
    expect(screen.y).toBeCloseTo(20, 6)
  })

  it('screen left maps to doc left via inverse', () => {
    const t = buildViewportTransform(baseState)
    const doc = screenToDocument(t, { x: 10, y: 20 })
    expect(doc.x).toBeCloseTo(0, 6)
    expect(doc.y).toBeCloseTo(0, 6)
  })

  it('round-trip doc→screen→doc is identity', () => {
    const t = buildViewportTransform(baseState)
    const docPt = { x: 30, y: 40 }
    const screen = documentToScreen(t, docPt)
    const back = screenToDocument(t, screen)
    expect(back.x).toBeCloseTo(docPt.x, 9)
    expect(back.y).toBeCloseTo(docPt.y, 9)
  })
})

describe('mirrorX on — engine-level matrix flip', () => {
  it('doc left maps to screen RIGHT (mirrored)', () => {
    // When mirrored: the document's LEFT edge (x=0) appears at the screen's
    // RIGHT side of the document visual bounds.
    // screenX = translation.x + (documentWidth - docX) * scale
    // With docW=100, scale=2: translation.x + (100-0)*2 = 10 + 200 = 210
    const mirrored = { ...baseState, mirrorX: true }
    const t = buildViewportTransform(mirrored)
    const screen = documentToScreen(t, { x: 0, y: 0 })
    expect(screen.x).toBeCloseTo(210, 6) // doc left → screen far right
    expect(screen.y).toBeCloseTo(20, 6)
  })

  it('doc right maps to screen LEFT (mirrored)', () => {
    // doc right (x=100): translation.x + (100-100)*2 = 10 + 0 = 10
    const mirrored = { ...baseState, mirrorX: true }
    const t = buildViewportTransform(mirrored)
    const screen = documentToScreen(t, { x: 100, y: 0 })
    expect(screen.x).toBeCloseTo(10, 6) // doc right → screen left
    expect(screen.y).toBeCloseTo(20, 6)
  })

  it('screen left maps to doc RIGHT via inverse', () => {
    // Inverse: docX = (screenX - translation.x) / scale, reflected
    // docX = documentWidth - (screenX - translation.x) / scale
    // screenX=10 → (10-10)/2 = 0 → docX = 100 - 0 = 100 (doc right)
    const mirrored = { ...baseState, mirrorX: true }
    const t = buildViewportTransform(mirrored)
    const doc = screenToDocument(t, { x: 10, y: 20 })
    expect(doc.x).toBeCloseTo(100, 6) // screen left → doc right
    expect(doc.y).toBeCloseTo(0, 6)
  })

  it('screen right maps to doc LEFT via inverse', () => {
    // screenX=210 → (210-10)/2 = 100 → docX = 100 - 100 = 0 (doc left)
    const mirrored = { ...baseState, mirrorX: true }
    const t = buildViewportTransform(mirrored)
    const doc = screenToDocument(t, { x: 210, y: 20 })
    expect(doc.x).toBeCloseTo(0, 6) // screen right → doc left
    expect(doc.y).toBeCloseTo(0, 6)
  })

  it('round-trip doc→screen→doc is identity while mirrored', () => {
    const mirrored = { ...baseState, mirrorX: true }
    const t = buildViewportTransform(mirrored)
    const docPt = { x: 30, y: 40 }
    const screen = documentToScreen(t, docPt)
    const back = screenToDocument(t, screen)
    expect(back.x).toBeCloseTo(docPt.x, 9)
    expect(back.y).toBeCloseTo(docPt.y, 9)
  })
})
