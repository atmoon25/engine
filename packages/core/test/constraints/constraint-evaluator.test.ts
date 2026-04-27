import { describe, it, expect } from 'vitest'
import {
  isPixelAllowedByConstraint,
  isPointAllowedByConstraint,
} from '../../src/constraints/constraint-evaluator.js'
import { resolveRasterConstraint } from '../../src/constraints/constraint-resolver.js'
import { MaskAssetRegistry } from '../../src/constraints/mask-asset-registry.js'
import { resolveMaskSourceToBinaryData } from '../../src/constraints/mask-source.js'
import type { ResolvedRasterConstraint } from '../../src/types/constraint.js'
import { layerId } from '../../src/types/ids.js'

const TARGET_LAYER = layerId('layer:1')

const buildBinaryConstraint = (
  data: Uint8Array, w: number, h: number,
  mode: 'inside' | 'outside' = 'inside',
): ResolvedRasterConstraint => ({
  kind: 'mask', width: w, height: h, data, mode, source: 'inline',
})

describe('isPixelAllowedByConstraint', () => {
  it('binary mask, inside mode — only "1" pixels allowed', () => {
    // 3x3:
    //  0 0 0
    //  0 1 0
    //  0 0 0
    const data = new Uint8Array([0, 0, 0, 0, 1, 0, 0, 0, 0])
    const c = buildBinaryConstraint(data, 3, 3, 'inside')
    expect(isPixelAllowedByConstraint(c, 4)).toBe(true)
    expect(isPixelAllowedByConstraint(c, 0)).toBe(false)
    expect(isPixelAllowedByConstraint(c, 8)).toBe(false)
  })

  it('binary mask, outside mode — only "0" pixels allowed', () => {
    const data = new Uint8Array([0, 0, 0, 0, 1, 0, 0, 0, 0])
    const c = buildBinaryConstraint(data, 3, 3, 'outside')
    expect(isPixelAllowedByConstraint(c, 0)).toBe(true)
    expect(isPixelAllowedByConstraint(c, 4)).toBe(false)
  })

  it('kind: none allows every pixel', () => {
    const c: ResolvedRasterConstraint = { kind: 'none' }
    expect(isPixelAllowedByConstraint(c, 0)).toBe(true)
    expect(isPixelAllowedByConstraint(c, 99999)).toBe(true)
  })
})

describe('isPointAllowedByConstraint', () => {
  it('floors fractional coordinates and checks the mask', () => {
    const data = new Uint8Array([0, 0, 0, 0, 1, 0, 0, 0, 0])
    const c = buildBinaryConstraint(data, 3, 3, 'inside')
    expect(isPointAllowedByConstraint(c, 1.7, 1.2, 3, 3)).toBe(true)
    expect(isPointAllowedByConstraint(c, 0.9, 0.9, 3, 3)).toBe(false)
  })

  it('out-of-bounds points return false', () => {
    const data = new Uint8Array([1, 1, 1, 1, 1, 1, 1, 1, 1])
    const c = buildBinaryConstraint(data, 3, 3, 'inside')
    expect(isPointAllowedByConstraint(c, -1, 0, 3, 3)).toBe(false)
    expect(isPointAllowedByConstraint(c, 0, 3, 3, 3)).toBe(false)
    expect(isPointAllowedByConstraint(c, Number.NaN, 0, 3, 3)).toBe(false)
  })
})

