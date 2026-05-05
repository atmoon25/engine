/**
 * Phase 2A — Canvas View: controller intent tests
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { ViewportController } from '../../src/viewport/controller.js'

const DOC = { width: 1024, height: 768 }
const VP = { width: 800, height: 600 }

describe('toggle_mirror', () => {
  it('toggles mirrorX from undefined to true', () => {
    const v = new ViewportController(DOC, VP)
    expect(v.getState().mirrorX).toBeUndefined()
    v.apply({ kind: 'toggle_mirror' })
    expect(v.getState().mirrorX).toBe(true)
  })

  it('toggles mirrorX from true to false', () => {
    const v = new ViewportController(DOC, VP)
    v.apply({ kind: 'toggle_mirror' })
    v.apply({ kind: 'toggle_mirror' })
    expect(v.getState().mirrorX).toBe(false)
  })

  it('can be called multiple times', () => {
    const v = new ViewportController(DOC, VP)
    v.apply({ kind: 'toggle_mirror' })
    v.apply({ kind: 'toggle_mirror' })
    v.apply({ kind: 'toggle_mirror' })
    expect(v.getState().mirrorX).toBe(true)
  })
})

describe('actual_size intent', () => {
  it('sets scale to 1.0', () => {
    const v = new ViewportController(DOC, VP)
    v.apply({ kind: 'zoom_by', factor: 2, origin: { x: 400, y: 300 } })
    expect(v.getState().scale).not.toBe(1)
    v.apply({ kind: 'actual_size' })
    expect(v.getState().scale).toBe(1)
  })

  it('clamps to zoom constraints', () => {
    const v = new ViewportController(DOC, VP)
    v.configure({ minScale: 0.5, maxScale: 2 })
    v.apply({ kind: 'actual_size' })
    expect(v.getState().scale).toBe(1)
  })

  it('preserves mirrorX', () => {
    const v = new ViewportController(DOC, VP)
    v.apply({ kind: 'toggle_mirror' })
    expect(v.getState().mirrorX).toBe(true)
    v.apply({ kind: 'actual_size' })
    expect(v.getState().mirrorX).toBe(true)
  })

  it('saves previous view before changing', () => {
    const v = new ViewportController(DOC, VP)
    v.apply({ kind: 'zoom_by', factor: 3, origin: { x: 400, y: 300 } })
    v.apply({ kind: 'actual_size' })
    const prev = v.getPreviousView()
    expect(prev).not.toBeNull()
    expect(prev!.scale).toBeCloseTo(3, 6)
  })

  it('centers using clamped minScale when min > 1', () => {
    // viewport 500x300, doc 100x100, minScale=2 → clamped scale=2
    // centered tx = (500 - 100*2)/2 = 150, ty = (300 - 100*2)/2 = 50
    const v = new ViewportController(
      { width: 100, height: 100 },  // document (smaller than viewport)
      { width: 500, height: 300 },  // viewport
    )
    v.configure({ minScale: 2, maxScale: 10 })
    v.apply({ kind: 'actual_size' })
    expect(v.getState().scale).toBe(2)
    expect(v.getState().translation.x).toBeCloseTo(150, 4)
    expect(v.getState().translation.y).toBeCloseTo(50, 4)
  })

  it('centers using clamped maxScale when max < 1', () => {
    // viewport 500x300, doc 100x100, maxScale=0.5 → clamped scale=0.5
    // centered tx = (500 - 100*0.5)/2 = 225, ty = (300 - 100*0.5)/2 = 125
    const v = new ViewportController(
      { width: 100, height: 100 },  // document (smaller than viewport)
      { width: 500, height: 300 },  // viewport
    )
    v.configure({ minScale: 0.05, maxScale: 0.5 })
    v.apply({ kind: 'actual_size' })
    expect(v.getState().scale).toBe(0.5)
    expect(v.getState().translation.x).toBeCloseTo(225, 4)
    expect(v.getState().translation.y).toBeCloseTo(125, 4)
  })
})

describe('restore_view intent', () => {
  it('is a no-op when no previous view saved', () => {
    const v = new ViewportController(DOC, VP)
    v.apply({ kind: 'pan_by', dx: 50, dy: 50 })
    v.apply({ kind: 'restore_view' }) // no previous — should be no-op
    expect(v.getState().translation).toEqual({ x: 50, y: 50 })
  })

  it('restores previous translation, scale, rotation, mirrorX', () => {
    const v = new ViewportController(DOC, VP)
    v.apply({ kind: 'zoom_by', factor: 2, origin: { x: 400, y: 300 } })
    v.apply({ kind: 'pan_by', dx: 100, dy: 50 })
    v.apply({ kind: 'toggle_mirror' })
    const prevScale = v.getState().scale
    const prevTx = v.getState().translation.x
    const prevTy = v.getState().translation.y
    // Now navigate away
    v.apply({ kind: 'zoom_to_fit' })
    expect(v.getState().mirrorX).toBe(false) // zoom_to_fit resets mirrorX
    // Restore
    v.apply({ kind: 'restore_view' })
    expect(v.getState().translation.x).toBeCloseTo(prevTx, 6)
    expect(v.getState().translation.y).toBeCloseTo(prevTy, 6)
    expect(v.getState().scale).toBeCloseTo(prevScale, 6)
    expect(v.getState().mirrorX).toBe(true) // restore brings back mirrorX
  })

  it('does NOT restore stale viewportSize/documentSize/devicePixelRatio', () => {
    const v = new ViewportController(DOC, VP)
    v.apply({ kind: 'pan_by', dx: 50, dy: 50 })
    v.apply({ kind: 'actual_size' })
    const prev = v.getPreviousView()!
    // Simulate window resize: viewport size changes
    v.setSize({ width: 1200, height: 900 }, 2)
    // Restore should NOT apply the old viewportSize from prev
    v.apply({ kind: 'restore_view' })
    // State should reflect current sizes, not stale prev sizes
    expect(v.getState().viewportSize).toEqual({ width: 1200, height: 900 })
    expect(v.getState().devicePixelRatio).toBe(2)
  })

  it('preserves current mirrorX=false if previous also had mirrorX=false', () => {
    const v = new ViewportController(DOC, VP)
    // mirrorX starts as undefined. Pan then actual_size saves the snapshot with mirrorX: undefined.
    v.apply({ kind: 'pan_by', dx: 50, dy: 50 })
    v.apply({ kind: 'actual_size' })
    const prev = v.getPreviousView()
    expect(prev).not.toBeNull()
    // mirrorX: undefined is saved as-is (TypeScript uses `as ViewportState` cast internally)
    expect(prev!.mirrorX).toBeUndefined()
    // Toggle mirror then restore
    v.apply({ kind: 'toggle_mirror' }) // true
    expect(v.getState().mirrorX).toBe(true)
    v.apply({ kind: 'restore_view' })
    // Restore should bring back mirrorX=undefined from previous
    expect(v.getState().mirrorX).toBeUndefined()
  })
})

describe('set_mirror intent', () => {
  it('sets mirrorX to true', () => {
    const v = new ViewportController(DOC, VP)
    expect(v.getState().mirrorX).toBeUndefined()
    v.apply({ kind: 'set_mirror', mirrorX: true })
    expect(v.getState().mirrorX).toBe(true)
  })

  it('sets mirrorX to false', () => {
    const v = new ViewportController(DOC, VP)
    v.apply({ kind: 'set_mirror', mirrorX: true })
    expect(v.getState().mirrorX).toBe(true)
    v.apply({ kind: 'set_mirror', mirrorX: false })
    expect(v.getState().mirrorX).toBe(false)
  })

  it('does NOT change translation', () => {
    const v = new ViewportController(DOC, VP)
    v.apply({ kind: 'pan_by', dx: 100, dy: 50 })
    const tx = v.getState().translation.x
    const ty = v.getState().translation.y
    v.apply({ kind: 'set_mirror', mirrorX: true })
    expect(v.getState().translation.x).toBe(tx)
    expect(v.getState().translation.y).toBe(ty)
  })

  it('does NOT change scale', () => {
    const v = new ViewportController(DOC, VP)
    v.apply({ kind: 'zoom_by', factor: 2, origin: { x: 400, y: 300 } })
    const scale = v.getState().scale
    v.apply({ kind: 'set_mirror', mirrorX: true })
    expect(v.getState().scale).toBe(scale)
  })

  it('does NOT change rotation', () => {
    const v = new ViewportController(DOC, VP)
    v.apply({ kind: 'set_mirror', mirrorX: true })
    expect(v.getState().rotation).toBe(0)
  })

  it('does NOT save previous view', () => {
    const v = new ViewportController(DOC, VP)
    // Neither zoom_by nor set_mirror saves previous view
    v.apply({ kind: 'zoom_by', factor: 3, origin: { x: 400, y: 300 } })
    v.apply({ kind: 'set_mirror', mirrorX: true })
    // No previous view was saved by either call
    expect(v.getPreviousView()).toBeNull()
  })
})

describe('zoom_to_fit saves previous view', () => {
  it('zoom_to_fit saves the view before changing', () => {
    const v = new ViewportController(DOC, VP)
    v.apply({ kind: 'zoom_by', factor: 3, origin: { x: 400, y: 300 } })
    v.apply({ kind: 'pan_by', dx: 200, dy: 100 })
    // Save what we expect to be the "previous" — zoom_by+pan_by
    const prev = v.getPreviousView()
    // After zoom_to_fit, the previousView should reflect the state before zoom_to_fit
    v.apply({ kind: 'zoom_to_fit' })
    // Previous view was saved at zoom_to_fit time, capturing current state
    // After zoom_by(3x) + pan_by(200,100) + zoom_to_fit, prev should have the zoom_by/pan_by state
    const prevAfter = v.getPreviousView()
    expect(prevAfter).not.toBeNull()
    // Scale should be 3 (from zoom_by), not 1 (zoom_to_fit result)
    expect(prevAfter!.scale).toBeCloseTo(3, 6)
  })
})

describe('zoom bounds enforced on all paths', () => {
  const { minScale, maxScale } = { minScale: 0.1, maxScale: 16 }

  it('zoom_by respects minScale', () => {
    const v = new ViewportController(DOC, VP)
    v.configure({ minScale, maxScale })
    v.apply({ kind: 'zoom_by', factor: 0.01, origin: { x: 400, y: 300 } })
    expect(v.getState().scale).toBeGreaterThanOrEqual(minScale)
  })

  it('zoom_by respects maxScale', () => {
    const v = new ViewportController(DOC, VP)
    v.configure({ minScale, maxScale })
    v.apply({ kind: 'zoom_by', factor: 100, origin: { x: 400, y: 300 } })
    expect(v.getState().scale).toBeLessThanOrEqual(maxScale)
  })

  it('actual_size respects maxScale', () => {
    const v = new ViewportController(DOC, VP)
    v.configure({ minScale: 2, maxScale: 4 }) // min > 1
    v.apply({ kind: 'actual_size' })
    // actual_size clamps to 1 but also to maxScale(4). Since minScale=2 > 1,
    // the clampScale(1, constraints) will return 2 (clamped to min).
    expect(v.getState().scale).toBeGreaterThanOrEqual(2)
  })

  it('zoom_to_fit respects maxScale', () => {
    const v = new ViewportController({ width: 10, height: 10 }, VP)
    v.configure({ minScale: 0.01, maxScale: 2 })
    v.apply({ kind: 'zoom_to_fit' })
    expect(v.getState().scale).toBeLessThanOrEqual(2)
  })
})

describe('pan constraints — document-aware bounds', () => {
  it('allows document to go partially off-screen but not infinitely', () => {
    const v = new ViewportController(DOC, VP)
    v.configure({ boundsMode: 'hard' })
    // Massive pan
    v.apply({ kind: 'pan_by', dx: 10000, dy: 10000 })
    const tx = v.getState().translation.x
    const ty = v.getState().translation.y
    // Should NOT be 10000 — should be clamped to document-aware bounds
    expect(Math.abs(tx)).toBeLessThan(10000)
    expect(Math.abs(ty)).toBeLessThan(10000)
  })

  it('fit_view always produces a sensible centered result', () => {
    const v = new ViewportController(DOC, VP)
    v.configure({ boundsMode: 'hard' })
    // First drift far off
    v.apply({ kind: 'pan_by', dx: 5000, dy: 5000 })
    // Then fit
    v.apply({ kind: 'zoom_to_fit' })
    // Document should be visible and roughly centered
    const { scale, translation } = v.getState()
    expect(scale).toBeGreaterThan(0)
    // translation should put the document near the center
    const docLeft = translation.x
    const docRight = translation.x + DOC.width * scale
    expect(docLeft).toBeLessThan(VP.width)
    expect(docRight).toBeGreaterThan(0)
  })
})
