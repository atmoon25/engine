import { describe, it, expect } from 'vitest'
import { mat3, lerp, clamp } from '../../src/util/math.js'

describe('math helpers', () => {
  it('lerp interpolates linearly', () => {
    expect(lerp(0, 10, 0.5)).toBe(5)
    expect(lerp(-5, 5, 0)).toBe(-5)
  })

  it('clamp confines values', () => {
    expect(clamp(5, 0, 10)).toBe(5)
    expect(clamp(-1, 0, 10)).toBe(0)
    expect(clamp(11, 0, 10)).toBe(10)
  })

  it('mat3 identity passes points through', () => {
    const id = mat3.identity()
    expect(mat3.apply(id, { x: 5, y: 7 })).toEqual({ x: 5, y: 7 })
  })

  it('mat3 translate offsets points', () => {
    const m = mat3.translate(3, -2)
    expect(mat3.apply(m, { x: 1, y: 1 })).toEqual({ x: 4, y: -1 })
  })

  it('mat3 scale multiplies points', () => {
    const m = mat3.scale(2, 3)
    expect(mat3.apply(m, { x: 4, y: 5 })).toEqual({ x: 8, y: 15 })
  })

  it('mat3 invert round-trips', () => {
    const m = mat3.multiply(mat3.translate(10, -5), mat3.scale(2, 4))
    const inv = mat3.invert(m)
    const v = { x: 7, y: -3 }
    const projected = mat3.apply(m, v)
    const recovered = mat3.apply(inv, projected)
    expect(recovered.x).toBeCloseTo(v.x, 9)
    expect(recovered.y).toBeCloseTo(v.y, 9)
  })

  it('mat3 multiply composes order m * n applied to v ≡ m(n(v))', () => {
    const t = mat3.translate(2, 0)
    const s = mat3.scale(3, 1)
    const composed = mat3.multiply(t, s)
    const v = { x: 1, y: 1 }
    expect(mat3.apply(composed, v)).toEqual({ x: 5, y: 1 })
  })
})
