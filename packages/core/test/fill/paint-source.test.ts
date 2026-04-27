import { describe, it, expect } from 'vitest'
import {
  resolvePaintSource, samplePaintSourceAtPoint,
  sampleResolvedPaintSourceAtPoint, sampleGradientStops,
  normalizeGradientStops,
} from '../../src/engine/operations/paint-source.js'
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
