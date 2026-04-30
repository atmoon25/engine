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
  // Procedural texture library. The contract every built-in kind
  // shares — alpha bounds, determinism, non-flatness, and frequency
  // response to scale — is exercised here by parameterized tests so
  // adding a new kind only needs one new entry.
  const PROCEDURAL_KINDS = [
    'grain', 'paper-grain', 'chalk', 'crayon', 'weave', 'canvas',
    'dots', 'speckle', 'sponge', 'hatch', 'crosshatch',
  ] as const

  // Samples a representative grid for non-flatness / determinism checks.
  const sampleGrid = (
    kind: typeof PROCEDURAL_KINDS[number], scale = 1, n = 16,
  ): number[] => {
    const out: number[] = []
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const u = (i / n) * scale
        const v = (j / n) * scale
        out.push(sampleProceduralTextureAlpha(kind, u, v))
      }
    }
    return out
  }

  for (const kind of PROCEDURAL_KINDS) {
    it(`${kind}: alpha is always in [0,1]`, () => {
      for (const a of sampleGrid(kind, 3)) {
        expect(a).toBeGreaterThanOrEqual(0)
        expect(a).toBeLessThanOrEqual(1)
      }
    })

    it(`${kind}: deterministic for the same coordinate`, () => {
      const u = 0.314, v = 0.271
      const a = sampleProceduralTextureAlpha(kind, u, v)
      const b = sampleProceduralTextureAlpha(kind, u, v)
      expect(a).toBe(b)
    })

    it(`${kind}: not flat across a representative grid`, () => {
      const samples = sampleGrid(kind, 4, 24)
      const lo = Math.min(...samples)
      const hi = Math.max(...samples)
      // A flat texture is useless — every kind must show measurable
      // alpha variation across a 24×24 grid.
      expect(hi - lo).toBeGreaterThan(0.05)
    })
  }

  it('grain bytes vary across uv', () => {
    const samples = new Set<number>()
    for (let i = 0; i < 50; i++) samples.add(sampleProceduralTextureAlpha('grain', i / 50, 0.5))
    expect(samples.size).toBeGreaterThan(5)
  })

  it('grain has real low-alpha tooth so document mapping survives stamp overlap', () => {
    const samples = sampleGrid('grain', 6, 40)
    const low = samples.filter(a => a < 0.12).length
    const high = samples.filter(a => a > 0.45).length
    expect(low).toBeGreaterThan(samples.length * 0.03)
    expect(high).toBeGreaterThan(samples.length * 0.03)
  })

  it('paper-grain is denser/finer than grain at the same UV span', () => {
    // Count distinct sample values across a 1×1 UV span; finer texture
    // → more independent values per span.
    const grainValues = new Set<number>()
    const paperValues = new Set<number>()
    for (let i = 0; i < 64; i++) {
      grainValues.add(Math.round(sampleProceduralTextureAlpha('grain', i / 64, 0.3) * 100))
      paperValues.add(Math.round(sampleProceduralTextureAlpha('paper-grain', i / 64, 0.3) * 100))
    }
    // Paper grain has higher base frequency and a smaller dynamic range,
    // so its slice should produce at least as many distinct buckets as
    // grain — and typically more.
    expect(paperValues.size).toBeGreaterThanOrEqual(grainValues.size)
  })

  it('weave: alpha varies along x and along y (band structure)', () => {
    // Hold v fixed, vary u → should see alpha swing.
    let xLo = 1, xHi = 0
    for (let i = 0; i < 64; i++) {
      const a = sampleProceduralTextureAlpha('weave', i / 64, 0.25)
      if (a < xLo) xLo = a
      if (a > xHi) xHi = a
    }
    expect(xHi - xLo).toBeGreaterThan(0.2)

    // Hold u fixed, vary v → should also see alpha swing.
    let yLo = 1, yHi = 0
    for (let i = 0; i < 64; i++) {
      const a = sampleProceduralTextureAlpha('weave', 0.25, i / 64)
      if (a < yLo) yLo = a
      if (a > yHi) yHi = a
    }
    expect(yHi - yLo).toBeGreaterThan(0.2)
  })

  it('weave: cell parity flips over/under (two adjacent cells differ)', () => {
    // Pick a point where one thread is bright and the other is mid-
    // strength. In an even-parity cell the bright thread sits "on
    // top" (×0.95 weight); in an odd-parity cell the same bright
    // thread sits "under" (×0.55 weight, further attenuated). So the
    // same local (u%1, v%1) reads different coverage depending on
    // which cell parity it lands in — proves the parity term is wired.
    const a = sampleProceduralTextureAlpha('weave', 0.0, 0.2) // even cell
    const b = sampleProceduralTextureAlpha('weave', 1.0, 0.2) // odd cell, same local UV
    expect(Math.abs(a - b)).toBeGreaterThan(0.01)
  })

  it('weave: scale changes thread spacing', () => {
    // Higher UV span over the same scan length packs more dark/light
    // alternations. Use a low-alpha-run counter: the smoothstep gives
    // a plateau at line minima, so plain "local minimum" counting
    // misses some crossings. Run-counting detects exactly one event
    // per period, which is what scale frequency tests want to see.
    const lowRuns = countLowRuns((u) => sampleProceduralTextureAlpha('weave', u, 0.1), 0, 1, 96, 0.55)
    const highRuns = countLowRuns((u) => sampleProceduralTextureAlpha('weave', u * 4, 0.1), 0, 1, 96, 0.55)
    expect(highRuns).toBeGreaterThan(lowRuns)
  })

  it('dots: cell center is full alpha; cell corner is zero', () => {
    expect(sampleProceduralTextureAlpha('dots', 0.5, 0.5)).toBeCloseTo(1, 6)
    expect(sampleProceduralTextureAlpha('dots', 0.0, 0.0)).toBe(0)
  })

  it('dots / speckle: sample distribution has both low and high alphas', () => {
    for (const kind of ['dots', 'speckle'] as const) {
      const samples = sampleGrid(kind, 4, 32)
      const low = samples.filter(a => a < 0.3).length
      const high = samples.filter(a => a > 0.7).length
      expect(low).toBeGreaterThan(0)
      expect(high).toBeGreaterThan(0)
    }
  })

  it('hatch: directional structure differs from crosshatch', () => {
    // Compare the per-row variance of hatch and crosshatch on the same
    // grid. Crosshatch's two-line product produces a pattern with a
    // different global histogram than hatch's single-direction stripes,
    // so even a coarse "are these the same set of bytes?" check
    // separates them.
    let same = 0
    let diff = 0
    for (let j = 0; j < 16; j++) {
      for (let i = 0; i < 16; i++) {
        const u = (i / 16) * 4
        const v = (j / 16) * 4
        const h = sampleProceduralTextureAlpha('hatch', u, v)
        const c = sampleProceduralTextureAlpha('crosshatch', u, v)
        if (Math.abs(h - c) < 1e-3) same++
        else diff++
      }
    }
    expect(diff).toBeGreaterThan(same)
  })

  it('hatch: scale changes line spacing', () => {
    const lowRuns = countLowRuns((u) => sampleProceduralTextureAlpha('hatch', u, 0.1), 0, 1, 96, 0.6)
    const highRuns = countLowRuns((u) => sampleProceduralTextureAlpha('hatch', u * 5, 0.1), 0, 1, 96, 0.6)
    expect(highRuns).toBeGreaterThan(lowRuns)
  })

  it('canvas: scale changes tooth period', () => {
    // Canvas now uses crossed groove bands with a broader low/mid range
    // so it remains visible after stamp overlap; sample the midline
    // threshold to pick up the repeated troughs.
    const lowRuns = countLowRuns((u) => sampleProceduralTextureAlpha('canvas', u, 0.1), 0, 1, 96, 0.55)
    const highRuns = countLowRuns((u) => sampleProceduralTextureAlpha('canvas', u * 4, 0.1), 0, 1, 96, 0.55)
    expect(highRuns).toBeGreaterThan(lowRuns)
  })

  it('crayon: dominant variation is along U (streak axis)', () => {
    // Variance along U at fixed V should exceed variance along V at
    // fixed U — that's what makes the texture read as streaks.
    const uSlice: number[] = []
    const vSlice: number[] = []
    for (let i = 0; i < 64; i++) {
      uSlice.push(sampleProceduralTextureAlpha('crayon', i / 64, 0.3))
      vSlice.push(sampleProceduralTextureAlpha('crayon', 0.3, i / 64))
    }
    expect(variance(uSlice)).toBeGreaterThan(variance(vSlice))
  })

  it('chalk: produces a mix of full-alpha and dropout cells', () => {
    const samples = sampleGrid('chalk', 5, 32)
    const high = samples.filter(a => a > 0.7).length
    const low = samples.filter(a => a < 0.2).length
    expect(high).toBeGreaterThan(samples.length * 0.1)
    expect(low).toBeGreaterThan(samples.length * 0.05)
  })

  it('sponge: produces visible holes (some samples below 0.1)', () => {
    const samples = sampleGrid('sponge', 4, 32)
    const holes = samples.filter(a => a < 0.1).length
    expect(holes).toBeGreaterThan(samples.length * 0.05)
  })

  it('unknown kind passes through (defensive identity)', () => {
    const v = sampleProceduralTextureAlpha('mystery' as never, 0.3, 0.3)
    expect(v).toBe(1)
  })
})

/**
 * Counts contiguous "runs" of samples below `threshold` along a 1-D
 * scan. Each run = one period of pattern feature spacing. Robust to
 * smoothstep plateaus at the minimum (where strict local-min counting
 * misses the floor).
 */
const countLowRuns = (
  sampler: (u: number) => number, u0: number, u1: number, n: number,
  threshold: number,
): number => {
  let count = 0
  let inRun = false
  for (let i = 0; i < n; i++) {
    const u = u0 + (u1 - u0) * (i / (n - 1))
    const a = sampler(u)
    if (a < threshold) {
      if (!inRun) { count++; inRun = true }
    } else {
      inRun = false
    }
  }
  return count
}

const variance = (xs: readonly number[]): number => {
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length
  let v = 0
  for (const x of xs) v += (x - mean) * (x - mean)
  return v / xs.length
}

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
