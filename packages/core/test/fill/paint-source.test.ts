import { describe, it, expect } from 'vitest'
import {
  resolvePaintSource, samplePaintSourceAtPoint,
  sampleResolvedPaintSourceAtPoint, sampleGradientStops,
  normalizeGradientStops,
} from '../../src/engine/operations/paint-source.js'
import { PaintImageRegistry } from '../../src/paint/paint-image-registry.js'
import type {
  PaintSource, GradientStop,
} from '../../src/types/fill.js'

const RED = { r: 1, g: 0, b: 0, a: 1 }
const BLUE = { r: 0, g: 0, b: 1, a: 1 }
const GREEN = { r: 0, g: 1, b: 0, a: 1 }

const sample = (paint: PaintSource, x: number, y: number) => {
  const r = samplePaintSourceAtPoint({ paint, point: { x, y } })
  if (!r.ok) throw new Error(`sample failed: ${r.error.code} — ${r.error.message}`)
  return r.value
}

describe('paint-source: solid', () => {
  it('returns the same color at any point', () => {
    const paint: PaintSource = { kind: 'solid', color: RED }
    expect(sample(paint, 0, 0)).toEqual(RED)
    expect(sample(paint, 100, 200)).toEqual(RED)
    expect(sample(paint, -50, 50)).toEqual(RED)
  })

  it('clamps out-of-range channels to [0, 1]', () => {
    const paint: PaintSource = {
      kind: 'solid',
      color: { r: 2, g: -1, b: 0.5, a: 1.5 },
    }
    const c = sample(paint, 0, 0)
    expect(c.r).toBe(1)
    expect(c.g).toBe(0)
    expect(c.b).toBe(0.5)
    expect(c.a).toBe(1)
  })

  it('rejects non-finite channels', () => {
    const paint: PaintSource = {
      kind: 'solid',
      color: { r: NaN, g: 0, b: 0, a: 1 },
    }
    const r = samplePaintSourceAtPoint({ paint, point: { x: 0, y: 0 } })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })
})

