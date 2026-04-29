/**
 * Unit tests for the dynamic PaintSource preset library.
 *
 * Two layers of coverage:
 *   1. Each preset resolves through `resolvePaintSource` and sampling
 *      at deterministic points yields the expected color variation.
 *      This catches "preset accidentally collapses to a single color"
 *      regressions without spinning up a full engine.
 *   2. The registry exposes every preset, ids round-trip via
 *      `getDynamicPaintSourcePreset`, and the presets are JSON-stable
 *      (no Math.random, no Date.now).
 */

import { describe, it, expect } from 'vitest'
import {
  builtInDynamicPaintSourcePresets,
  getDynamicPaintSourcePreset,
  createRainbowTrailPaint,
  createFireTrailPaint,
  createOceanTrailPaint,
  createSunsetTrailPaint,
  createTwoToneMarkerPaint,
  createDirectionalTwoTonePaint,
  createTriColorCrayonPaint,
  createCandyStripePaint,
  createEdgeHighlightPaint,
  createTwoColorStripeProceduralPaint,
} from '../../src/paint/dynamic-paint-source-presets.js'
import {
  resolvePaintSource, sampleResolvedPaintSourceAtPoint,
} from '../../src/engine/operations/paint-source.js'
import type { ColorRGBA } from '../../src/types/primitives.js'
import type { PaintSource } from '../../src/types/fill.js'

const RED: ColorRGBA = { r: 1, g: 0, b: 0, a: 1 }
const GREEN: ColorRGBA = { r: 0, g: 1, b: 0, a: 1 }
const BLUE: ColorRGBA = { r: 0, g: 0, b: 1, a: 1 }

const sampleAt = (paint: PaintSource, x: number, y = 0): ColorRGBA => {
  const r = resolvePaintSource(paint)
  if (!r.ok) throw new Error(`resolve failed: ${r.error.message}`)
  return sampleResolvedPaintSourceAtPoint(r.value, { x, y })
}

const colorDistance = (a: ColorRGBA, b: ColorRGBA): number =>
  Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b)

describe('dynamic PaintSource presets — registry', () => {
  it('exposes all expected preset ids', () => {
    const ids = builtInDynamicPaintSourcePresets.map(p => p.id).sort()
    expect(ids).toEqual([
      'candy-stripe', 'directional-two-tone', 'edge-highlight',
      'fire-trail', 'ocean-trail', 'rainbow-trail', 'sunset-trail',
      'tri-color-crayon', 'two-tone-marker',
    ])
  })

  it('each preset has a recommended sampling space', () => {
    for (const p of builtInDynamicPaintSourcePresets) {
      expect(['document', 'stroke', 'stamp']).toContain(p.recommendedSamplingSpace)
    }
  })

  it('every preset resolves cleanly', () => {
    for (const p of builtInDynamicPaintSourcePresets) {
      const r = resolvePaintSource(p.paint)
      expect(r.ok, `${p.id}: ${r.ok ? '' : r.error.message}`).toBe(true)
    }
  })

  it('getDynamicPaintSourcePreset round-trips ids', () => {
    for (const p of builtInDynamicPaintSourcePresets) {
      const fetched = getDynamicPaintSourcePreset(p.id)
      expect(fetched?.id).toBe(p.id)
    }
    expect(getDynamicPaintSourcePreset('rainbow-trail')!.recommendedSamplingSpace).toBe('stroke')
    expect(getDynamicPaintSourcePreset('two-tone-marker')!.recommendedSamplingSpace).toBe('stamp')
  })
})

describe('createRainbowTrailPaint', () => {
  it('cycles through hues along the U axis (stroke distance)', () => {
    const paint = createRainbowTrailPaint({ period: 360 })
    const c0 = sampleAt(paint, 0)            // red origin
    const c120 = sampleAt(paint, 120)        // 120° → green
    const c240 = sampleAt(paint, 240)        // 240° → blue
    expect(c0.r).toBeGreaterThan(0.9)
    expect(c0.g).toBeLessThan(0.1)
    expect(c0.b).toBeLessThan(0.1)
    expect(c120.g).toBeGreaterThan(0.9)
    expect(c120.r).toBeLessThan(0.1)
    expect(c240.b).toBeGreaterThan(0.9)
    expect(c240.r).toBeLessThan(0.1)
  })

  it('alpha respects the alpha option', () => {
    const paint = createRainbowTrailPaint({ alpha: 0.5 })
    const c = sampleAt(paint, 0)
    expect(c.a).toBeCloseTo(0.5, 3)
  })
})

