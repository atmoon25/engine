import { describe, it, expect } from 'vitest'
import { standardPolicy, nonePolicy } from '../../src/policy/touch-routing.js'

describe('touch routing policies', () => {
  it('standard routes pen to draw', () => {
    const p = standardPolicy()
    expect(p.route({ pointerType: 'pen', activePointers: 1, isPrimary: true })).toBe('draw')
  })

  it('standard routes second touch to gesture', () => {
    const p = standardPolicy()
    expect(p.route({ pointerType: 'touch', activePointers: 2, isPrimary: true })).toBe('gesture')
  })

  it('standard routes single touch to draw', () => {
    const p = standardPolicy()
    expect(p.route({ pointerType: 'touch', activePointers: 1, isPrimary: true })).toBe('draw')
  })

  it('none policy routes everything to draw', () => {
    const p = nonePolicy()
    expect(p.route({ pointerType: 'mouse', activePointers: 1, isPrimary: false })).toBe('draw')
  })
})
