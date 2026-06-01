import { describe, it, expect } from 'vitest'
import { crayonDeposit } from '../../src/materials/crayon-deposit.js'
import type { SurfaceSample } from '../../src/types/surface-sampling.js'

const defaultSurface: SurfaceSample = {
  present: true,
  height: 0.5,
  absorbency: 0.5,
  tooth: 0,
  weave: 0,
  encoding: 'legacy-height',
}

const notPresentSurface: SurfaceSample = {
  present: false,
  height: 0.5,
  absorbency: 0.5,
  tooth: 0,
  weave: 0,
  encoding: 'legacy-height',
}

describe('crayonDeposit', () => {
  it('returns coverageAlpha unchanged when surface is not present', () => {
    const result = crayonDeposit({
      coverageAlpha: 0.8,
      pressure: 0.5,
      surface: notPresentSurface,
      passCount: 1,
    })
    expect(result.depositAlpha).toBeCloseTo(0.8, 5)
  })

  it('pass 1 applies ~0.6x reduction', () => {
    const result = crayonDeposit({
      coverageAlpha: 1.0,
      pressure: 0.5,
      surface: defaultSurface,
      passCount: 1,
    })
    // pass 1 = 0.60, neutral tooth (0) -> no effect, neutral height (0.5) -> no effect
    expect(result.depositAlpha).toBeCloseTo(0.60, 5)
  })

  it('pass 2 applies ~0.8x (higher than pass 1)', () => {
    const pass1 = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0.5, surface: defaultSurface, passCount: 1,
    })
    const pass2 = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0.5, surface: defaultSurface, passCount: 2,
    })
    expect(pass2.depositAlpha).toBeGreaterThan(pass1.depositAlpha)
    expect(pass2.depositAlpha).toBeCloseTo(0.80, 5)
  })

  it('pass 3+ also applies ~0.8x (pass >= 2 threshold)', () => {
    // With the updated pass buildup, pass 2-3 use the same 0.80 multiplier
    const pass3 = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0.5, surface: defaultSurface, passCount: 3,
    })
    expect(pass3.depositAlpha).toBeCloseTo(0.80, 5)
  })

  it('pass 4 applies ~0.95x (higher than pass 2-3)', () => {
    const pass4 = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0.5, surface: defaultSurface, passCount: 4,
    })
    expect(pass4.depositAlpha).toBeCloseTo(0.95, 5)
  })

  it('tooth 1 + pressure 0 reduces significantly — dry crayon leaves gaps', () => {
    const roughSurface: SurfaceSample = { ...defaultSurface, tooth: 1 }
    const result = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0, surface: roughSurface, passCount: 1,
    })
    // pass 1=0.60, toothEffect = 1 * (1-0) = 1, coverage *= (1 - 1*0.5) = 0.5
    // 0.60 * 0.50 = 0.30
    expect(result.depositAlpha).toBeCloseTo(0.30, 5)
  })

  it('tooth 1 + pressure 1 cancels tooth reduction — firm press fills paper', () => {
    const roughSurface: SurfaceSample = { ...defaultSurface, tooth: 1 }
    const result = crayonDeposit({
      coverageAlpha: 1.0, pressure: 1, surface: roughSurface, passCount: 1,
    })
    // pressure 1 => toothEffect = 1 * 0 = 0, no tooth reduction
    expect(result.depositAlpha).toBeCloseTo(0.60, 5)
  })

  it('height 1.0 increases deposit vs height 0.5 — peaks catch pigment', () => {
    const tallSurface: SurfaceSample = { ...defaultSurface, height: 1.0 }
    const resultTall = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0.5, surface: tallSurface, passCount: 1,
    })
    const resultNeutral = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0.5, surface: defaultSurface, passCount: 1,
    })
    // For dry media: raised surface catches more pigment
    expect(resultTall.depositAlpha).toBeGreaterThan(resultNeutral.depositAlpha)
    // height 1.0: heightDelta = (0.5-1.0)*0.18 = -0.09, coverage *= 1.09
    // 0.60 * 1.09 = 0.654
    expect(resultTall.depositAlpha).toBeCloseTo(0.60 * 1.09, 5)
  })

  it('height 0.0 decreases deposit vs height 0.5 — recesses get less pigment', () => {
    const lowSurface: SurfaceSample = { ...defaultSurface, height: 0.0 }
    const resultLow = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0.5, surface: lowSurface, passCount: 1,
    })
    const resultNeutral = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0.5, surface: defaultSurface, passCount: 1,
    })
    // For dry media: valleys receive less pigment
    expect(resultLow.depositAlpha).toBeLessThan(resultNeutral.depositAlpha)
    // height 0.0: heightDelta = (0.5-0.0)*0.18 = 0.09, coverage *= 0.91
    // 0.60 * 0.91 = 0.546
    expect(resultLow.depositAlpha).toBeCloseTo(0.60 * 0.91, 5)
  })

  it('result is clamped to [0, 1]', () => {
    // Height-driven increase (peaks)
    const extremeHigh: SurfaceSample = { ...defaultSurface, height: 1 }
    const r1 = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0, surface: extremeHigh, passCount: 4,
    })
    // pass 4 = 0.95, heightDelta = (0.5-1.0)*0.18 = -0.09, coverage *= 1.09
    // tooth=0 => 0.95*1.09 = 1.0355, clamped to 1
    expect(r1.depositAlpha).toBeLessThanOrEqual(1)
    expect(r1.depositAlpha).toBeGreaterThanOrEqual(0)

    // Rough surface with low pressure — coverage drops
    const extremeRough: SurfaceSample = { ...defaultSurface, tooth: 1 }
    const r2 = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0, surface: extremeRough, passCount: 1,
    })
    // 0.60 * 0.50 = 0.30 — positive, clamped range
    expect(r2.depositAlpha).toBeLessThanOrEqual(1)
    expect(r2.depositAlpha).toBeGreaterThanOrEqual(0)
  })
})