describe('createFireTrailPaint', () => {
  it('moves through the hot palette along stroke distance', () => {
    const paint = createFireTrailPaint({ period: 100 })
    const start = sampleAt(paint, 0)
    const mid = sampleAt(paint, 50)
    const end = sampleAt(paint, 100)
    // Start: pale yellow — high red & green, low blue.
    expect(start.r).toBeGreaterThan(0.9)
    expect(start.g).toBeGreaterThan(0.6)
    // Mid: orange/red — red dominant, much less green.
    expect(mid.r).toBeGreaterThan(0.5)
    expect(mid.g).toBeLessThan(start.g)
    // End: deep red — clearly darker than start.
    expect(end.r + end.g + end.b).toBeLessThan(start.r + start.g + start.b)
  })
})

describe('createOceanTrailPaint', () => {
  it('moves through cool palette along stroke distance', () => {
    const paint = createOceanTrailPaint({ period: 100 })
    const start = sampleAt(paint, 0)
    const end = sampleAt(paint, 100)
    // Start: foam — bright across all channels.
    expect(start.r + start.g + start.b).toBeGreaterThan(2.5)
    // End: deep navy — darker, blue-dominant.
    expect(end.b).toBeGreaterThan(end.r)
    expect(end.b).toBeGreaterThan(end.g)
    expect(end.r + end.g + end.b).toBeLessThan(start.r + start.g + start.b)
  })
})

describe('createSunsetTrailPaint', () => {
  it('moves through warm-to-cool palette', () => {
    const paint = createSunsetTrailPaint({ period: 100 })
    const start = sampleAt(paint, 0)
    const end = sampleAt(paint, 100)
    expect(start.r).toBeGreaterThan(0.9)
    expect(start.g).toBeGreaterThan(0.6)
    expect(end.b).toBeGreaterThan(end.g)
  })
})

