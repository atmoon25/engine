import { describe, it, expect } from 'vitest'
import {
  decodeBrushTextureSource, resolveBrushCoverage,
  sampleAlphaSourceClamped, sampleAlphaSourceWrapped,
  sampleProceduralTextureAlpha, isSupportedTextureMapping,
} from '../../src/engine/operations/brush-coverage-assets.js'
import { AssetRegistry } from '../../src/registry/asset-registry.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import type { BrushTextureSource } from '../../src/types/renderer.js'

const baseBrush: BrushDefinition = {
  id: 'base', name: 'base',
  stamp: { size: 8, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

// Make a 4x4 RGBA8 alpha mask with a checker pattern. Even cells alpha=255,
// odd cells alpha=0. The R/G/B channels are deliberately 255 to verify
// the rasterizer ignores RGB and only samples alpha.
const buildCheckerAlphaSource = (size = 4): BrushTextureSource => {
  const pixels = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      const isEven = (x + y) % 2 === 0
      pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255
      pixels[i + 3] = isEven ? 255 : 0
    }
  }
  return { kind: 'rgba', width: size, height: size, pixels }
}

const buildCenterDot = (size = 8): BrushTextureSource => {
  const pixels = new Uint8Array(size * size * 4)
  const cx = (size - 1) * 0.5
  const cy = (size - 1) * 0.5
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      const dx = x - cx
      const dy = y - cy
      const r = Math.sqrt(dx * dx + dy * dy)
      pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255
      pixels[i + 3] = r < size * 0.4 ? 255 : 0
    }
  }
  return { kind: 'rgba', width: size, height: size, pixels }
}

