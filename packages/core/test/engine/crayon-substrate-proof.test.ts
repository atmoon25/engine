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

const roughSurface: SurfaceSample = {
  present: true,
  height: 0.5,
  absorbency: 0.5,
  tooth: 1,
  weave: 0,
  encoding: 'full-physical',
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
  it('SURFACE_ID_NONE (not present) matches baseline paint-source-raster output', () => {
    const result = crayonDeposit({
      coverageAlpha: 0.8, pressure: 0.5,
      surface: notPresentSurface, passCount: 1,
    })
    expect(result.depositAlpha).toBeCloseTo(0.8, 5)
  })

  it('rough toothy surface produces lower coverage (more paper gaps) than smooth at low pressure', () => {
    const smooth = crayonDeposit({
      coverageAlpha: 0.8, pressure: 0,
      surface: defaultSurface, passCount: 1,
    })
    const rough_ = crayonDeposit({
      coverageAlpha: 0.8, pressure: 0,
      surface: roughSurface, passCount: 1,
    })
    // Smooth (tooth=0): 0.8 * 0.60 = 0.48 (pass 1), no tooth reduction
    // Rough (tooth=1): toothEffect = 1 * 1 = 1, coverage *= (1 - 1*0.5) = 0.50
    // 0.48 * 0.50 = 0.24
    expect(smooth.depositAlpha).toBeCloseTo(0.48, 5)
    expect(rough_.depositAlpha).toBeCloseTo(0.24, 5)
    expect(rough_.depositAlpha).toBeLessThan(smooth.depositAlpha)
  })

  it('surface not present bypasses all modulation (no pass buildup or tooth)', () => {
    const notPresent = crayonDeposit({
      coverageAlpha: 0.8, pressure: 0.5,
      surface: notPresentSurface, passCount: 1,
    })
    expect(notPresent.depositAlpha).toBeCloseTo(0.8, 5)
  })

  it('committed tile alpha matches preview alpha (deterministic)', () => {
    const params = { coverageAlpha: 0.7, pressure: 0.3, surface: roughSurface, passCount: 2 }
    const preview = crayonDeposit(params)
    const final = crayonDeposit(params)
    expect(final.depositAlpha).toBe(preview.depositAlpha)
  })

  it('high pressure on rough surface fills gaps — matches smooth surface alpha', () => {
    const highPressure = crayonDeposit({
      coverageAlpha: 0.8, pressure: 1,
      surface: roughSurface, passCount: 3,
    })
    const smoothPass3 = crayonDeposit({
      coverageAlpha: 0.8, pressure: 1,
      surface: defaultSurface, passCount: 3,
    })
    // pressure=1 cancels tooth for both: toothEffect = 1 * 0 = 0
    // pass 3 uses 0.80 (pass >= 2 threshold)
    // 0.8 * 0.80 = 0.64
    expect(highPressure.depositAlpha).toBeCloseTo(0.64, 5)
    expect(smoothPass3.depositAlpha).toBeCloseTo(0.64, 5)
  })
})
