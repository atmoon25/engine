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

  it('pass 3 applies ~0.95x (higher than pass 2)', () => {
    const pass2 = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0.5, surface: defaultSurface, passCount: 2,
    })
    const pass3 = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0.5, surface: defaultSurface, passCount: 3,
    })
    expect(pass3.depositAlpha).toBeGreaterThan(pass2.depositAlpha)
    expect(pass3.depositAlpha).toBeCloseTo(0.95, 5)
  })

  it('tooth 1 + pressure 0 reduces significantly', () => {
    const roughSurface: SurfaceSample = { ...defaultSurface, tooth: 1 }
    const result = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0, surface: roughSurface, passCount: 1,
    })
    // pass 1=0.60, tooth 1 * (1-0) = 1, coverage *= (1 - 1*0.7) = 0.3
    // 0.60 * 0.30 = 0.18
    expect(result.depositAlpha).toBeCloseTo(0.18, 5)
  })

  it('tooth 1 + pressure 1 cancels tooth reduction', () => {
    const roughSurface: SurfaceSample = { ...defaultSurface, tooth: 1 }
    const result = crayonDeposit({
      coverageAlpha: 1.0, pressure: 1, surface: roughSurface, passCount: 1,
    })
    // pressure 1 => toothEffect = 1 * 0 = 0, no tooth reduction
    expect(result.depositAlpha).toBeCloseTo(0.60, 5)
  })

  it('height 1.0 reduces vs height 0.5', () => {
    const tallSurface: SurfaceSample = { ...defaultSurface, height: 1.0 }
    const resultTall = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0.5, surface: tallSurface, passCount: 1,
    })
    const resultNeutral = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0.5, surface: defaultSurface, passCount: 1,
    })
    expect(resultTall.depositAlpha).toBeLessThan(resultNeutral.depositAlpha)
    // height 1.0: heightDelta = (1.0-0.5)*0.20 = 0.10, coverage *= 0.90
    expect(resultTall.depositAlpha).toBeCloseTo(0.60 * 0.90, 5)
  })

  it('height 0.0 increases vs height 0.5', () => {
    const lowSurface: SurfaceSample = { ...defaultSurface, height: 0.0 }
    const resultLow = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0.5, surface: lowSurface, passCount: 1,
    })
    const resultNeutral = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0.5, surface: defaultSurface, passCount: 1,
    })
    expect(resultLow.depositAlpha).toBeGreaterThan(resultNeutral.depositAlpha)
    // height 0.0: heightDelta = (0.0-0.5)*0.20 = -0.10, coverage *= 1.10
    expect(resultLow.depositAlpha).toBeCloseTo(0.60 * 1.10, 5)
  })

  it('result is clamped to [0, 1]', () => {
    // Extreme negative height modulation pushing above 1
    const extremeLow: SurfaceSample = { ...defaultSurface, height: 0 }
    const r1 = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0, surface: extremeLow, passCount: 3,
    })
    // pass 3 = 0.95, heightDelta = -0.10, coverage *= 1.10, tooth=0 => 0.95*1.10 = 1.045, clamped to 1
    expect(r1.depositAlpha).toBeLessThanOrEqual(1)
    expect(r1.depositAlpha).toBeGreaterThanOrEqual(0)

    // Extreme values that push below 0
    const extremeRough: SurfaceSample = { ...defaultSurface, tooth: 1 }
    const r2 = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0, surface: extremeRough, passCount: 1,
    })
    // 0.60 * 0.30 = 0.18 — still positive
    expect(r2.depositAlpha).toBeLessThanOrEqual(1)
    expect(r2.depositAlpha).toBeGreaterThanOrEqual(0)
  })
})
