import { describe, it, expect } from 'vitest'
import { validateBrushDefinition } from '../../src/brush/validate.js'
import type { BrushDefinition } from '../../src/types/brush.js'

const makeBrush = (overrides: Partial<BrushDefinition> = {}): BrushDefinition => ({
  id: 'b1',
  name: 'Soft',
  stamp: { size: 12, opacity: 0.8 },
  path: {
    spacing: { base: 0.1, minDistance: 0.5 },
    smoothing: { mode: 'ema', amount: 0.4 },
  },
  shape: { kind: 'soft-circle', hardness: 0.5 },
  ...overrides,
})

describe('validateBrushDefinition', () => {
  it('accepts a well-formed brush', () => {
    const r = validateBrushDefinition(makeBrush())
    expect(r.ok).toBe(true)
  })

  it('rejects empty id', () => {
    const r = validateBrushDefinition(makeBrush({ id: '' }))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('rejects out-of-range opacity', () => {
    const r = validateBrushDefinition(makeBrush({ stamp: { size: 5, opacity: 2 } }))
    expect(r.ok).toBe(false)
  })

  it('rejects unknown smoothing mode', () => {
    const r = validateBrushDefinition(makeBrush({
      path: {
        spacing: { base: 0.1, minDistance: 0 },
        smoothing: { mode: 'wat' as never },
      },
    }))
    expect(r.ok).toBe(false)
  })
})
