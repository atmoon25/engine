import { describe, it, expect } from 'vitest'
import { ViewportController } from '../../src/viewport/controller.js'
import { applyPanBounds } from '../../src/viewport/constraints.js'

describe('applyPanBounds', () => {
  it('is a no-op when boundsMode is none', () => {
    const state = {
      translation: { x: 9999, y: -9999 },
      scale: 1, rotation: 0,
      viewportSize: { width: 200, height: 200 },
      devicePixelRatio: 1,
      documentSize: { width: 100, height: 100 },
    }
    const out = applyPanBounds(state, {
      minScale: 0.1, maxScale: 10, rotationEnabled: false, boundsMode: 'none',
    })
    expect(out).toBe(state.translation)
  })

  it('hard clamps translation when document is smaller than viewport', () => {
    // Document 100x100, viewport 200x200. Document must stay fully inside.
    const state = {
      translation: { x: 500, y: -500 },
      scale: 1, rotation: 0,
      viewportSize: { width: 200, height: 200 },
      devicePixelRatio: 1,
      documentSize: { width: 100, height: 100 },
    }
    const out = applyPanBounds(state, {
      minScale: 0.1, maxScale: 10, rotationEnabled: false, boundsMode: 'hard',
    })
    // Valid translation range: [0, 100] on each axis (docW=100, vpW=200).
    expect(out.x).toBeGreaterThanOrEqual(0)
    expect(out.x).toBeLessThanOrEqual(100)
    expect(out.y).toBeGreaterThanOrEqual(0)
    expect(out.y).toBeLessThanOrEqual(100)
  })

  it('elastic permits extra slack beyond hard limits', () => {
    const state = {
      translation: { x: 500, y: 0 },
      scale: 1, rotation: 0,
      viewportSize: { width: 200, height: 200 },
      devicePixelRatio: 1,
      documentSize: { width: 100, height: 100 },
    }
    const elastic = applyPanBounds(state, {
      minScale: 0.1, maxScale: 10, rotationEnabled: false, boundsMode: 'elastic',
    })
    const hard = applyPanBounds(state, {
      minScale: 0.1, maxScale: 10, rotationEnabled: false, boundsMode: 'hard',
    })
    expect(elastic.x).toBeGreaterThan(hard.x)
  })
})

describe('ViewportController enforces bounds on pan', () => {
  it('clamps pan_by under hard bounds', () => {
    const v = new ViewportController({ width: 100, height: 100 }, { width: 200, height: 200 })
    v.configure({ boundsMode: 'hard' })
    v.apply({ kind: 'pan_by', dx: 10000, dy: 10000 })
    const s = v.getState()
    // Under hard bounds with a 100 doc at scale 1 in a 200 viewport the
    // translation is limited to [0, 100] on each axis.
    expect(s.translation.x).toBeLessThanOrEqual(100)
    expect(s.translation.x).toBeGreaterThanOrEqual(0)
    expect(s.translation.y).toBeLessThanOrEqual(100)
    expect(s.translation.y).toBeGreaterThanOrEqual(0)
  })

  it('reapplies bounds when boundsMode is enabled after a wild pan', () => {
    const v = new ViewportController({ width: 100, height: 100 }, { width: 200, height: 200 })
    v.apply({ kind: 'pan_by', dx: 10000, dy: 10000 })
    expect(v.getState().translation.x).toBe(10000)
    v.configure({ boundsMode: 'hard' })
    const tx = v.getState().translation.x
    expect(tx).toBeLessThan(10000)
  })

  it('does not touch translation when boundsMode is none', () => {
    const v = new ViewportController({ width: 100, height: 100 }, { width: 200, height: 200 })
    v.apply({ kind: 'pan_by', dx: 10000, dy: 10000 })
    expect(v.getState().translation).toEqual({ x: 10000, y: 10000 })
  })
})
