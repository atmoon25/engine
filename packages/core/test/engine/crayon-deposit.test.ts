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

  it('neutral surface with moderate pressure deposits fully', () => {
    const result = crayonDeposit({
      coverageAlpha: 1.0,
      pressure: 0.5,
      surface: defaultSurface,
      passCount: 1,
    })
    // neutral height(0.5), tooth(0): rawContact = 0.5
    // threshold at pressure=0.5: 0.27, smoothstep(0.5, 0.27, 0.39) = 1.0
    expect(result.depositAlpha).toBeCloseTo(1.0, 3)
  })

  it('deep valley (height=0.25, tooth=1) with no pressure drops out significantly', () => {
    const valley: SurfaceSample = { ...defaultSurface, height: 0.25, tooth: 1 }
    const result = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0, surface: valley, passCount: 1,
    })
    // rawContact = 0.25 * (1 + 0.6) = 0.40
    // threshold = 0.38, smoothstep(0.40, 0.38, 0.50): ~0.16
    expect(result.depositAlpha).toBeLessThan(0.5)
  })

  it('same valley with high pressure fills the gap', () => {
    const valley: SurfaceSample = { ...defaultSurface, height: 0.25, tooth: 1 }
    const lowPressure = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0, surface: valley, passCount: 1,
    })
    const highPressure = crayonDeposit({
      coverageAlpha: 1.0, pressure: 1, surface: valley, passCount: 1,
    })
    // High pressure (1): threshold = 0.38 - 0.22 = 0.16
    // smoothstep(0.40, 0.16, 0.28): 0.40 > 0.28 => 1.0
    expect(highPressure.depositAlpha).toBeGreaterThan(lowPressure.depositAlpha)
    expect(highPressure.depositAlpha).toBeCloseTo(1.0, 2)
  })

  it('high peak (height=0.7) on any surface deposits fully at any pressure', () => {
    const peak: SurfaceSample = { ...defaultSurface, height: 0.7, tooth: 1 }
    const result = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0, surface: peak, passCount: 1,
    })
    // rawContact = 0.7 * (1 + 0.6) = 1.12
    // threshold = 0.38, smoothstep(1.12, 0.38, 0.50): 1.0
    expect(result.depositAlpha).toBeGreaterThan(0.95)
  })

  it('repeated passes on valley fill gaps progressively', () => {
    const valley: SurfaceSample = { ...defaultSurface, height: 0.3, tooth: 0.8 }
    const pass1Result = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0, surface: valley, passCount: 1,
    })
    const pass4Result = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0, surface: valley, passCount: 4,
    })
    // passCount lowers threshold: pass 1: 0.38, pass 4: 0.38 - 3*0.07 = 0.17
    expect(pass4Result.depositAlpha).toBeGreaterThan(pass1Result.depositAlpha)
  })

  it('low height valley produces less deposit than high height peak on rough surface', () => {
    const valley: SurfaceSample = { ...defaultSurface, height: 0.3, tooth: 0.5 }
    const peak: SurfaceSample = { ...defaultSurface, height: 0.7, tooth: 0.5 }
    const pressure = 0.3
    const valleyResult = crayonDeposit({
      coverageAlpha: 1.0, pressure, surface: valley, passCount: 1,
    })
    const peakResult = crayonDeposit({
      coverageAlpha: 1.0, pressure, surface: peak, passCount: 1,
    })
    expect(peakResult.depositAlpha).toBeGreaterThan(valleyResult.depositAlpha)
  })

  it('high weave causes more dropout than low weave on same height', () => {
    const lowWeave: SurfaceSample = { ...defaultSurface, height: 0.5, tooth: 0.5, weave: 0 }
    const highWeave: SurfaceSample = { ...defaultSurface, height: 0.5, tooth: 0.5, weave: 1 }
    const lowResult = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0, surface: lowWeave, passCount: 1,
    })
    const highResult = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0, surface: highWeave, passCount: 1,
    })
    // Weave adds directional thread gap dropout
    expect(highResult.depositAlpha).toBeLessThanOrEqual(lowResult.depositAlpha)
  })

  it('result is clamped to [0, 1]', () => {
    const r1 = crayonDeposit({
      coverageAlpha: 1.0, pressure: 0.5, surface: defaultSurface, passCount: 1,
    })
    expect(r1.depositAlpha).toBeLessThanOrEqual(1)
    expect(r1.depositAlpha).toBeGreaterThanOrEqual(0)
  })
})