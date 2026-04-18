import { describe, it, expect } from 'vitest'
import { computeContactRadius } from '../../src/normalize/contact-radius.js'

const evt = (partial: Partial<PointerEvent>): PointerEvent => partial as unknown as PointerEvent

describe('computeContactRadius', () => {
  it('returns undefined when width and height are both missing', () => {
    expect(computeContactRadius(evt({}))).toBeUndefined()
  })

  it('returns undefined when both dimensions are zero', () => {
    expect(computeContactRadius(evt({ width: 0, height: 0 }))).toBeUndefined()
  })

  it('takes half of the larger dimension', () => {
    expect(computeContactRadius(evt({ width: 30, height: 10 }))).toBe(15)
    expect(computeContactRadius(evt({ width: 4, height: 20 }))).toBe(10)
  })

  it('treats a single non-zero dimension as valid', () => {
    expect(computeContactRadius(evt({ width: 8, height: 0 }))).toBe(4)
  })
})
