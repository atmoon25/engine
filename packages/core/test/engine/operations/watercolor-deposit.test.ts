import { describe, expect, it } from 'vitest'
import {
  stampsToWetSplats,
  paintSourceRequiresPerStampSampling,
  PIGMENT_FOOTPRINT_RESOLUTION,
} from '../../../src/engine/operations/watercolor-deposit.js'
import { resolvePaintSource } from '../../../src/engine/operations/paint-source.js'
import { WATERCOLOR_DEFAULTS } from '../../../src/materials/watercolor-params.js'
import type { StampCommand } from '../../../src/types/renderer.js'
import type { PaintSource } from '../../../src/types/fill.js'

const SOLID_KS = {
  K: { r: 0.45, g: 0.25, b: 0.12 },
  S: { r: 0.10, g: 0.15, b: 0.25 },
} as const

const makeStamp = (x: number, y: number, color = { r: 0, g: 0, b: 0, a: 1 }): StampCommand => ({
  position: { x, y },
  size: 10,
  opacity: 1,
  rotation: 0,
  aspect: 1,
  texStrokeSeed: 0.5,
  color,
})

describe('paintSourceRequiresPerStampSampling', () => {
  it('returns false for solid PaintSource', () => {
    const r = resolvePaintSource({ kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } })
    if (!r.ok) throw new Error('resolve failed')
    expect(paintSourceRequiresPerStampSampling(r.value)).toBe(false)
  })
  it('returns true for non-solid PaintSource', () => {
    const cases: PaintSource[] = [
      {
        kind: 'linear-gradient',
        from: { x: 0, y: 0 }, to: { x: 100, y: 0 },
        stops: [
          { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
          { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
        ],
      },
      {
        kind: 'rainbow-gradient',
        from: { x: 0, y: 0 }, to: { x: 100, y: 0 },
      },
    ]
    for (const p of cases) {
      const r = resolvePaintSource(p)
      if (!r.ok) throw new Error('resolve failed')
      expect(paintSourceRequiresPerStampSampling(r.value)).toBe(true)
    }
  })
})

describe('stampsToWetSplats — solid PaintSource (legacy fast path)', () => {
  it('uses per-stroke K/S, pre-divided by S, scaled by dilution', () => {
    const stamps = [makeStamp(10, 10), makeStamp(20, 10)]
    const splats = stampsToWetSplats({
      stamps,
      resolvedParams: WATERCOLOR_DEFAULTS,
      strokeKS: SOLID_KS,
    })
    expect(splats).toHaveLength(2)
    // Dilution defaults to 0.3 → dilutionScale = 0.7.
    const dilutionScale = 1 - WATERCOLOR_DEFAULTS.dilution
    const expectedR = (SOLID_KS.K.r / SOLID_KS.S.r) * dilutionScale
    expect(splats[0]!.kmColor.r).toBeCloseTo(expectedR, 5)
    expect(splats[0]!.kmColor.r).toBeCloseTo(splats[1]!.kmColor.r, 6)
  })

  it('passes through coverage alpha into kmColor.a', () => {
    const stamp = makeStamp(0, 0, { r: 0, g: 0, b: 0, a: 0.5 })
    const splats = stampsToWetSplats({
      stamps: [stamp],
      resolvedParams: WATERCOLOR_DEFAULTS,
      strokeKS: SOLID_KS,
    })
    expect(splats[0]!.kmColor.a).toBe(0.5)
  })
})

describe('stampsToWetSplats — non-solid PaintSource (per-stamp K)', () => {
  it('linear gradient sampled in document space yields different K per stamp position', () => {
    // Blue at x=0, red at x=100. Sample at x=10 (mostly blue) and x=90 (mostly red).
    const paintInput: PaintSource = {
      kind: 'linear-gradient',
      from: { x: 0, y: 0 }, to: { x: 100, y: 0 },
      stops: [
        { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
        { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
      ],
    }
    const r = resolvePaintSource(paintInput)
    if (!r.ok) throw new Error('resolve failed')
    const stamps = [makeStamp(10, 0), makeStamp(90, 0)]
    const splats = stampsToWetSplats({
      stamps,
      resolvedParams: WATERCOLOR_DEFAULTS,
      strokeKS: SOLID_KS,
      paintSourceState: {
        paint: r.value,
        samplingSpace: 'document',
        prevPosition: null,
        cumulativeDistance: 0,
      },
    })
    // K-M: a darker reflectance ⇒ higher K. Near x=0 (blue) the red
    // channel reflects ~0 → high K.r, low K.b. Near x=100 (red) the
    // blue channel reflects ~0 → high K.b, low K.r. The two stamps
    // must therefore produce visibly different K triplets.
    const kFirst = splats[0]!.kmColor
    const kSecond = splats[1]!.kmColor
    expect(kFirst.r).not.toBeCloseTo(kSecond.r, 2)
    expect(kFirst.b).not.toBeCloseTo(kSecond.b, 2)
    // First stamp samples mostly blue → low K.b (blue reflects), high K.r (red absorbs).
    expect(kFirst.r).toBeGreaterThan(kFirst.b)
    // Second stamp samples mostly red → low K.r, high K.b.
    expect(kSecond.b).toBeGreaterThan(kSecond.r)
  })

  it('rainbow gradient with stroke-space sampling produces distinct hues along the path', () => {
    const paintInput: PaintSource = {
      kind: 'rainbow-gradient',
      from: { x: 0, y: 0 }, to: { x: 100, y: 0 },
      alpha: 1,
    }
    const r = resolvePaintSource(paintInput)
    if (!r.ok) throw new Error('resolve failed')
    // Stroke-space sampling: the two stamps are at the same document
    // coordinate, but the stroke walked 50px between them → the
    // second one samples 50 units further along the rainbow.
    const stamps = [makeStamp(0, 0), makeStamp(50, 0)]
    const splats = stampsToWetSplats({
      stamps,
      resolvedParams: WATERCOLOR_DEFAULTS,
      strokeKS: SOLID_KS,
      paintSourceState: {
        paint: r.value,
        samplingSpace: 'stroke',
        prevPosition: null,
        cumulativeDistance: 0,
      },
    })
    const kFirst = splats[0]!.kmColor
    const kSecond = splats[1]!.kmColor
    // Rainbow has continuous hue variation; the two stamps must produce
    // K triplets that differ on at least one channel by a clearly
    // non-zero amount, not collapse to the same color.
    const channelDelta = Math.max(
      Math.abs(kFirst.r - kSecond.r),
      Math.abs(kFirst.g - kSecond.g),
      Math.abs(kFirst.b - kSecond.b),
    )
    expect(channelDelta).toBeGreaterThan(0.05)
  })

  it('non-solid PaintSource with alpha < 1 folds into per-stamp coverage weight', () => {
    const paintInput: PaintSource = {
      kind: 'rainbow-gradient',
      from: { x: 0, y: 0 }, to: { x: 100, y: 0 },
      alpha: 0.4,
    }
    const r = resolvePaintSource(paintInput)
    if (!r.ok) throw new Error('resolve failed')
    const stamps = [makeStamp(50, 0, { r: 0, g: 0, b: 0, a: 1 })]
    const splats = stampsToWetSplats({
      stamps,
      resolvedParams: WATERCOLOR_DEFAULTS,
      strokeKS: SOLID_KS,
      paintSourceState: {
        paint: r.value,
        samplingSpace: 'document',
        prevPosition: null,
        cumulativeDistance: 0,
      },
    })
    // stamp.color.a is 1 (the per-stamp coverage from stamp dynamics)
    // and sampled.a is 0.4 (the rainbow's alpha). The product flows
    // into kmColor.a as the deposit shader's coverage weight.
    expect(splats[0]!.kmColor.a).toBeCloseTo(0.4, 5)
  })

  it('stroke-space cumulativeDistance accumulates across stamp batches', () => {
    const paintInput: PaintSource = {
      kind: 'linear-gradient',
      from: { x: 0, y: 0 }, to: { x: 100, y: 0 },
      stops: [
        { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
        { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
      ],
    }
    const r = resolvePaintSource(paintInput)
    if (!r.ok) throw new Error('resolve failed')
    const state = {
      paint: r.value,
      samplingSpace: 'stroke' as const,
      prevPosition: null,
      cumulativeDistance: 0,
    }
    // Batch 1: stamps at (0,0) and (40,0). cumulativeDistance ends at 40.
    stampsToWetSplats({
      stamps: [makeStamp(0, 0), makeStamp(40, 0)],
      resolvedParams: WATERCOLOR_DEFAULTS,
      strokeKS: SOLID_KS,
      paintSourceState: state,
    })
    expect(state.cumulativeDistance).toBeCloseTo(40, 5)
    // Batch 2: stamp at (60,0). cumulativeDistance must advance by 20
    // (the engine continues the same stroke; sampling sees U=60).
    stampsToWetSplats({
      stamps: [makeStamp(60, 0)],
      resolvedParams: WATERCOLOR_DEFAULTS,
      strokeKS: SOLID_KS,
      paintSourceState: state,
    })
    expect(state.cumulativeDistance).toBeCloseTo(60, 5)
  })
})

describe('stampsToWetSplats — Phase 2 stamp path metadata', () => {
  it('emits cumulativeStrokeDistance and tangent on every splat', () => {
    const stamps = [
      makeStamp(10, 10),
      makeStamp(30, 10),
      makeStamp(30, 40),
    ]
    const splats = stampsToWetSplats({
      stamps,
      resolvedParams: WATERCOLOR_DEFAULTS,
      strokeKS: SOLID_KS,
    })
    expect(splats).toHaveLength(3)
    // First stamp falls back to (1, 0) tangent and zero distance —
    // there's no previous stamp to derive a tangent from.
    expect(splats[0]!.cumulativeStrokeDistance).toBeCloseTo(0, 5)
    expect(splats[0]!.tangent.dx).toBeCloseTo(1, 5)
    expect(splats[0]!.tangent.dy).toBeCloseTo(0, 5)
    // Second stamp moved 20px along +x — tangent is (1, 0), distance 20.
    expect(splats[1]!.cumulativeStrokeDistance).toBeCloseTo(20, 5)
    expect(splats[1]!.tangent.dx).toBeCloseTo(1, 5)
    expect(splats[1]!.tangent.dy).toBeCloseTo(0, 5)
    // Third stamp turned 90° to +y, walked 30px more — tangent (0, 1),
    // distance 50.
    expect(splats[2]!.cumulativeStrokeDistance).toBeCloseTo(50, 5)
    expect(splats[2]!.tangent.dx).toBeCloseTo(0, 5)
    expect(splats[2]!.tangent.dy).toBeCloseTo(1, 5)
  })

  it('cumulativeStrokeDistance carries across batches via stampPathState', () => {
    const state = { prevPosition: null, cumulativeDistance: 0 }
    const splatsA = stampsToWetSplats({
      stamps: [makeStamp(0, 0), makeStamp(40, 0)],
      resolvedParams: WATERCOLOR_DEFAULTS,
      strokeKS: SOLID_KS,
      stampPathState: state,
    })
    expect(splatsA[1]!.cumulativeStrokeDistance).toBeCloseTo(40, 5)
    expect(state.cumulativeDistance).toBeCloseTo(40, 5)
    // Batch 2 — distance keeps advancing; tangent matches the segment
    // from the prior batch's last stamp.
    const splatsB = stampsToWetSplats({
      stamps: [makeStamp(40, 30)],
      resolvedParams: WATERCOLOR_DEFAULTS,
      strokeKS: SOLID_KS,
      stampPathState: state,
    })
    expect(splatsB[0]!.cumulativeStrokeDistance).toBeCloseTo(70, 5)
    expect(splatsB[0]!.tangent.dx).toBeCloseTo(0, 5)
    expect(splatsB[0]!.tangent.dy).toBeCloseTo(1, 5)
    expect(state.cumulativeDistance).toBeCloseTo(70, 5)
  })

  it('omits pigmentFootprint when emitFootprint is not requested', () => {
    const paintInput: PaintSource = {
      kind: 'linear-gradient',
      from: { x: 0, y: 0 }, to: { x: 100, y: 0 },
      stops: [
        { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
        { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
      ],
    }
    const r = resolvePaintSource(paintInput)
    if (!r.ok) throw new Error('resolve failed')
    const splats = stampsToWetSplats({
      stamps: [makeStamp(50, 50)],
      resolvedParams: WATERCOLOR_DEFAULTS,
      strokeKS: SOLID_KS,
      paintSourceState: {
        paint: r.value,
        samplingSpace: 'document',
        prevPosition: null,
        cumulativeDistance: 0,
      },
    })
    expect(splats[0]!.pigmentFootprint).toBeUndefined()
  })

  it('non-solid PaintSource still emits stamp path metadata for brush-texture mapping', () => {
    // Phase 2: every wet splat carries cumulativeStrokeDistance and
    // tangent regardless of paint kind, so the renderer's brush-
    // texture 'per-stroke' UV math has the data it needs even when
    // PaintSource sampling is also active.
    const paintInput: PaintSource = {
      kind: 'rainbow-gradient',
      from: { x: 0, y: 0 }, to: { x: 100, y: 0 },
      alpha: 1,
    }
    const r = resolvePaintSource(paintInput)
    if (!r.ok) throw new Error('resolve failed')
    const stamps = [makeStamp(0, 0), makeStamp(50, 0)]
    const splats = stampsToWetSplats({
      stamps,
      resolvedParams: WATERCOLOR_DEFAULTS,
      strokeKS: SOLID_KS,
      paintSourceState: {
        paint: r.value,
        samplingSpace: 'stroke',
        prevPosition: null,
        cumulativeDistance: 0,
      },
    })
    expect(splats[0]!.cumulativeStrokeDistance).toBeCloseTo(0, 5)
    expect(splats[1]!.cumulativeStrokeDistance).toBeCloseTo(50, 5)
    expect(splats[1]!.tangent.dx).toBeCloseTo(1, 5)
    expect(splats[1]!.tangent.dy).toBeCloseTo(0, 5)
  })
})

describe('stampsToWetSplats — Phase 2B per-pixel pigment footprint', () => {
  it('emits a pigmentFootprint per splat when emitFootprint is true', () => {
    const paintInput: PaintSource = {
      kind: 'linear-gradient',
      from: { x: 0, y: 0 }, to: { x: 100, y: 0 },
      stops: [
        { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
        { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
      ],
    }
    const r = resolvePaintSource(paintInput)
    if (!r.ok) throw new Error('resolve failed')
    const stamps = [makeStamp(50, 50)]
    const splats = stampsToWetSplats({
      stamps,
      resolvedParams: WATERCOLOR_DEFAULTS,
      strokeKS: SOLID_KS,
      paintSourceState: {
        paint: r.value,
        samplingSpace: 'stamp',
        prevPosition: null,
        cumulativeDistance: 0,
        emitFootprint: true,
      },
    })
    const fp = splats[0]!.pigmentFootprint
    expect(fp).toBeDefined()
    if (!fp) return
    expect(fp.width).toBe(PIGMENT_FOOTPRINT_RESOLUTION)
    expect(fp.height).toBe(PIGMENT_FOOTPRINT_RESOLUTION)
    expect(fp.pixels.length).toBe(PIGMENT_FOOTPRINT_RESOLUTION * PIGMENT_FOOTPRINT_RESOLUTION * 4)
  })

  it('stamp-local pigment footprint varies left-to-right for a horizontal gradient', () => {
    // Stamp-local linear gradient mapped from x=-radius (blue) to
    // x=+radius (red). Sampling at row y=resolution/2:
    //   - far left  → almost pure blue (high B, low R)
    //   - far right → almost pure red  (low B, high R)
    // Confirms the engine correctly evaluates the resolved
    // PaintSource per pixel inside the footprint.
    const stampSize = 20
    const halfSize = stampSize / 2
    const paintInput: PaintSource = {
      kind: 'linear-gradient',
      from: { x: -halfSize, y: 0 }, to: { x: halfSize, y: 0 },
      stops: [
        { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
        { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
      ],
    }
    const r = resolvePaintSource(paintInput)
    if (!r.ok) throw new Error('resolve failed')
    const stamp = {
      position: { x: 100, y: 100 },
      size: stampSize,
      opacity: 1,
      rotation: 0,
      aspect: 1,
      texStrokeSeed: 0,
      color: { r: 0, g: 0, b: 0, a: 1 },
    }
    const splats = stampsToWetSplats({
      stamps: [stamp],
      resolvedParams: WATERCOLOR_DEFAULTS,
      strokeKS: SOLID_KS,
      paintSourceState: {
        paint: r.value,
        samplingSpace: 'stamp',
        prevPosition: null,
        cumulativeDistance: 0,
        emitFootprint: true,
      },
    })
    const fp = splats[0]!.pigmentFootprint
    expect(fp).toBeDefined()
    if (!fp) return
    const w = fp.width
    const midRow = Math.floor(fp.height / 2)
    // Sample a near-left and near-right column at the middle row.
    const leftIdx = (midRow * w + 1) * 4
    const rightIdx = (midRow * w + (w - 2)) * 4
    const leftR = fp.pixels[leftIdx]!
    const leftB = fp.pixels[leftIdx + 2]!
    const rightR = fp.pixels[rightIdx]!
    const rightB = fp.pixels[rightIdx + 2]!
    // Left edge sees the blue stop dominantly; right edge sees red
    // dominantly. Allow some headroom for the stamp's UV center
    // shift and PaintSource clamp endpoints.
    expect(leftB).toBeGreaterThan(leftR + 50)
    expect(rightR).toBeGreaterThan(rightB + 50)
  })

  it('document-space sampling produces a stable footprint based on stamp position', () => {
    // Two stamps placed at distinct doc x positions on a doc-space
    // gradient blue→red should produce DIFFERENT footprints — the
    // first stamp sits near blue, the second near red.
    const paintInput: PaintSource = {
      kind: 'linear-gradient',
      from: { x: 0, y: 0 }, to: { x: 200, y: 0 },
      stops: [
        { offset: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
        { offset: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
      ],
    }
    const r = resolvePaintSource(paintInput)
    if (!r.ok) throw new Error('resolve failed')
    const stamps = [makeStamp(20, 0), makeStamp(180, 0)]
    const splats = stampsToWetSplats({
      stamps,
      resolvedParams: WATERCOLOR_DEFAULTS,
      strokeKS: SOLID_KS,
      paintSourceState: {
        paint: r.value,
        samplingSpace: 'document',
        prevPosition: null,
        cumulativeDistance: 0,
        emitFootprint: true,
      },
    })
    const fpA = splats[0]!.pigmentFootprint!
    const fpB = splats[1]!.pigmentFootprint!
    // Center pixel of each footprint reflects the doc-space sample
    // at that stamp's center.
    const center = Math.floor(fpA.height / 2) * fpA.width + Math.floor(fpA.width / 2)
    const aR = fpA.pixels[center * 4]!
    const aB = fpA.pixels[center * 4 + 2]!
    const bR = fpB.pixels[center * 4]!
    const bB = fpB.pixels[center * 4 + 2]!
    expect(aB).toBeGreaterThan(aR)
    expect(bR).toBeGreaterThan(bB)
  })
})
