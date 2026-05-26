import { describe, expect, it } from 'vitest'
import { getResolver } from '../../src/materials/param-resolver.js'
import { resolveWatercolorParams } from '../../src/materials/watercolor-params.js'

describe('getResolver', () => {
  it('returns a resolver with family watercolor', () => {
    const resolver = getResolver('watercolor')
    expect(resolver.family).toBe('watercolor')
    expect(typeof resolver.resolve).toBe('function')
  })

  it('returns a resolver with family acrylic', () => {
    const resolver = getResolver('acrylic')
    expect(resolver.family).toBe('acrylic')
    expect(typeof resolver.resolve).toBe('function')
  })

  it('returns a resolver with family oil', () => {
    const resolver = getResolver('oil')
    expect(resolver.family).toBe('oil')
    expect(typeof resolver.resolve).toBe('function')
  })
})

describe('watercolor param resolution', () => {
  it('brush params override layer params for normal fields like flow and bleed', () => {
    const resolver = getResolver('watercolor')
    const result = resolver.resolve(
      { flow: 0.2, bleed: 0.1 },
      { flow: 0.9, bleed: 0.8 },
    ) as Record<string, unknown>
    expect(result.flow).toBe(0.2)
    expect(result.bleed).toBe(0.1)
  })

  it('layerExclusive fields absorbency, paperId, paperScale are NOT overridable by brush', () => {
    const resolver = getResolver('watercolor')
    const result = resolver.resolve(
      { absorbency: 0.99, paperId: 'custom-paper', paperScale: 5 },
      { absorbency: 0.1, paperId: 'cold-press-140', paperScale: 0.5 },
    ) as Record<string, unknown>
    expect(result.absorbency).toBe(0.1)
    expect(result.paperId).toBe('cold-press-140')
    expect(result.paperScale).toBe(0.5)
  })

  it('invalid numbers (NaN, Infinity) fall back to schema default', () => {
    const resolver = getResolver('watercolor')
    const result = resolver.resolve(
      { flow: NaN, wetness: Infinity },
      undefined,
    ) as Record<string, unknown>
    expect(result.flow).toBe(0.7)
    expect(result.wetness).toBe(0.8)
  })

  it('invalid enum values fall back to schema default', () => {
    const resolver = getResolver('watercolor')
    const result = resolver.resolve(
      { cellMode: 'nonexistent' },
      undefined,
    ) as Record<string, unknown>
    expect(result.cellMode).toBe('natural')
  })
})

describe('resolveWatercolorParams wrapper', () => {
  it('produces the same output as direct getResolver call', () => {
    const brushParams = { flow: 0.3, bleed: 0.2 }
    const layerParams = { absorbency: 0.4, surfaceId: 'hot-press-300' }

    const viaWrapper = resolveWatercolorParams(brushParams, layerParams)
    const viaResolver = getResolver('watercolor').resolve(brushParams, layerParams)

    expect(viaWrapper).toEqual(viaResolver)
  })
})