describe('createTwoToneMarkerPaint', () => {
  it('left half is colorA, right half is colorB', () => {
    const paint = createTwoToneMarkerPaint(RED, BLUE, { halfExtent: 32 })
    const left = sampleAt(paint, -16)
    const right = sampleAt(paint, 16)
    expect(left.r).toBeCloseTo(1, 2)
    expect(left.b).toBeCloseTo(0, 2)
    expect(right.b).toBeCloseTo(1, 2)
    expect(right.r).toBeCloseTo(0, 2)
  })

  it('outside the AA transition zone, halves stay flat-color', () => {
    // With the default transitionFraction = 0.5 the soft midline
    // spans the middle 50% of the brush — i.e. offset [0.25, 0.75]
    // ⇒ stamp-local x ∈ [-16, +16] for halfExtent = 32. Sampling
    // at the brush edges (±32) lands well outside the AA zone, so
    // the two probes should still be near pure red / pure blue.
    const paint = createTwoToneMarkerPaint(RED, BLUE, { halfExtent: 32 })
    const farLeft = sampleAt(paint, -32)
    const farRight = sampleAt(paint, 32)
    expect(colorDistance(farLeft, farRight)).toBeGreaterThan(1.5)
  })

  it('transitionFraction: 0.5 makes the transition span half the stamp width', () => {
    // Boundaries of the soft zone are at stamp-local x = ±halfExtent/2.
    // Just inside ⇒ pure-ish flat color; just outside ⇒ pure-ish too;
    // dead-center ⇒ 50/50 blend.
    const paint = createTwoToneMarkerPaint(RED, BLUE, { halfExtent: 32 })
    const justInsideZone = sampleAt(paint, -10)  // < halfExtent/2 so partial
    const wellOutsideZone = sampleAt(paint, -28) // > halfExtent/2 so pure A
    expect(wellOutsideZone.r).toBeGreaterThan(0.95)
    expect(wellOutsideZone.b).toBeLessThan(0.05)
    // Just-inside-zone is partway through the blend.
    expect(justInsideZone.b).toBeGreaterThan(0.05)
  })

  it('transitionPixels overrides transitionFraction', () => {
    // Explicit absolute override: 2-pixel transition regardless of
    // halfExtent. With halfExtent=32 the soft zone is now offset
    // [0.5 - 2/(4*32), 0.5 + 2/(4*32)] = [0.484, 0.516] ⇒ stamp-
    // local x ∈ [-1, +1]. Outside ±1 we're back to flat color.
    const paint = createTwoToneMarkerPaint(RED, BLUE, {
      halfExtent: 32, transitionPixels: 2,
    })
    expect(sampleAt(paint, -4).r).toBeCloseTo(1, 1)
    expect(sampleAt(paint, 4).b).toBeCloseTo(1, 1)
  })

  it('default transition zone anti-aliases the midline', () => {
    // The pixel exactly on the midline should land in the soft
    // transition zone — neither pure red nor pure blue, but a
    // visible blend. This is the fix for the jaggy midline.
    const paint = createTwoToneMarkerPaint(RED, BLUE, { halfExtent: 32 })
    const mid = sampleAt(paint, 0)
    expect(mid.r).toBeGreaterThan(0.1)
    expect(mid.b).toBeGreaterThan(0.1)
  })

  it('transitionPixels: 0 reverts to a razor-sharp step', () => {
    const sharp = createTwoToneMarkerPaint(RED, BLUE, {
      halfExtent: 32, transitionPixels: 0,
    })
    const justLeft = sampleAt(sharp, -0.5)
    const justRight = sampleAt(sharp, 0.5)
    // No AA → adjacent pixels alternate pure A and pure B.
    expect(colorDistance(justLeft, justRight)).toBeGreaterThan(1.9)
  })

  it('transitionPixels stays size-invariant when set explicitly', () => {
    // Explicit `transitionPixels: 1` ⇒ transition zone always
    // spans 1 doc pixel regardless of brush size. Probe ±2 px out:
    // pure A / pure B at any halfExtent.
    const small = createTwoToneMarkerPaint(RED, BLUE, {
      halfExtent: 8, transitionPixels: 1,
    })
    const large = createTwoToneMarkerPaint(RED, BLUE, {
      halfExtent: 64, transitionPixels: 1,
    })
    expect(sampleAt(small, -2).r).toBeCloseTo(1, 1)
    expect(sampleAt(small, 2).b).toBeCloseTo(1, 1)
    expect(sampleAt(large, -2).r).toBeCloseTo(1, 1)
    expect(sampleAt(large, 2).b).toBeCloseTo(1, 1)
  })
})

describe('createDirectionalTwoTonePaint', () => {
  it('splits along the V (perpendicular) axis at the local origin', () => {
    // The builder returns a linear gradient with from=(0, -half),
    // to=(0, +half). When sampled at engine-supplied stroke-local
    // (U, V) coordinates, the U component is irrelevant — the
    // gradient direction has no x component — and V<0 maps to
    // colorLeft, V>0 maps to colorRight. The hard mid-stops keep
    // each half a flat color.
    const left: ColorRGBA = { r: 1, g: 0, b: 0, a: 1 }
    const right: ColorRGBA = { r: 0, g: 0, b: 1, a: 1 }
    const paint = createDirectionalTwoTonePaint(left, right, { halfWidth: 16 })
    // At the origin (V=0) the sample is right at the hard mid-stop
    // and resolves to colorRight (the right-hand stop wins ties).
    // Probe a few V values:
    const above = sampleAt(paint, 999, -10)  // V=-10, U=999 (irrelevant)
    const below = sampleAt(paint, -42, 10)   // V=+10, U=-42  (irrelevant)
    const farLeft = sampleAt(paint, 0, -100) // clamps to colorLeft
    const farRight = sampleAt(paint, 0, 100) // clamps to colorRight
    expect(above.r).toBeCloseTo(1, 2)
    expect(above.b).toBeCloseTo(0, 2)
    expect(below.b).toBeCloseTo(1, 2)
    expect(below.r).toBeCloseTo(0, 2)
    expect(farLeft.r).toBeCloseTo(1, 2)
    expect(farRight.b).toBeCloseTo(1, 2)
  })

  it('U axis is irrelevant — same V samples to the same color regardless of U', () => {
    const left: ColorRGBA = { r: 1, g: 0, b: 0, a: 1 }
    const right: ColorRGBA = { r: 0, g: 0, b: 1, a: 1 }
    const paint = createDirectionalTwoTonePaint(left, right, { halfWidth: 16 })
    const a = sampleAt(paint, -1000, -8)
    const b = sampleAt(paint, +1000, -8)
    expect(a).toEqual(b)
  })
})

