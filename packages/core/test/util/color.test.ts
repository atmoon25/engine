import { describe, it, expect } from 'vitest'
import { parseColor, rgbaToBytes } from '../../src/util/color.js'

describe('parseColor', () => {
  it('parses six-digit hex', () => {
    const c = parseColor('#ff0000')
    expect(c).toEqual({ r: 1, g: 0, b: 0, a: 1 })
  })

  it('parses three-digit hex', () => {
    const c = parseColor('#0f0')
    expect(c).toEqual({ r: 0, g: 1, b: 0, a: 1 })
  })

  it('parses eight-digit hex with alpha', () => {
    const c = parseColor('#0000ff80')
    expect(c.r).toBe(0)
    expect(c.b).toBe(1)
    expect(c.a).toBeCloseTo(128 / 255, 3)
  })

  it('parses rgba()', () => {
    const c = parseColor('rgba(255, 128, 0, 0.5)')
    expect(c.r).toBe(1)
    expect(c.g).toBeCloseTo(128 / 255, 3)
    expect(c.b).toBe(0)
    expect(c.a).toBe(0.5)
  })

  it('passes ColorRGBA through clamped', () => {
    const c = parseColor({ r: 2, g: -1, b: 0.5, a: 0.5 })
    expect(c).toEqual({ r: 1, g: 0, b: 0.5, a: 0.5 })
  })

  it('rgbaToBytes converts to 0..255', () => {
    const bytes = rgbaToBytes({ r: 1, g: 0.5, b: 0, a: 1 })
    expect(Array.from(bytes)).toEqual([255, 128, 0, 255])
  })
})
