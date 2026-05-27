import { describe, expect, it } from 'vitest'
import { WATERCOLOR_DEFAULTS } from '@drawtopia/engine-core'
import { WET_PARAM_SWITCH_KEYS, wetParamsNeedFreshSurface } from '../src/renderer.js'

describe('wet parameter switch guard', () => {
  it('treats sheet/compositor watercolor changes as requiring a fresh wet surface', () => {
    expect(WET_PARAM_SWITCH_KEYS).toContain('paperGrainStrength')
    expect(WET_PARAM_SWITCH_KEYS).toContain('paperTooth')
    expect(WET_PARAM_SWITCH_KEYS).toContain('granulation')
    expect(WET_PARAM_SWITCH_KEYS).toContain('pigmentDensity')

    const previous = { ...WATERCOLOR_DEFAULTS, paperGrainStrength: 0.2 }
    const next = { ...previous, paperGrainStrength: 0.8 }
    expect(wetParamsNeedFreshSurface(previous, next)).toBe(true)
  })

  it('does not bake just because a purely brush-deposit parameter changed', () => {
    const previous = { ...WATERCOLOR_DEFAULTS, flow: 0.2, pigmentLoad: 0.4 }
    const next = { ...previous, flow: 0.9, pigmentLoad: 0.9 }
    expect(wetParamsNeedFreshSurface(previous, next)).toBe(false)
  })

  it('does not contain surfaceId until Phase 7 explicitly bridges it', () => {
    expect(WET_PARAM_SWITCH_KEYS).not.toContain('surfaceId')
    expect(WET_PARAM_SWITCH_KEYS).toContain('paperId')
    expect(WET_PARAM_SWITCH_KEYS).toContain('paperScale')
  })
})