describe('paint-source: linear gradient', () => {
  const linear = (extra: Partial<{ stops: readonly GradientStop[] }> = {}): PaintSource => ({
    kind: 'linear-gradient',
    from: { x: 0, y: 0 },
    to: { x: 10, y: 0 },
    stops: extra.stops ?? [
      { offset: 0, color: RED },
      { offset: 1, color: BLUE },
    ],
  })

  it('returns first stop at the from point', () => {
    expect(sample(linear(), 0, 0)).toEqual(RED)
  })

  it('returns last stop at the to point', () => {
    expect(sample(linear(), 10, 0)).toEqual(BLUE)
  })

  it('interpolates the midpoint', () => {
    const c = sample(linear(), 5, 0)
    expect(c.r).toBeCloseTo(0.5, 4)
    expect(c.g).toBeCloseTo(0, 4)
    expect(c.b).toBeCloseTo(0.5, 4)
    expect(c.a).toBeCloseTo(1, 4)
  })

  it('clamps by default outside the range', () => {
    expect(sample(linear(), -5, 0)).toEqual(RED)
    expect(sample(linear(), 50, 0)).toEqual(BLUE)
  })

  it('repeat mode wraps t into [0, 1)', () => {
    const paint: PaintSource = {
      kind: 'linear-gradient',
      from: { x: 0, y: 0 },
      to: { x: 10, y: 0 },
      stops: [{ offset: 0, color: RED }, { offset: 1, color: BLUE }],
      repeat: 'repeat',
    }
    // x=15 → t=1.5 → wrap to 0.5 → midpoint
    const c = sample(paint, 15, 0)
    expect(c.r).toBeCloseTo(0.5, 4)
    expect(c.b).toBeCloseTo(0.5, 4)
  })

  it('mirror mode ping-pongs', () => {
    const paint: PaintSource = {
      kind: 'linear-gradient',
      from: { x: 0, y: 0 },
      to: { x: 10, y: 0 },
      stops: [{ offset: 0, color: RED }, { offset: 1, color: BLUE }],
      repeat: 'mirror',
    }
    // x=15 → t=1.5 → mirror folds to 0.5 (descending half) → midpoint
    expect(sample(paint, 15, 0).r).toBeCloseTo(0.5, 4)
    // x=20 → t=2 → wraps back to 0 → first stop
    expect(sample(paint, 20, 0)).toEqual(RED)
  })

  it('rejects zero-length gradient', () => {
    const paint: PaintSource = {
      kind: 'linear-gradient',
      from: { x: 5, y: 5 },
      to: { x: 5, y: 5 },
      stops: [{ offset: 0, color: RED }, { offset: 1, color: BLUE }],
    }
    const r = samplePaintSourceAtPoint({ paint, point: { x: 0, y: 0 } })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('rejects non-finite endpoints', () => {
    const paint: PaintSource = {
      kind: 'linear-gradient',
      from: { x: NaN, y: 0 },
      to: { x: 10, y: 0 },
      stops: [{ offset: 0, color: RED }, { offset: 1, color: BLUE }],
    }
    const r = samplePaintSourceAtPoint({ paint, point: { x: 0, y: 0 } })
    expect(r.ok).toBe(false)
  })

  it('linear-rgb color space produces finite, clamped colors', () => {
    const paint: PaintSource = {
      kind: 'linear-gradient',
      from: { x: 0, y: 0 },
      to: { x: 10, y: 0 },
      stops: [{ offset: 0, color: RED }, { offset: 1, color: BLUE }],
      colorSpace: 'linear-rgb',
    }
    const c = sample(paint, 5, 0)
    expect(Number.isFinite(c.r)).toBe(true)
    expect(c.r).toBeGreaterThanOrEqual(0)
    expect(c.r).toBeLessThanOrEqual(1)
    expect(c.b).toBeGreaterThanOrEqual(0)
    expect(c.b).toBeLessThanOrEqual(1)
  })
})

describe('paint-source: radial gradient', () => {
  const radial = (): PaintSource => ({
    kind: 'radial-gradient',
    center: { x: 50, y: 50 },
    radius: 50,
    stops: [{ offset: 0, color: RED }, { offset: 1, color: BLUE }],
  })

  it('center returns first stop', () => {
    expect(sample(radial(), 50, 50)).toEqual(RED)
  })

  it('point at radius distance returns last stop', () => {
    expect(sample(radial(), 100, 50)).toEqual(BLUE)
  })

  it('half-radius interpolates', () => {
    const c = sample(radial(), 75, 50)
    expect(c.r).toBeCloseTo(0.5, 4)
    expect(c.b).toBeCloseTo(0.5, 4)
  })

  it('outside radius clamps', () => {
    expect(sample(radial(), 200, 50)).toEqual(BLUE)
  })

  it('rejects non-positive radius', () => {
    const paint: PaintSource = {
      kind: 'radial-gradient',
      center: { x: 0, y: 0 },
      radius: 0,
      stops: [{ offset: 0, color: RED }, { offset: 1, color: BLUE }],
    }
    const r = samplePaintSourceAtPoint({ paint, point: { x: 5, y: 5 } })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })
})

describe('paint-source: gradient stops normalization', () => {
  it('rejects fewer than 2 stops', () => {
    const r = normalizeGradientStops([{ offset: 0.5, color: RED }])
    expect(r.ok).toBe(false)
  })

  it('clamps offsets to [0, 1]', () => {
    const r = normalizeGradientStops([
      { offset: -1, color: RED },
      { offset: 2, color: BLUE },
    ])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value[0]!.offset).toBe(0)
    expect(r.value[1]!.offset).toBe(1)
  })

  it('sorts stops by offset', () => {
    const r = normalizeGradientStops([
      { offset: 1, color: BLUE },
      { offset: 0, color: RED },
      { offset: 0.5, color: GREEN },
    ])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.map(s => s.offset)).toEqual([0, 0.5, 1])
    expect(r.value[0]!.color).toEqual(RED)
    expect(r.value[1]!.color).toEqual(GREEN)
    expect(r.value[2]!.color).toEqual(BLUE)
  })

  it('duplicate offsets preserve insertion order — last wins on exact match', () => {
    const r = normalizeGradientStops([
      { offset: 0, color: RED },
      { offset: 0.5, color: RED },
      { offset: 0.5, color: BLUE },
      { offset: 1, color: GREEN },
    ])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    // Both 0.5 stops kept, in input order. Sampling at exact 0.5
    // returns the right-hand (last) one.
    expect(r.value[1]!.color).toEqual(RED)
    expect(r.value[2]!.color).toEqual(BLUE)
    const c = sampleGradientStops(r.value, 0.5, 'srgb')
    expect(c).toEqual(BLUE)
  })

  it('rejects non-finite offset', () => {
    const r = normalizeGradientStops([
      { offset: NaN, color: RED },
      { offset: 1, color: BLUE },
    ])
    expect(r.ok).toBe(false)
  })

  it('rejects non-finite color channel', () => {
    const r = normalizeGradientStops([
      { offset: 0, color: { r: Infinity, g: 0, b: 0, a: 1 } },
      { offset: 1, color: BLUE },
    ])
    expect(r.ok).toBe(false)
  })
})

