import { describe, it, expect } from 'vitest'
import { RingBuffer } from '../../src/util/ring-buffer.js'

describe('RingBuffer', () => {
  it('stores items up to capacity', () => {
    const r = new RingBuffer<number>(3)
    r.push(1); r.push(2); r.push(3)
    expect(r.size()).toBe(3)
    expect(r.toArray()).toEqual([1, 2, 3])
    expect(r.last()).toBe(3)
  })

  it('overwrites oldest on overflow', () => {
    const r = new RingBuffer<number>(3)
    r.push(1); r.push(2); r.push(3); r.push(4)
    expect(r.size()).toBe(3)
    expect(r.toArray()).toEqual([2, 3, 4])
    expect(r.at(0)).toBe(2)
    expect(r.at(2)).toBe(4)
  })

  it('clears state', () => {
    const r = new RingBuffer<number>(3)
    r.push(1); r.push(2)
    r.clear()
    expect(r.size()).toBe(0)
    expect(r.last()).toBeUndefined()
  })

  it('rejects bad capacity', () => {
    expect(() => new RingBuffer(0)).toThrow()
  })
})
