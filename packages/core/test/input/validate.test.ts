import { describe, it, expect } from 'vitest'
import { validateInputEvent } from '../../src/input/validate.js'
import type { NormalizedInputEvent, NormalizedInputSample } from '../../src/types/input.js'

const sample = (overrides: Partial<NormalizedInputSample> = {}): NormalizedInputSample => ({
  pointerId: 1,
  pointerType: 'mouse',
  phase: 'begin',
  x: 0, y: 0, timestamp: 0,
  pressure: 0.5, tiltX: 0, tiltY: 0,
  isPrimary: true,
  ...overrides,
})

describe('validateInputEvent', () => {
  it('accepts a clean begin event', () => {
    const r = validateInputEvent(null, { kind: 'begin', sample: sample() })
    expect(r.ok).toBe(true)
  })

  it('rejects NaN coordinates', () => {
    const r = validateInputEvent(null, { kind: 'begin', sample: sample({ x: NaN }) })
    expect(r.ok).toBe(false)
  })

  it('rejects move with empty samples', () => {
    const r = validateInputEvent({ kind: 'begin', sample: sample() }, { kind: 'move', samples: [] })
    expect(r.ok).toBe(false)
  })

  it('rejects out-of-order timestamps in move', () => {
    const prev: NormalizedInputEvent = { kind: 'begin', sample: sample({ timestamp: 100 }) }
    const next: NormalizedInputEvent = {
      kind: 'move',
      samples: [
        sample({ phase: 'move', timestamp: 50 }),
      ],
    }
    const r = validateInputEvent(prev, next)
    expect(r.ok).toBe(false)
  })

  it('accepts a monotonic move sequence', () => {
    const prev: NormalizedInputEvent = { kind: 'begin', sample: sample({ timestamp: 100 }) }
    const next: NormalizedInputEvent = {
      kind: 'move',
      samples: [
        sample({ phase: 'move', timestamp: 110 }),
        sample({ phase: 'move', timestamp: 120 }),
      ],
    }
    const r = validateInputEvent(prev, next)
    expect(r.ok).toBe(true)
  })
})