describe('paint-source: rainbow gradient', () => {
  const rainbow = (): PaintSource => ({
    kind: 'rainbow-gradient',
    from: { x: 0, y: 0 },
    to: { x: 360, y: 0 },
  })

  it('produces finite colors at multiple offsets', () => {
    const points = [0, 90, 180, 270, 360]
    for (const x of points) {
      const c = sample(rainbow(), x, 0)
      expect(Number.isFinite(c.r)).toBe(true)
      expect(Number.isFinite(c.g)).toBe(true)
      expect(Number.isFinite(c.b)).toBe(true)
      expect(c.r).toBeGreaterThanOrEqual(0)
      expect(c.r).toBeLessThanOrEqual(1)
      expect(c.g).toBeGreaterThanOrEqual(0)
      expect(c.g).toBeLessThanOrEqual(1)
      expect(c.b).toBeGreaterThanOrEqual(0)
      expect(c.b).toBeLessThanOrEqual(1)
    }
  })

  it('alpha defaults to 1', () => {
    expect(sample(rainbow(), 100, 0).a).toBe(1)
  })

  it('alpha override is respected', () => {
    const paint: PaintSource = {
      kind: 'rainbow-gradient',
      from: { x: 0, y: 0 },
      to: { x: 360, y: 0 },
      alpha: 0.4,
    }
    expect(sample(paint, 100, 0).a).toBeCloseTo(0.4, 5)
  })

  it('rejects zero-length endpoints', () => {
    const paint: PaintSource = {
      kind: 'rainbow-gradient',
      from: { x: 5, y: 5 },
      to: { x: 5, y: 5 },
    }
    const r = samplePaintSourceAtPoint({ paint, point: { x: 0, y: 0 } })
    expect(r.ok).toBe(false)
  })

  it('repeat mode produces different hues at t and t+1', () => {
    const paint: PaintSource = {
      kind: 'rainbow-gradient',
      from: { x: 0, y: 0 },
      to: { x: 100, y: 0 },
      repeat: 'repeat',
    }
    // wrapped t at x=50 (=0.5) and x=150 (=1.5 → 0.5) should match.
    const a = sample(paint, 50, 0)
    const b = sample(paint, 150, 0)
    expect(a.r).toBeCloseTo(b.r, 4)
    expect(a.g).toBeCloseTo(b.g, 4)
    expect(a.b).toBeCloseTo(b.b, 4)
  })
})

