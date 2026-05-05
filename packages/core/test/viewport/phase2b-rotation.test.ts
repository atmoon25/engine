import { describe, it, expect, beforeEach } from 'vitest'
import { ViewportController } from '../../src/viewport/controller.js'
import { buildViewportTransform, documentToViewport, viewportToDocument } from '../../src/viewport/transform.js'

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

const doc100 = { width: 100, height: 100 }
const vp200 = { width: 200, height: 200 }

/** Build a state snapshot for testing — only camera fields matter for the transform. */
const makeState = (overrides: Partial<{
  translation: { x: number; y: number }
  scale: number
  rotation: number
  viewportSize: { width: number; height: number }
  documentSize: { width: number; height: number }
  mirrorX: boolean
}> = {}) => ({
  translation: { x: 0, y: 0 },
  scale: 1,
  rotation: 0,
  viewportSize: { width: 200, height: 200 },
  documentSize: { width: 100, height: 100 },
  devicePixelRatio: 1,
  ...overrides,
})

// ─────────────────────────────────────────────────────────────────────────────
// Phase 2B: Rotation transform matrix
// ─────────────────────────────────────────────────────────────────────────────

describe('buildViewportTransform with rotation', () => {

  it('rotation=0 maps doc left to screen left (same as mirrorX=false)', () => {
    // Doc origin (0,0) → screen origin when tx=0,ty=0,scale=1,rotation=0
    const state = makeState({ translation: { x: 0, y: 0 }, scale: 1, rotation: 0 })
    const t = buildViewportTransform(state)
    const out = documentToViewport(t, { x: 0, y: 0 })
    expect(out.x).toBeCloseTo(0, 6)
    expect(out.y).toBeCloseTo(0, 6)
  })

  it('90° rotation maps doc top-left to screen top-left (pre-rotation position)', () => {
    // When scale=1, rotation=90° (π/2), no translation:
    // screenX = 0 + 0*cos(90) - 0*sin(90) = 0
    // screenY = 0 + 0*sin(90) + 0*cos(90) = 0
    // With rotation=π/2, document X-axis maps to screen negative Y
    // Document (100, 0) → screen (0, 100) under pure rotation
    const state = makeState({ scale: 1, rotation: Math.PI / 2 })
    const t = buildViewportTransform(state)
    const out = documentToViewport(t, { x: 100, y: 0 })
    expect(out.x).toBeCloseTo(0, 6)
    expect(out.y).toBeCloseTo(100, 6)
  })

  it('90° rotation: inverse maps screen top-center back to doc right-center', () => {
    const state = makeState({ scale: 1, rotation: Math.PI / 2 })
    const t = buildViewportTransform(state)
    // Screen point (0, 100) under 90° rotation came from doc (100, 0)
    const doc = viewportToDocument(t, { x: 0, y: 100 })
    expect(doc.x).toBeCloseTo(100, 6)
    expect(doc.y).toBeCloseTo(0, 6)
  })

  it('document → screen → document round-trip works with rotation', () => {
    const state = makeState({ scale: 2, rotation: Math.PI / 4, translation: { x: 50, y: 30 } })
    const t = buildViewportTransform(state)
    const original = { x: 37.5, y: 62.5 }
    const screen = documentToViewport(t, original)
    const back = viewportToDocument(t, screen)
    expect(back.x).toBeCloseTo(original.x, 5)
    expect(back.y).toBeCloseTo(original.y, 5)
  })

  it('document → screen → document round-trip works with rotation + mirrorX', () => {
    const state = makeState({ scale: 2, rotation: Math.PI / 4, mirrorX: true, translation: { x: 50, y: 30 } })
    const t = buildViewportTransform(state)
    const original = { x: 37.5, y: 62.5 }
    const screen = documentToViewport(t, original)
    const back = viewportToDocument(t, screen)
    expect(back.x).toBeCloseTo(original.x, 5)
    expect(back.y).toBeCloseTo(original.y, 5)
  })

  it('mirrorX still maps doc left/right correctly when rotation=0', () => {
    const normal = makeState({ scale: 1, rotation: 0, mirrorX: false })
    const mirrored = makeState({ scale: 1, rotation: 0, mirrorX: true })
    const tn = buildViewportTransform(normal)
    const tm = buildViewportTransform(mirrored)

    // Doc left (0,50) normal → screen left (0,50)
    expect(documentToViewport(tn, { x: 0, y: 50 }).x).toBeCloseTo(0, 6)
    // Doc left (0,50) mirrored → screen right (100,50) — flipped around doc right edge
    expect(documentToViewport(tm, { x: 0, y: 50 }).x).toBeCloseTo(100, 6)
    // Doc right (100,50) mirrored → screen left (0,50)
    expect(documentToViewport(tm, { x: 100, y: 50 }).x).toBeCloseTo(0, 6)
  })

  it('mirrorX still works when rotation=π/2 (combined)', () => {
    const state = makeState({ scale: 1, rotation: Math.PI / 2, mirrorX: true })
    const t = buildViewportTransform(state)
    // Doc origin (0,0) under rotation+mirror:
    // Without mirror at rot=0: (0,0) → (0,0)
    // Without mirror at rot=90°: (0,0) → (0,0)
    // With mirror: tx = tx + docW*scale = 0 + 100*1 = 100
    // So (0,0) maps to screen (100, 0)
    expect(documentToViewport(t, { x: 0, y: 0 }).x).toBeCloseTo(100, 6)
    // Doc (100,0) under mirror: → screen (0, 0) then rotate90°: → (0, 100)?? Wait:
    // matrix order: T * scale(-s,s) * R * doc
    // mirror then rotate 90°: (-docX, docY) then rotate 90°: (-docX*0 - docY*1, docX*1 + docY*0) = (-docY, docX)
    // For doc=(100,0): (-0, 100) = (0, 100)
    expect(documentToViewport(t, { x: 100, y: 0 }).y).toBeCloseTo(100, 6)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Phase 2B: reset_rotation intent
// ─────────────────────────────────────────────────────────────────────────────

describe('reset_rotation intent', () => {

  it('sets rotation to 0', () => {
    const v = new ViewportController(doc100, vp200)
    v.configure({ rotationEnabled: true })
    v.apply({ kind: 'rotate_by', delta: Math.PI / 2, origin: { x: 100, y: 100 } })
    expect(v.getState().rotation).not.toBeCloseTo(0, 9)
    v.apply({ kind: 'reset_rotation' })
    expect(v.getState().rotation).toBeCloseTo(0, 9)
  })

  it('preserves scale', () => {
    const v = new ViewportController(doc100, vp200)
    v.configure({ rotationEnabled: true })
    v.apply({ kind: 'zoom_to', scale: 3 })
    v.apply({ kind: 'rotate_by', delta: Math.PI / 2, origin: { x: 100, y: 100 } })
    const savedScale = v.getState().scale
    v.apply({ kind: 'reset_rotation' })
    expect(v.getState().scale).toBeCloseTo(savedScale, 9)
  })

  it('preserves mirrorX', () => {
    const v = new ViewportController(doc100, vp200)
    v.configure({ rotationEnabled: true })
    v.apply({ kind: 'toggle_mirror' }) // mirrorX = true
    v.apply({ kind: 'rotate_by', delta: Math.PI / 4, origin: { x: 100, y: 100 } })
    v.apply({ kind: 'reset_rotation' })
    expect(v.getState().mirrorX).toBe(true)
  })

  it('keeps document roughly centered after rotation', () => {
    // After rotating and then resetting, the document should remain visible
    // and centered — not snap to a wildly different position.
    const v = new ViewportController(doc100, vp200)
    v.configure({ rotationEnabled: true })
    v.apply({ kind: 'rotate_by', delta: Math.PI / 2, origin: { x: 100, y: 100 } })
    const beforeReset = { ...v.getState().translation }
    v.apply({ kind: 'reset_rotation' })
    const after = v.getState().translation
    // The translation after reset should be in a reasonable range
    // (not ±999 or completely wild)
    expect(Math.abs(after.x)).toBeLessThan(500)
    expect(Math.abs(after.y)).toBeLessThan(500)
  })

  it('is a no-op when rotation is already 0', () => {
    const v = new ViewportController(doc100, vp200)
    v.configure({ rotationEnabled: true })
    v.apply({ kind: 'reset_rotation' })
    expect(v.getState().rotation).toBeCloseTo(0, 9)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Phase 2B: Fit / Actual / Restore with rotation
// ─────────────────────────────────────────────────────────────────────────────

describe('zoom_to_fit resets rotation and mirrorX', () => {

  it('sets rotation to 0', () => {
    const v = new ViewportController(doc100, vp200)
    v.configure({ rotationEnabled: true })
    v.apply({ kind: 'rotate_by', delta: Math.PI / 2, origin: { x: 100, y: 100 } })
    v.apply({ kind: 'zoom_to_fit' })
    expect(v.getState().rotation).toBeCloseTo(0, 9)
  })

  it('sets mirrorX to false', () => {
    const v = new ViewportController(doc100, vp200)
    v.apply({ kind: 'toggle_mirror' })
    v.apply({ kind: 'zoom_to_fit' })
    expect(v.getState().mirrorX).toBe(false)
  })

  it('restores previous view: translation, scale, rotation, mirrorX', () => {
    const v = new ViewportController(doc100, vp200)
    v.configure({ rotationEnabled: true })
    // Set a non-default view
    v.apply({ kind: 'zoom_to', scale: 2 })
    v.apply({ kind: 'rotate_by', delta: Math.PI / 4, origin: { x: 100, y: 100 } })
    v.apply({ kind: 'toggle_mirror' })
    const beforeFit = {
      translation: { ...v.getState().translation },
      scale: v.getState().scale,
      rotation: v.getState().rotation,
      mirrorX: v.getState().mirrorX,
    }
    // Fit saves previous and resets
    v.apply({ kind: 'zoom_to_fit' })
    // Restore should bring back what we had before fit
    v.apply({ kind: 'restore_view' })
    const after = v.getState()
    expect(after.translation.x).toBeCloseTo(beforeFit.translation.x, 6)
    expect(after.translation.y).toBeCloseTo(beforeFit.translation.y, 6)
    expect(after.scale).toBeCloseTo(beforeFit.scale, 9)
    expect(after.rotation).toBeCloseTo(beforeFit.rotation, 9)
    expect(after.mirrorX).toBe(beforeFit.mirrorX)
  })
})

describe('actual_size preserves rotation and mirrorX', () => {

  it('preserves rotation', () => {
    const v = new ViewportController(doc100, vp200)
    v.configure({ rotationEnabled: true })
    v.apply({ kind: 'rotate_by', delta: Math.PI / 3, origin: { x: 100, y: 100 } })
    const beforeScale = v.getState().scale
    const beforeRotation = v.getState().rotation
    v.apply({ kind: 'actual_size' })
    expect(v.getState().rotation).toBeCloseTo(beforeRotation, 9)
    // Scale should be clamped to 1 or min/max
    expect(v.getState().scale).toBeLessThanOrEqual(beforeScale + 0.001)
  })

  it('preserves mirrorX', () => {
    const v = new ViewportController(doc100, vp200)
    v.configure({ rotationEnabled: true })
    v.apply({ kind: 'toggle_mirror' }) // mirrorX = true
    v.apply({ kind: 'rotate_by', delta: Math.PI / 3, origin: { x: 100, y: 100 } })
    v.apply({ kind: 'actual_size' })
    expect(v.getState().mirrorX).toBe(true)
  })

  it('restores previous view including rotation', () => {
    const v = new ViewportController(doc100, vp200)
    v.configure({ rotationEnabled: true })
    v.apply({ kind: 'rotate_by', delta: Math.PI / 6, origin: { x: 100, y: 100 } })
    const beforeActual = {
      translation: { ...v.getState().translation },
      scale: v.getState().scale,
      rotation: v.getState().rotation,
      mirrorX: v.getState().mirrorX,
    }
    v.apply({ kind: 'actual_size' })
    v.apply({ kind: 'restore_view' })
    const after = v.getState()
    expect(after.rotation).toBeCloseTo(beforeActual.rotation, 9)
    expect(after.mirrorX).toBe(beforeActual.mirrorX)
  })
})

describe('restore_view does not restore stale viewportSize/documentSize/devicePixelRatio', () => {

  it('ignores stale viewportSize after resize', () => {
    const v = new ViewportController(doc100, vp200)
    v.configure({ rotationEnabled: true })
    v.apply({ kind: 'zoom_to', scale: 2 })
    v.apply({ kind: 'rotate_by', delta: Math.PI / 4, origin: { x: 100, y: 100 } })
    v.apply({ kind: 'save_previous' as any }) // trigger save via zoom_to_fit first
    // Save via zoom_to_fit
    v.apply({ kind: 'zoom_to_fit' })
    // Simulate viewport resize
    v.setSize({ width: 400, height: 400 }, 1)
    v.apply({ kind: 'restore_view' })
    // Should use current (new) viewport size for centering, not the old 200x200
    expect(v.getState().viewportSize.width).toBe(400)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Phase 2B: rotate_by and rotate_to — Phase 2A audit
// ─────────────────────────────────────────────────────────────────────────────

describe('rotate_by', () => {

  it('rotates around origin preserving document point under origin', () => {
    const v = new ViewportController(doc100, vp200)
    v.configure({ rotationEnabled: true })
    const origin = { x: 50, y: 50 }
    const t0 = v.getTransform()
    // At identity, doc (50, 50) is at screen (50, 50) = origin
    const beforeDocPt = viewportToDocument(t0, origin)
    expect(beforeDocPt.x).toBeCloseTo(50, 6)
    expect(beforeDocPt.y).toBeCloseTo(50, 6)

    v.apply({ kind: 'rotate_by', delta: Math.PI / 2, origin })
    const t1 = v.getTransform()
    // After rotation, the same document point should still be at screen origin
    const afterScreenPt = documentToViewport(t1, { x: 50, y: 50 })
    expect(afterScreenPt.x).toBeCloseTo(origin.x, 6)
    expect(afterScreenPt.y).toBeCloseTo(origin.y, 6)
  })

  it('respects rotationSnapAngle', () => {
    const v = new ViewportController(doc100, vp200)
    v.configure({ rotationEnabled: true, rotationSnapAngle: Math.PI / 4 })
    // Near 45° should snap
    v.apply({ kind: 'rotate_to', rotation: 0.77 }) // 44° — close to 45°
    expect(v.getState().rotation).toBeCloseTo(Math.PI / 4, 9)
  })

  it('is ignored when rotationEnabled=false', () => {
    const v = new ViewportController(doc100, vp200)
    v.configure({ rotationEnabled: false })
    v.apply({ kind: 'rotate_by', delta: Math.PI, origin: { x: 50, y: 50 } })
    expect(v.getState().rotation).toBeCloseTo(0, 9)
  })
})

describe('rotate_to', () => {

  it('sets absolute rotation', () => {
    const v = new ViewportController(doc100, vp200)
    v.configure({ rotationEnabled: true })
    v.apply({ kind: 'rotate_to', rotation: Math.PI })
    expect(v.getState().rotation).toBeCloseTo(Math.PI, 9)
  })

  it('uses viewport center as default origin — preserves viewport center in doc space', () => {
    const v = new ViewportController(doc100, vp200)
    v.configure({ rotationEnabled: true })
    // At identity: doc(50,50) maps to screen(50,50) in a 200×200 viewport
    const t0 = v.getTransform()
    expect(documentToViewport(t0, { x: 50, y: 50 }).x).toBeCloseTo(50, 6)
    expect(documentToViewport(t0, { x: 50, y: 50 }).y).toBeCloseTo(50, 6)
    // Viewport center (100,100) maps to doc(100,100) with identity transform
    const vpCenterDoc0 = viewportToDocument(t0, { x: 100, y: 100 })
    expect(vpCenterDoc0.x).toBeCloseTo(100, 6)
    expect(vpCenterDoc0.y).toBeCloseTo(100, 6)

    // rotate_to 90° around viewport center (100,100):
    // The viewport center (screen point) stays fixed — that is the rotation origin.
    // The doc point that maps to viewport center changes: doc(50,50) was there at r=0,
    // but after 90° CCW rotation, doc(100,100) is now at the viewport center.
    v.apply({ kind: 'rotate_to', rotation: Math.PI / 2 })
    const t1 = v.getTransform()
    // Viewport center (100,100) still maps to the same doc point (100,100)
    // because the rotation origin is the viewport center itself.
    const vpCenterDoc1 = viewportToDocument(t1, { x: 100, y: 100 })
    expect(vpCenterDoc1.x).toBeCloseTo(100, 6)
    expect(vpCenterDoc1.y).toBeCloseTo(100, 6)
    // The doc center (50,50) is no longer at screen(50,50) — it moved to screen(150,50)
    const doc50AtScreen = documentToViewport(t1, { x: 50, y: 50 })
    expect(doc50AtScreen.x).toBeCloseTo(150, 6)
    expect(doc50AtScreen.y).toBeCloseTo(50, 6)
  })

  it('respects rotationEnabled=false', () => {
    const v = new ViewportController(doc100, vp200)
    v.configure({ rotationEnabled: false })
    v.apply({ kind: 'rotate_to', rotation: Math.PI / 2 })
    expect(v.getState().rotation).toBeCloseTo(0, 9)
  })
})