describe('createTriColorCrayonPaint', () => {
  it('produces three distinguishable color zones', () => {
    const paint = createTriColorCrayonPaint(RED, GREEN, BLUE, { halfExtent: 30 })
    const a = sampleAt(paint, -25)  // band A
    const b = sampleAt(paint, 0)    // band B (mid)
    const c = sampleAt(paint, 25)   // band C
    expect(a.r).toBeGreaterThan(0.9)
    expect(b.g).toBeGreaterThan(0.9)
    expect(c.b).toBeGreaterThan(0.9)
    // Three pairwise distinct colors.
    expect(colorDistance(a, b)).toBeGreaterThan(1.5)
    expect(colorDistance(b, c)).toBeGreaterThan(1.5)
    expect(colorDistance(a, c)).toBeGreaterThan(1.5)
  })
})

describe('createCandyStripePaint', () => {
  it('repeats predictably along the U axis', () => {
    const paint = createCandyStripePaint([RED, BLUE], { period: 20 })
    // Period 20 with two colors → band 0 ([0, 10]) is red, band 1
    // ([10, 20]) is blue, then it repeats from offset 20.
    const c0 = sampleAt(paint, 2)
    const c1 = sampleAt(paint, 12)
    const c2 = sampleAt(paint, 22)
    expect(c0.r).toBeGreaterThan(0.9)
    expect(c1.b).toBeGreaterThan(0.9)
    expect(c2.r).toBeGreaterThan(0.9)
    // Two periods later should match the original byte (same band).
    const c0Repeat = sampleAt(paint, 42)
    expect(colorDistance(c0, c0Repeat)).toBeLessThan(0.05)
  })

  it('softEdges mode produces blends between bands', () => {
    const soft = createCandyStripePaint([RED, BLUE], { period: 20, softEdges: true })
    const mid = sampleAt(soft, 10)
    // Soft edge: mid sample is somewhere between red and blue, not a
    // hard band. Both red and blue components should be > 0.
    expect(mid.r).toBeGreaterThan(0.05)
    expect(mid.b).toBeGreaterThan(0.05)
  })

  it('throws when fewer than 2 colors are provided', () => {
    expect(() => createCandyStripePaint([RED])).toThrow(/at least 2 colors/)
  })
})

describe('createEdgeHighlightPaint', () => {
  it('center reads as centerColor, rim reads as edgeColor', () => {
    const center: ColorRGBA = { r: 1, g: 1, b: 1, a: 1 }
    const edge: ColorRGBA = { r: 0, g: 0, b: 0, a: 1 }
    const paint = createEdgeHighlightPaint(center, edge, {
      radius: 32, centerStop: 0.5,
    })
    const ctr = sampleAt(paint, 0, 0)
    const rim = sampleAt(paint, 32, 0)
    expect(ctr.r).toBeCloseTo(1, 2)
    expect(rim.r).toBeCloseTo(0, 2)
    // Mid radius is in the transition zone — somewhere between.
    const mid = sampleAt(paint, 24, 0)
    expect(mid.r).toBeLessThan(ctr.r)
    expect(mid.r).toBeGreaterThan(rim.r)
  })
})

describe('createTwoColorStripeProceduralPaint', () => {
  it('returns a valid procedural-pattern paint that resolves', () => {
    const paint = createTwoColorStripeProceduralPaint({
      foreground: RED, background: BLUE,
      stripeWidth: 4, stripeSpacing: 12,
    })
    expect(paint.kind).toBe('procedural-pattern')
    expect(paint.pattern).toBe('stripes')
    const r = resolvePaintSource(paint)
    expect(r.ok).toBe(true)
  })
})

describe('determinism', () => {
  it('repeated sampling at the same point returns identical bytes', () => {
    for (const preset of builtInDynamicPaintSourcePresets) {
      const r = resolvePaintSource(preset.paint)
      if (!r.ok) throw new Error(`resolve ${preset.id}: ${r.error.message}`)
      const a = sampleResolvedPaintSourceAtPoint(r.value, { x: 17, y: 5 })
      const b = sampleResolvedPaintSourceAtPoint(r.value, { x: 17, y: 5 })
      expect(b).toEqual(a)
    }
  })
})