describe('paint-source: resolvePaintSource', () => {
  it('rejects unknown kind', () => {
    const r = resolvePaintSource({ kind: 'pattern' } as unknown as PaintSource)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('caches lenSq for linear gradient', () => {
    const r = resolvePaintSource({
      kind: 'linear-gradient',
      from: { x: 0, y: 0 },
      to: { x: 3, y: 4 },
      stops: [{ offset: 0, color: RED }, { offset: 1, color: BLUE }],
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    if (r.value.kind !== 'linear-gradient') throw new Error('wrong kind')
    expect(r.value.lenSq).toBeCloseTo(25, 5)
  })

  it('applies default colorSpace and repeat', () => {
    const r = resolvePaintSource({
      kind: 'linear-gradient',
      from: { x: 0, y: 0 },
      to: { x: 1, y: 0 },
      stops: [{ offset: 0, color: RED }, { offset: 1, color: BLUE }],
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    if (r.value.kind !== 'linear-gradient') throw new Error('wrong kind')
    expect(r.value.colorSpace).toBe('srgb')
    expect(r.value.repeat).toBe('clamp')
  })

  it('sampling resolved + raw paths agree', () => {
    const paint: PaintSource = {
      kind: 'linear-gradient',
      from: { x: 0, y: 0 },
      to: { x: 10, y: 0 },
      stops: [{ offset: 0, color: RED }, { offset: 1, color: BLUE }],
    }
    const resolved = resolvePaintSource(paint)
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    const direct = sample(paint, 5, 0)
    const fromResolved = sampleResolvedPaintSourceAtPoint(resolved.value, { x: 5, y: 0 })
    expect(direct).toEqual(fromResolved)
  })

  it('rejects invalid linear repeat mode at runtime', () => {
    const r = resolvePaintSource({
      kind: 'linear-gradient',
      from: { x: 0, y: 0 },
      to: { x: 10, y: 0 },
      stops: [{ offset: 0, color: RED }, { offset: 1, color: BLUE }],
      repeat: 'tile' as never,
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('rejects invalid linear colorSpace at runtime', () => {
    const r = resolvePaintSource({
      kind: 'linear-gradient',
      from: { x: 0, y: 0 },
      to: { x: 10, y: 0 },
      stops: [{ offset: 0, color: RED }, { offset: 1, color: BLUE }],
      colorSpace: 'oklab' as never,
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('rejects invalid radial repeat mode at runtime', () => {
    const r = resolvePaintSource({
      kind: 'radial-gradient',
      center: { x: 0, y: 0 }, radius: 4,
      stops: [{ offset: 0, color: RED }, { offset: 1, color: BLUE }],
      repeat: 'wrap' as never,
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('rejects invalid radial colorSpace at runtime', () => {
    const r = resolvePaintSource({
      kind: 'radial-gradient',
      center: { x: 0, y: 0 }, radius: 4,
      stops: [{ offset: 0, color: RED }, { offset: 1, color: BLUE }],
      colorSpace: 'lab' as never,
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('rejects invalid rainbow repeat mode at runtime', () => {
    const r = resolvePaintSource({
      kind: 'rainbow-gradient',
      from: { x: 0, y: 0 }, to: { x: 10, y: 0 },
      repeat: 'cycle' as never,
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })
})

// ===========================================================================
// Procedural patterns
// ===========================================================================

describe('paint-source: procedural-pattern dots', () => {
  const dots: PaintSource = {
    kind: 'procedural-pattern',
    pattern: 'dots',
    foreground: RED,
    background: BLUE,
    size: 4,
    spacing: 16,
  }

  it('returns foreground at the dot center', () => {
    // First tile center is (8, 8) in pattern-local space.
    expect(sample(dots, 8, 8)).toEqual(RED)
  })

  it('returns background outside the dot radius', () => {
    // Tile corner — far from the center.
    expect(sample(dots, 0.5, 0.5)).toEqual(BLUE)
    expect(sample(dots, 15.5, 15.5)).toEqual(BLUE)
  })

  it('uses transparent background by default', () => {
    const noBg: PaintSource = {
      kind: 'procedural-pattern',
      pattern: 'dots',
      foreground: RED,
      size: 4,
      spacing: 16,
    }
    expect(sample(noBg, 0.5, 0.5)).toEqual({ r: 0, g: 0, b: 0, a: 0 })
  })

  it('reapplies opacity to the foreground alpha', () => {
    const dim: PaintSource = {
      kind: 'procedural-pattern',
      pattern: 'dots',
      foreground: RED,
      background: BLUE,
      size: 4, spacing: 16, opacity: 0.5,
    }
    const c = sample(dim, 8, 8)
    expect(c.r).toBeCloseTo(1, 5)
    expect(c.a).toBeCloseTo(0.5, 5)
  })
})

describe('paint-source: procedural-pattern stripes', () => {
  const stripes: PaintSource = {
    kind: 'procedural-pattern',
    pattern: 'stripes',
    foreground: RED,
    background: BLUE,
    size: 4,
    spacing: 8,
  }

  it('alternates foreground / background along the local x axis', () => {
    expect(sample(stripes, 0, 0)).toEqual(RED)   // 0 < 4 → fg
    expect(sample(stripes, 3.9, 0)).toEqual(RED) // still in stripe
    expect(sample(stripes, 4.1, 0)).toEqual(BLUE) // gap
    expect(sample(stripes, 7.9, 0)).toEqual(BLUE)
    expect(sample(stripes, 8, 0)).toEqual(RED)   // next stripe starts
  })
})

describe('paint-source: procedural-pattern checker', () => {
  const checker: PaintSource = {
    kind: 'procedural-pattern',
    pattern: 'checker',
    foreground: RED,
    background: BLUE,
    size: 8,
  }

  it('alternates cells in a (ix + iy) parity', () => {
    expect(sample(checker, 0, 0)).toEqual(RED)
    expect(sample(checker, 8, 0)).toEqual(BLUE)
    expect(sample(checker, 0, 8)).toEqual(BLUE)
    expect(sample(checker, 8, 8)).toEqual(RED)
  })
})

describe('paint-source: procedural-pattern paper-grain', () => {
  const grain: PaintSource = {
    kind: 'procedural-pattern',
    pattern: 'paper-grain',
    foreground: { r: 1, g: 1, b: 1, a: 1 },
    background: { r: 0, g: 0, b: 0, a: 1 },
  }

  it('is deterministic — same point yields same color', () => {
    const a = sample(grain, 12, 5)
    const b = sample(grain, 12, 5)
    expect(a).toEqual(b)
  })

  it('produces different colors at different points (most of the time)', () => {
    // Hash isn't perfect, but across 8 distinct points there must be
    // at least 2 distinct outputs — assert that without prescribing
    // exact bytes.
    const seen = new Set<string>()
    for (let i = 0; i < 8; i++) {
      const c = sample(grain, i, i * 3)
      seen.add(`${c.r.toFixed(3)}-${c.g.toFixed(3)}-${c.b.toFixed(3)}`)
    }
    expect(seen.size).toBeGreaterThan(1)
  })
})

describe('paint-source: procedural-pattern validation', () => {
  it('rejects unknown pattern kind', () => {
    const r = resolvePaintSource({
      kind: 'procedural-pattern',
      pattern: 'spiral' as never,
      foreground: RED,
    } as PaintSource)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('rejects non-positive size', () => {
    const r = resolvePaintSource({
      kind: 'procedural-pattern',
      pattern: 'dots',
      foreground: RED,
      size: 0,
    })
    expect(r.ok).toBe(false)
  })

  it('rejects non-positive spacing', () => {
    const r = resolvePaintSource({
      kind: 'procedural-pattern',
      pattern: 'dots',
      foreground: RED,
      spacing: -2,
    })
    expect(r.ok).toBe(false)
  })

  it('rejects zero scale in transform', () => {
    const r = resolvePaintSource({
      kind: 'procedural-pattern',
      pattern: 'dots',
      foreground: RED,
      transform: { scaleX: 0 },
    })
    expect(r.ok).toBe(false)
  })

  it('rejects non-finite rotation', () => {
    const r = resolvePaintSource({
      kind: 'procedural-pattern',
      pattern: 'dots',
      foreground: RED,
      transform: { rotation: Number.NaN },
    })
    expect(r.ok).toBe(false)
  })

  it('rejects non-finite opacity', () => {
    const r = resolvePaintSource({
      kind: 'procedural-pattern',
      pattern: 'dots',
      foreground: RED,
      opacity: Number.NaN,
    })
    expect(r.ok).toBe(false)
  })

  it('rejects unknown repeat mode', () => {
    const r = resolvePaintSource({
      kind: 'procedural-pattern',
      pattern: 'dots',
      foreground: RED,
      repeat: 'tile' as never,
    })
    expect(r.ok).toBe(false)
  })
})

// ===========================================================================
// Image patterns
// ===========================================================================

const buildRegistry = () => {
  const reg = new PaintImageRegistry()
  // 2x2 image:  red blue
  //             green white
  const data = new Uint8Array([
    255, 0, 0, 255,    0, 0, 255, 255,
    0, 255, 0, 255,    255, 255, 255, 255,
  ])
  const r = reg.register({
    id: 'img-2x2',
    source: { kind: 'rgba8', width: 2, height: 2, data },
  })
  if (!r.ok) throw new Error('fixture register failed')
  return reg
}

describe('paint-source: image-pattern resolution', () => {
  it('rejects when no registry is provided', () => {
    const r = resolvePaintSource({
      kind: 'image-pattern',
      imageId: 'img-2x2',
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('returns missing_target when imageId is empty', () => {
    const r = resolvePaintSource(
      { kind: 'image-pattern', imageId: '' as never },
      { paintImages: buildRegistry() },
    )
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('missing_target')
  })

  it('returns missing_target when the asset is not registered', () => {
    const r = resolvePaintSource(
      { kind: 'image-pattern', imageId: 'nope' },
      { paintImages: buildRegistry() },
    )
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('missing_target')
  })

  it('rejects unknown colorMode', () => {
    const r = resolvePaintSource(
      {
        kind: 'image-pattern',
        imageId: 'img-2x2',
        colorMode: 'invert' as never,
      },
      { paintImages: buildRegistry() },
    )
    expect(r.ok).toBe(false)
  })

  it('rejects v1-reserved colorMode "tint"', () => {
    const r = resolvePaintSource(
      { kind: 'image-pattern', imageId: 'img-2x2', colorMode: 'tint' },
      { paintImages: buildRegistry() },
    )
    expect(r.ok).toBe(false)
  })

  it('rejects unknown repeat mode', () => {
    const r = resolvePaintSource(
      {
        kind: 'image-pattern',
        imageId: 'img-2x2',
        repeat: 'tile' as never,
      },
      { paintImages: buildRegistry() },
    )
    expect(r.ok).toBe(false)
  })
})

describe('paint-source: image-pattern sampling', () => {
  const sampleImage = (
    paint: PaintSource, x: number, y: number, reg: PaintImageRegistry,
  ) => {
    const r = samplePaintSourceAtPoint({
      paint, point: { x, y }, context: { paintImages: reg },
    })
    if (!r.ok) throw new Error(`sample failed: ${r.error.message}`)
    return r.value
  }

  it('repeat samples wrapped pixel for out-of-range coords', () => {
    const reg = buildRegistry()
    const paint: PaintSource = { kind: 'image-pattern', imageId: 'img-2x2' }
    // (0,0) → red
    expect(sampleImage(paint, 0, 0, reg)).toEqual({ r: 1, g: 0, b: 0, a: 1 })
    // (2,0) wraps to (0,0) → red again
    expect(sampleImage(paint, 2, 0, reg)).toEqual({ r: 1, g: 0, b: 0, a: 1 })
    // (1,0) → blue
    expect(sampleImage(paint, 1, 0, reg)).toEqual({ r: 0, g: 0, b: 1, a: 1 })
    // (0,1) → green
    expect(sampleImage(paint, 0, 1, reg)).toEqual({ r: 0, g: 1, b: 0, a: 1 })
  })

  it('clamp samples the edge pixel for out-of-range coords', () => {
    const reg = buildRegistry()
    const paint: PaintSource = {
      kind: 'image-pattern',
      imageId: 'img-2x2',
      repeat: 'clamp',
    }
    // x=10 clamps to last column (1). y=10 clamps to last row (1) → white.
    expect(sampleImage(paint, 10, 10, reg)).toEqual({ r: 1, g: 1, b: 1, a: 1 })
  })

  it('mirror folds out-of-range coords back', () => {
    const reg = buildRegistry()
    const paint: PaintSource = {
      kind: 'image-pattern',
      imageId: 'img-2x2',
      repeat: 'mirror',
    }
    // x=2 in mirror with size 2 maps to index 1 (descending half) → blue.
    expect(sampleImage(paint, 2, 0, reg)).toEqual({ r: 0, g: 0, b: 1, a: 1 })
  })

  it('opacity multiplies the sampled alpha', () => {
    const reg = buildRegistry()
    const paint: PaintSource = {
      kind: 'image-pattern',
      imageId: 'img-2x2',
      opacity: 0.5,
    }
    const c = sampleImage(paint, 0, 0, reg)
    expect(c.r).toBeCloseTo(1, 5)
    expect(c.a).toBeCloseTo(0.5, 5)
  })

  it('tint multiplies the sampled color (replace mode)', () => {
    const reg = buildRegistry()
    const paint: PaintSource = {
      kind: 'image-pattern',
      imageId: 'img-2x2',
      // White pixel at (1, 1) × half-grey tint → half-grey.
      tint: { r: 0.5, g: 0.5, b: 0.5, a: 1 },
    }
    const c = sampleImage(paint, 1, 1, reg)
    expect(c.r).toBeCloseTo(0.5, 5)
    expect(c.g).toBeCloseTo(0.5, 5)
    expect(c.b).toBeCloseTo(0.5, 5)
    expect(c.a).toBeCloseTo(1, 5)
  })

  it('translate shifts the sampled coordinate', () => {
    const reg = buildRegistry()
    const paint: PaintSource = {
      kind: 'image-pattern',
      imageId: 'img-2x2',
      // Shift the image origin by 1 pixel right; sampling at (1, 0)
      // now reads texture pixel (0, 0) → red.
      transform: { translateX: 1 },
    }
    expect(sampleImage(paint, 1, 0, reg)).toEqual({ r: 1, g: 0, b: 0, a: 1 })
  })

  it('scale stretches sampling — scaleX=2 means the image is twice as wide', () => {
    const reg = buildRegistry()
    const paint: PaintSource = {
      kind: 'image-pattern',
      imageId: 'img-2x2',
      transform: { scaleX: 2, scaleY: 2 },
      repeat: 'clamp',
    }
    // Doc x=1 → local x=0.5 → floor → 0 → red.
    expect(sampleImage(paint, 1, 0, reg)).toEqual({ r: 1, g: 0, b: 0, a: 1 })
    // Doc x=2 → local x=1 → floor → 1 → blue.
    expect(sampleImage(paint, 2, 0, reg)).toEqual({ r: 0, g: 0, b: 1, a: 1 })
  })
})

