import { describe, it, expect } from 'vitest'
import { ViewportController } from '../../src/viewport/controller.js'

describe('ViewportController', () => {
  it('starts at identity', () => {
    const v = new ViewportController({ width: 100, height: 100 })
    const s = v.getState()
    expect(s.scale).toBe(1)
    expect(s.translation).toEqual({ x: 0, y: 0 })
  })

  it('pan_by adds to translation', () => {
    const v = new ViewportController({ width: 100, height: 100 })
    v.apply({ kind: 'pan_by', dx: 20, dy: -5 })
    expect(v.getState().translation).toEqual({ x: 20, y: -5 })
  })

  it('zoom_by keeps the origin point fixed', () => {
    const v = new ViewportController({ width: 100, height: 100 })
    // Before zoom: screen=(50,50) maps to document=(50,50) (identity).
    v.apply({ kind: 'zoom_by', factor: 2, origin: { x: 50, y: 50 } })
    // After zoom: document=(50,50) should still map to screen=(50,50).
    const t = v.getTransform()
    const screenAtOrigin = {
      x: t.matrix.a * 50 + t.matrix.c * 50 + t.matrix.tx,
      y: t.matrix.b * 50 + t.matrix.d * 50 + t.matrix.ty,
    }
    expect(screenAtOrigin.x).toBeCloseTo(50, 6)
    expect(screenAtOrigin.y).toBeCloseTo(50, 6)
  })

  it('clamp scale to constraints', () => {
    const v = new ViewportController({ width: 100, height: 100 })
    v.configure({ maxScale: 2 })
    v.apply({ kind: 'zoom_by', factor: 100, origin: { x: 0, y: 0 } })
    expect(v.getState().scale).toBe(2)
  })

  it('reset returns to identity', () => {
    const v = new ViewportController({ width: 100, height: 100 })
    v.apply({ kind: 'pan_by', dx: 30, dy: 30 })
    v.apply({ kind: 'reset' })
    expect(v.getState().scale).toBe(1)
    expect(v.getState().translation).toEqual({ x: 0, y: 0 })
  })
})