describe('resolveMaskSourceToBinaryData — alpha source', () => {
  it('threshold 128 with a 3x3 alpha mask', () => {
    // 3x3:
    //   0  64   0
    //  64 200  64
    //   0  64   0
    const alpha = new Uint8Array([0, 64, 0, 64, 200, 64, 0, 64, 0])
    const r = resolveMaskSourceToBinaryData(
      { kind: 'alpha-mask', width: 3, height: 3, alpha, threshold: 128 }, 3, 3,
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(Array.from(r.value)).toEqual([0, 0, 0, 0, 1, 0, 0, 0, 0])
  })

  it('threshold 64 lights up the surrounding ring too', () => {
    const alpha = new Uint8Array([0, 64, 0, 64, 200, 64, 0, 64, 0])
    const r = resolveMaskSourceToBinaryData(
      { kind: 'alpha-mask', width: 3, height: 3, alpha, threshold: 64 }, 3, 3,
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(Array.from(r.value)).toEqual([0, 1, 0, 1, 1, 1, 0, 1, 0])
  })
})

describe('resolveMaskSourceToBinaryData — rgba sources', () => {
  it('alpha channel (default) extracts and thresholds', () => {
    const pixels = new Uint8Array(2 * 2 * 4)
    pixels[3] = 200; pixels[7] = 100
    pixels[11] = 0; pixels[15] = 255
    const r = resolveMaskSourceToBinaryData(
      { kind: 'rgba-mask', width: 2, height: 2, pixels, threshold: 128 }, 2, 2,
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(Array.from(r.value)).toEqual([1, 0, 0, 1])
  })

  it('luminance channel uses Rec. 709 weights', () => {
    // Pure red pixel: lum = round(255*0.2126) ≈ 54
    // Pure green: lum ≈ 182. Pure blue: lum ≈ 18. White: 255.
    const pixels = new Uint8Array([
      255, 0, 0, 255,
      0, 255, 0, 255,
      0, 0, 255, 255,
      255, 255, 255, 255,
    ])
    const r = resolveMaskSourceToBinaryData(
      { kind: 'rgba-mask', width: 2, height: 2, pixels, channel: 'luminance', threshold: 128 }, 2, 2,
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(Array.from(r.value)).toEqual([0, 1, 0, 1])
  })
})

describe('resolveMaskSourceToBinaryData — validation', () => {
  it('rejects mask whose dimensions do not match the document', () => {
    const r = resolveMaskSourceToBinaryData(
      { kind: 'alpha-mask', width: 4, height: 4, alpha: new Uint8Array(16) }, 8, 8,
    )
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('invalid_argument')
  })

  it('rejects mask whose data length is wrong', () => {
    const r = resolveMaskSourceToBinaryData(
      { kind: 'binary-mask', width: 4, height: 4, data: new Uint8Array(10) }, 4, 4,
    )
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('invalid_argument')
  })
})

describe('resolveRasterConstraint — inline & ref', () => {
  it('mask-inline copies the source so later host mutation is invisible', () => {
    const registry = new MaskAssetRegistry()
    const data = new Uint8Array([0, 0, 0, 0, 1, 0, 0, 0, 0])
    const r = resolveRasterConstraint({
      constraint: {
        kind: 'mask-inline',
        source: { kind: 'binary-mask', width: 3, height: 3, data },
      },
      documentWidth: 3, documentHeight: 3,
      targetLayerId: TARGET_LAYER, maskRegistry: registry,
    })
    expect(r.ok).toBe(true)
    if (!r.ok || r.value.kind !== 'mask') throw new Error('expected mask')
    // Mutate the original. Resolved constraint must not change.
    data.fill(1)
    expect(Array.from(r.value.data)).toEqual([0, 0, 0, 0, 1, 0, 0, 0, 0])
  })

  it('mask-ref looks up registered mask and produces a locked copy', () => {
    const registry = new MaskAssetRegistry()
    const reg = registry.register({
      source: {
        kind: 'binary-mask',
        width: 3, height: 3,
        data: new Uint8Array([0, 0, 0, 0, 1, 0, 0, 0, 0]),
      },
    }, 3, 3)
    expect(reg.ok).toBe(true)
    if (!reg.ok) return
    const r = resolveRasterConstraint({
      constraint: { kind: 'mask-ref', maskId: reg.value.id },
      documentWidth: 3, documentHeight: 3,
      targetLayerId: TARGET_LAYER, maskRegistry: registry,
    })
    expect(r.ok).toBe(true)
    if (!r.ok || r.value.kind !== 'mask') throw new Error('expected mask')
    expect(r.value.source).toBe('asset')
    expect(r.value.maskId).toBe(reg.value.id)
    // Releasing the asset post-resolve does not touch the resolved buffer.
    registry.release(reg.value.id)
    expect(Array.from(r.value.data)).toEqual([0, 0, 0, 0, 1, 0, 0, 0, 0])
  })

  it('missing mask-ref returns missing_target', () => {
    const registry = new MaskAssetRegistry()
    const r = resolveRasterConstraint({
      constraint: { kind: 'mask-ref', maskId: 'does-not-exist' },
      documentWidth: 3, documentHeight: 3,
      targetLayerId: TARGET_LAYER, maskRegistry: registry,
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('missing_target')
  })

  it('alpha-lock returns unsupported_feature in v1', () => {
    const registry = new MaskAssetRegistry()
    const r = resolveRasterConstraint({
      constraint: { kind: 'alpha-lock' },
      documentWidth: 3, documentHeight: 3,
      targetLayerId: TARGET_LAYER, maskRegistry: registry,
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('unsupported_feature')
  })

  it('mask-ref against a registered asset of the wrong size errors at resolve time', () => {
    const registry = new MaskAssetRegistry()
    const reg = registry.register({
      source: {
        kind: 'binary-mask', width: 3, height: 3,
        data: new Uint8Array([1, 1, 1, 1, 1, 1, 1, 1, 1]),
      },
    }, 3, 3)
    expect(reg.ok).toBe(true)
    if (!reg.ok) return
    // Resolve against a 4x4 doc — registry returns 3x3; mismatched size.
    const r = resolveRasterConstraint({
      constraint: { kind: 'mask-ref', maskId: reg.value.id },
      documentWidth: 4, documentHeight: 4,
      targetLayerId: TARGET_LAYER, maskRegistry: registry,
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('invalid_argument')
  })
})
