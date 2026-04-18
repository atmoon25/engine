import { describe, it, expect } from 'vitest'
import { extractCoalescedSamples } from '../../src/normalize/coalesced.js'

describe('extractCoalescedSamples', () => {
  it('falls back to the original event when getCoalescedEvents is missing', () => {
    const fake = { clientX: 1, clientY: 2 } as unknown as PointerEvent
    const out = extractCoalescedSamples(fake)
    expect(out).toHaveLength(1)
    expect(out[0]).toBe(fake)
  })

  it('returns coalesced events when provided', () => {
    const a = { clientX: 1 } as unknown as PointerEvent
    const b = { clientX: 2 } as unknown as PointerEvent
    const fake = {
      clientX: 5,
      getCoalescedEvents: () => [a, b],
    } as unknown as PointerEvent
    const out = extractCoalescedSamples(fake)
    expect(out).toEqual([a, b])
  })

  it('falls back when coalesced list is empty', () => {
    const fake = { clientX: 5, getCoalescedEvents: () => [] } as unknown as PointerEvent
    const out = extractCoalescedSamples(fake)
    expect(out[0]).toBe(fake)
  })
})
