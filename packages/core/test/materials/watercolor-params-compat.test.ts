import { describe, expect, it } from 'vitest'
import { resolveWatercolorParams } from '../../src/materials/watercolor-params.js'

describe('watercolor-params paperId → surfaceId compatibility', () => {
  it('copies paperId to surfaceId when surfaceId is not set', () => {
    const result = resolveWatercolorParams(undefined, { paperId: 'hot-press-300' })
    expect(result.surfaceId).toBe('hot-press-300')
  })

  it('keeps surfaceId as default when paperId is none and surfaceId is not set', () => {
    const result = resolveWatercolorParams(undefined, { paperId: 'none' })
    // The resolver schema default for surfaceId is 'cold-press-140', but
    // the compat code in resolveWatercolorParams should copy 'none' into surfaceId
    // because paperId is explicitly set. Let's check the actual behavior:
    // paperId is a string layerExclusive field; if paperId='none' is passed,
    // the resolver reads it as paperId='none'. Then compat checks
    // hasSurfaceId=false, hasPaperId=true, so it copies paperId to surfaceId.
    expect(result.surfaceId).toBe('none')
  })

  it('surfaceId takes precedence when both are set', () => {
    const result = resolveWatercolorParams(undefined, {
      paperId: 'hot-press-300',
      surfaceId: 'cold-press-140',
    })
    expect(result.surfaceId).toBe('cold-press-140')
  })

  it('copies paperScale to surfaceScale when surfaceScale is not set', () => {
    const result = resolveWatercolorParams(undefined, { paperScale: 2.5 })
    expect(result.surfaceScale).toBe(2.5)
  })

  it('surfaceScale takes precedence when both are set', () => {
    const result = resolveWatercolorParams(undefined, {
      paperScale: 2.5,
      surfaceScale: 0.75,
    })
    expect(result.surfaceScale).toBe(0.75)
  })
})

describe('ResolvedWatercolorParams surface fields', () => {
  it('includes surfaceId, surfaceScale, surfaceStrength, surfaceRotation', () => {
    const result = resolveWatercolorParams(undefined, undefined)
    expect(result.surfaceId).toBeDefined()
    expect(result.surfaceScale).toBeDefined()
    expect(result.surfaceStrength).toBeDefined()
    expect(result.surfaceRotation).toBeDefined()
  })
})