describe('decodeBrushTextureSource', () => {
  it('accepts an rgba source', () => {
    const r = decodeBrushTextureSource({
      kind: 'rgba', width: 4, height: 4, pixels: new Uint8Array(64),
    })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.width).toBe(4)
      expect(r.value.height).toBe(4)
      expect(r.value.pixels.length).toBe(64)
    }
  })

  it('rejects mismatched buffer length', () => {
    const r = decodeBrushTextureSource({
      kind: 'rgba', width: 4, height: 4, pixels: new Uint8Array(60),
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('rejects image-bitmap as unsupported_feature', () => {
    const r = decodeBrushTextureSource({
      kind: 'image-bitmap', bitmap: {} as unknown as ImageBitmap,
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('unsupported_feature')
  })

  it('rejects image-data as unsupported_feature', () => {
    const r = decodeBrushTextureSource({
      kind: 'image-data', data: {} as unknown as ImageData,
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('unsupported_feature')
  })
})

describe('sampleAlphaSourceClamped / Wrapped', () => {
  it('clamped sampler returns alpha at exact uv', () => {
    const src = decodeBrushTextureSource(buildCheckerAlphaSource(4))
    if (!src.ok) throw new Error('decode')
    // Cell (0,0): even → alpha=255 → 1.0
    expect(sampleAlphaSourceClamped(src.value, 0.1, 0.1)).toBeCloseTo(1, 6)
    // Cell (1,0): odd → alpha=0 → 0
    expect(sampleAlphaSourceClamped(src.value, 0.3, 0.1)).toBe(0)
  })

  it('clamped sampler clamps out-of-range uv to texture edge', () => {
    const src = decodeBrushTextureSource(buildCheckerAlphaSource(4))
    if (!src.ok) throw new Error('decode')
    // u = -0.5 clamps to 0 → cell (0,0)
    expect(sampleAlphaSourceClamped(src.value, -0.5, -0.5)).toBeCloseTo(1, 6)
    // u = 1.5 clamps to last col (3,3) — even → alpha=255
    expect(sampleAlphaSourceClamped(src.value, 1.5, 1.5)).toBeCloseTo(1, 6)
  })

  it('wrapped sampler tiles by fract', () => {
    const src = decodeBrushTextureSource(buildCheckerAlphaSource(4))
    if (!src.ok) throw new Error('decode')
    // u = 1.1 wraps to 0.1 → cell (0,0)
    expect(sampleAlphaSourceWrapped(src.value, 1.1, 0.1)).toBeCloseTo(1, 6)
    // u = -0.9 wraps to 0.1 → cell (0,0)
    expect(sampleAlphaSourceWrapped(src.value, -0.9, 0.1)).toBeCloseTo(1, 6)
  })
})

describe('sampleProceduralTextureAlpha', () => {
  it('grain produces deterministic non-zero alpha bands', () => {
    const a = sampleProceduralTextureAlpha('grain', 0.123, 0.456)
    const b = sampleProceduralTextureAlpha('grain', 0.123, 0.456)
    expect(a).toBe(b)
    expect(a).toBeGreaterThanOrEqual(0)
    expect(a).toBeLessThanOrEqual(1)
  })

  it('grain bytes vary across uv', () => {
    const samples = new Set<number>()
    for (let i = 0; i < 50; i++) samples.add(sampleProceduralTextureAlpha('grain', i / 50, 0.5))
    // At least a handful of distinct alpha values across the slice.
    expect(samples.size).toBeGreaterThan(5)
  })

  it('weave covers full unit range', () => {
    let lo = 1, hi = 0
    for (let i = 0; i < 32; i++) {
      const v = sampleProceduralTextureAlpha('weave', i / 32, i / 32)
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
    expect(lo).toBeLessThan(0.5)
    expect(hi).toBeGreaterThan(0.5)
  })

  it('dots produces holes between disks', () => {
    // Center of cell — full alpha; far corner — zero.
    expect(sampleProceduralTextureAlpha('dots', 0.5, 0.5)).toBeCloseTo(1, 6)
    expect(sampleProceduralTextureAlpha('dots', 0.0, 0.0)).toBe(0)
  })

  it('unknown kind passes through (defensive identity)', () => {
    // Validation rejects unknown kinds upstream; sampler returns 1.
    const v = sampleProceduralTextureAlpha(
      'mystery' as never, 0.3, 0.3,
    )
    expect(v).toBe(1)
  })
})

describe('isSupportedTextureMapping', () => {
  it('document, per-stamp, per-stroke supported; rolling not', () => {
    expect(isSupportedTextureMapping('document')).toBe(true)
    expect(isSupportedTextureMapping('per-stamp')).toBe(true)
    expect(isSupportedTextureMapping('per-stroke')).toBe(true)
    expect(isSupportedTextureMapping('rolling')).toBe(false)
  })
})

describe('resolveBrushCoverage', () => {
  it('plain analytic brush resolves to no-op coverage', () => {
    const r = resolveBrushCoverage(baseBrush, undefined)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.shapeAlpha).toBeNull()
      expect(r.value.texture).toBeNull()
    }
  })

  it('custom shape without assetRef -> invalid_argument', () => {
    const brush: BrushDefinition = {
      ...baseBrush,
      shape: { kind: 'custom' },
    }
    const r = resolveBrushCoverage(brush, undefined)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('custom shape with assetRef but no registry -> missing_target', () => {
    const brush: BrushDefinition = {
      ...baseBrush,
      shape: { kind: 'custom', assetRef: 'tip-1' },
    }
    const r = resolveBrushCoverage(brush, undefined)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('missing_target')
  })

  it('custom shape with assetRef missing from registry -> missing_target', () => {
    const brush: BrushDefinition = {
      ...baseBrush,
      shape: { kind: 'custom', assetRef: 'absent' },
    }
    const registry = new AssetRegistry()
    const r = resolveBrushCoverage(brush, registry)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('missing_target')
  })

  it('custom shape with image-bitmap asset -> unsupported_feature', () => {
    const registry = new AssetRegistry()
    registry.register({
      id: 'tip-1', kind: 'shape', source: 'embedded',
      data: { kind: 'image-bitmap', bitmap: {} as unknown as ImageBitmap },
    })
    const brush: BrushDefinition = {
      ...baseBrush,
      shape: { kind: 'custom', assetRef: 'tip-1' },
    }
    const r = resolveBrushCoverage(brush, registry)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('unsupported_feature')
  })

  it('custom shape with rgba asset -> shapeAlpha bound', () => {
    const registry = new AssetRegistry()
    registry.register({
      id: 'tip-1', kind: 'shape', source: 'embedded',
      data: buildCenterDot(8),
    })
    const brush: BrushDefinition = {
      ...baseBrush,
      shape: { kind: 'custom', assetRef: 'tip-1' },
    }
    const r = resolveBrushCoverage(brush, registry)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.shapeAlpha).not.toBeNull()
      expect(r.value.shapeAlpha?.width).toBe(8)
    }
  })

  it('procedural grain is supported without an asset', () => {
    const brush: BrushDefinition = {
      ...baseBrush,
      texture: { kind: 'grain', mapping: 'per-stamp' },
    }
    const r = resolveBrushCoverage(brush, undefined)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.texture?.kind).toBe('grain')
      expect(r.value.texture?.alpha).toBeNull()
    }
  })

  it('custom texture with rgba asset -> texture.alpha bound', () => {
    const registry = new AssetRegistry()
    registry.register({
      id: 'grain-1', kind: 'texture', source: 'embedded',
      data: buildCheckerAlphaSource(4),
    })
    const brush: BrushDefinition = {
      ...baseBrush,
      texture: { kind: 'custom', mapping: 'per-stroke', assetRef: 'grain-1' },
    }
    const r = resolveBrushCoverage(brush, registry)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.texture?.alpha).not.toBeNull()
      expect(r.value.texture?.alpha?.width).toBe(4)
    }
  })

  it('custom texture without assetRef -> invalid_argument', () => {
    const brush: BrushDefinition = {
      ...baseBrush,
      texture: { kind: 'custom', mapping: 'per-stroke' },
    }
    const r = resolveBrushCoverage(brush, undefined)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('rolling mapping -> unsupported_feature with helpful message', () => {
    const brush: BrushDefinition = {
      ...baseBrush,
      texture: { kind: 'grain', mapping: 'rolling' },
    }
    const r = resolveBrushCoverage(brush, undefined)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error.code).toBe('unsupported_feature')
      // Error message must list the supported alternatives so callers
      // can switch without consulting the docs.
      expect(r.error.message).toMatch(/document/)
      expect(r.error.message).toMatch(/per-stroke/)
      expect(r.error.message).toMatch(/per-stamp/)
    }
  })

  it('document mapping is supported', () => {
    const brush: BrushDefinition = {
      ...baseBrush,
      texture: { kind: 'grain', mapping: 'document' },
    }
    const r = resolveBrushCoverage(brush, undefined)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.texture?.mapping).toBe('document')
    }
  })
})
