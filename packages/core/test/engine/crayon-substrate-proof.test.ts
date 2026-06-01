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

describe('crayonDeposit — substrate comparison', () => {
  it('SURFACE_ID_NONE (not present) returns coverageAlpha unchanged', () => {
    const result = crayonDeposit({
      coverageAlpha: 0.8, pressure: 0.5,
      surface: notPresentSurface, passCount: 1,
    })
    expect(result.depositAlpha).toBeCloseTo(0.8, 5)
  })

  it('rough toothy surface with valleys produces more paper gaps than smooth surface', () => {
    // Valley pixel on rough paper: low height + high tooth
    const roughValley: SurfaceSample = {
      present: true, height: 0.3, absorbency: 0.5, tooth: 0.8, weave: 0,
      encoding: 'full-physical',
    }
    // Smooth surface: neutral height, no tooth
    const smooth: SurfaceSample = {
      present: true, height: 0.5, absorbency: 0.5, tooth: 0, weave: 0,
      encoding: 'legacy-height',
    }

    const roughResult = crayonDeposit({
      coverageAlpha: 0.8, pressure: 0.2,
      surface: roughValley, passCount: 1,
    })
    const smoothResult = crayonDeposit({
      coverageAlpha: 0.8, pressure: 0.2,
      surface: smooth, passCount: 1,
    })
    // Rough surface valleys leave more paper gaps (lower alpha)
    expect(roughResult.depositAlpha).toBeLessThan(smoothResult.depositAlpha)
  })

  it('surface not present bypasses all modulation', () => {
    const notPresent = crayonDeposit({
      coverageAlpha: 0.8, pressure: 0.5,
      surface: notPresentSurface, passCount: 1,
    })
    expect(notPresent.depositAlpha).toBeCloseTo(0.8, 5)
  })

  it('deterministic: same params produce same output', () => {
    const valley: SurfaceSample = {
      present: true, height: 0.3, absorbency: 0.5, tooth: 0.8, weave: 0,
      encoding: 'full-physical',
    }
    const params = { coverageAlpha: 0.7, pressure: 0.3, surface: valley, passCount: 2 }
    const preview = crayonDeposit(params)
    const final = crayonDeposit(params)
    expect(final.depositAlpha).toBe(preview.depositAlpha)
  })

  it('high pressure on rough valley fills gaps — approaches smooth-surface alpha', () => {
    const roughValley: SurfaceSample = {
      present: true, height: 0.3, absorbency: 0.5, tooth: 0.8, weave: 0,
      encoding: 'full-physical',
    }
    const smooth: SurfaceSample = {
      present: true, height: 0.5, absorbency: 0.5, tooth: 0, weave: 0,
      encoding: 'legacy-height',
    }

    const highPressureRough = crayonDeposit({
      coverageAlpha: 0.8, pressure: 1,
      surface: roughValley, passCount: 4,
    })
    const smoothResult = crayonDeposit({
      coverageAlpha: 0.8, pressure: 0.5,
      surface: smooth, passCount: 1,
    })
    // At max pressure + many passes, rough should approach smooth coverage
    expect(highPressureRough.depositAlpha).toBeGreaterThanOrEqual(smoothResult.depositAlpha * 0.5)
  })
})