import { describe, it, expect } from 'vitest'
import { ViewportController } from '../../src/viewport/controller.js'
import { documentToViewport } from '../../src/viewport/transform.js'

describe('zoom_to (absolute)', () => {
  it('jumps to an absolute scale with clamp', () => {
    const v = new ViewportController({ width: 100, height: 100 })
    v.configure({ maxScale: 4 })
    v.apply({ kind: 'zoom_to', scale: 10 })
    expect(v.getState().scale).toBe(4)
  })

  it('keeps the origin point fixed under the viewport', () => {
    const v = new ViewportController({ width: 100, height: 100 }, { width: 200, height: 200 })
    // Point (50,50) in document at identity is at viewport (50,50).
    v.apply({ kind: 'zoom_to', scale: 3, origin: { x: 50, y: 50 } })
    const after = documentToViewport(v.getTransform(), { x: 50, y: 50 })
    expect(after.x).toBeCloseTo(50, 6)
    expect(after.y).toBeCloseTo(50, 6)
  })

  it('defaults origin to viewport center when omitted', () => {
    const v = new ViewportController({ width: 100, height: 100 }, { width: 200, height: 200 })
    // At identity, document (100,100) maps to viewport (100,100) — the center.
    v.apply({ kind: 'zoom_to', scale: 2 })
    const center = documentToViewport(v.getTransform(), { x: 100, y: 100 })
    expect(center.x).toBeCloseTo(100, 6)
    expect(center.y).toBeCloseTo(100, 6)
  })
})

describe('rotate_by anchors its origin', () => {
  it('keeps the gesture origin stationary across rotation', () => {
    const v = new ViewportController({ width: 100, height: 100 }, { width: 200, height: 200 })
    v.configure({ rotationEnabled: true })
    // At identity, document (40, 80) maps to viewport (40, 80).
    const origin = { x: 40, y: 80 }
    v.apply({ kind: 'rotate_by', delta: Math.PI / 3, origin })
    // Finding the document point that maps to `origin` before rotation means
    // that same document point still maps near `origin` afterward — proved by
    // sampling document (40, 80) in the *post-rotation* transform and checking
    // what viewport point currently maps to `origin`.
    // Simpler check: apply inverse to verify origin round-trips consistent.
    const t = v.getTransform()
    // Doc point that was under origin pre-rotate is (40, 80) with no trans/scale.
    const after = documentToViewport(t, { x: 40, y: 80 })
    expect(after.x).toBeCloseTo(origin.x, 6)
    expect(after.y).toBeCloseTo(origin.y, 6)
  })

  it('is ignored when rotationEnabled=false', () => {
    const v = new ViewportController({ width: 100, height: 100 })
    v.apply({ kind: 'rotate_by', delta: 1, origin: { x: 0, y: 0 } })
    expect(v.getState().rotation).toBe(0)
  })
})

describe('rotate_to (absolute)', () => {
  it('sets rotation directly when enabled', () => {
    const v = new ViewportController({ width: 100, height: 100 })
    v.configure({ rotationEnabled: true })
    v.apply({ kind: 'rotate_to', rotation: Math.PI / 2 })
    expect(v.getState().rotation).toBeCloseTo(Math.PI / 2, 9)
  })

  it('snaps to rotationSnapAngle', () => {
    const v = new ViewportController({ width: 100, height: 100 })
    const snap = Math.PI / 4
    v.configure({ rotationEnabled: true, rotationSnapAngle: snap })
    // 0.78 is within 10% of 45° = 0.7854; should snap.
    v.apply({ kind: 'rotate_to', rotation: 0.78 })
    expect(v.getState().rotation).toBeCloseTo(snap, 9)
  })
})
