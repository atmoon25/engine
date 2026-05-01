import { describe, expect, it } from 'vitest'
import {
  ksFromReflectance,
  reflectanceInfinite,
  reflectanceOverSubstrate,
  srgbToLinear,
  linearToSrgb,
} from '../../src/materials/kubelka-munk.js'
import {
  getPigmentPreset,
  listPigmentPresets,
  resolveCustomRgb,
} from '../../src/materials/pigment-presets.js'
import { resolveWatercolorParams, WATERCOLOR_DEFAULTS } from '../../src/materials/watercolor-params.js'

describe('Kubelka–Munk optics', () => {
  it('sRGB round-trips within float precision', () => {
    for (const c of [0, 0.1, 0.3, 0.5, 0.75, 0.99, 1]) {
      const roundTrip = linearToSrgb(srgbToLinear(c))
      expect(roundTrip).toBeCloseTo(c, 5)
    }
  })

  it('ksFromReflectance is self-consistent with reflectanceInfinite', () => {
    const targets = [
      { r: 0.2, g: 0.4, b: 0.6 },
      { r: 0.8, g: 0.1, b: 0.05 },
      { r: 0.5, g: 0.5, b: 0.5 },
    ]
    for (const t of targets) {
      const ks = ksFromReflectance(t)
      const r = reflectanceInfinite(ks)
      // Single-constant K-M back-solves exactly for infinite thickness.
      expect(r.r).toBeCloseTo(t.r, 4)
      expect(r.g).toBeCloseTo(t.g, 4)
      expect(r.b).toBeCloseTo(t.b, 4)
    }
  })

  it('yellow + blue mix produces a greenish reflectance (K-M vs. additive)', () => {
    const yellowLin = { r: srgbToLinear(0.95), g: srgbToLinear(0.78), b: srgbToLinear(0.08) }
    const blueLin = { r: srgbToLinear(0.03), g: srgbToLinear(0.20), b: srgbToLinear(0.48) }
    const ksMix = {
      K: {
        r: 0.5 * ksFromReflectance(yellowLin).K.r + 0.5 * ksFromReflectance(blueLin).K.r,
        g: 0.5 * ksFromReflectance(yellowLin).K.g + 0.5 * ksFromReflectance(blueLin).K.g,
        b: 0.5 * ksFromReflectance(yellowLin).K.b + 0.5 * ksFromReflectance(blueLin).K.b,
      },
      S: { r: 1, g: 1, b: 1 },
    }
    const mix = reflectanceInfinite(ksMix)
    // Green channel should be brighter than red & blue — the defining feature
    // of K-M watercolor mixing vs. naive alpha blending.
    expect(mix.g).toBeGreaterThan(mix.r)
    expect(mix.g).toBeGreaterThan(mix.b)
  })

  it('reflectanceOverSubstrate converges toward R_inf as thickness grows', () => {
    const ks = ksFromReflectance({ r: 0.12, g: 0.17, b: 0.55 })
    const rInf = reflectanceInfinite(ks)
    const substrate = { r: 1, g: 1, b: 1 }
    const rThick = reflectanceOverSubstrate(ks, 50, substrate)
    expect(rThick.r).toBeCloseTo(rInf.r, 2)
    expect(rThick.g).toBeCloseTo(rInf.g, 2)
    expect(rThick.b).toBeCloseTo(rInf.b, 2)
  })
})

describe('pigment presets', () => {
  it('listPigmentPresets excludes custom-rgb', () => {
    const ids = listPigmentPresets().map(p => p.id)
    expect(ids).not.toContain('custom-rgb')
    expect(ids).toContain('ultramarine')
    expect(ids).toContain('titanium-white')
  })

  it('getPigmentPreset defaults to generic on unknown', () => {
    const p = getPigmentPreset('generic')
    expect(p.id).toBe('generic')
  })

  it('resolveCustomRgb returns a preset with back-solved K/S', () => {
    const preset = resolveCustomRgb({ r: 0.5, g: 0.2, b: 0.7 })
    expect(preset.id).toBe('custom-rgb')
    expect(preset.ks.K.r).toBeGreaterThan(0)
    expect(preset.ks.S.r).toBe(1)
  })
})

describe('watercolor params resolver', () => {
  it('falls back to defaults when both layer and brush are empty', () => {
    const resolved = resolveWatercolorParams(undefined, undefined)
    expect(resolved).toEqual(WATERCOLOR_DEFAULTS)
  })

  it('brush params override layer-scope params', () => {
    const resolved = resolveWatercolorParams({ bleed: 0.9 }, { bleed: 0.1 })
    expect(resolved.bleed).toBe(0.9)
  })

  it('layer-exclusive fields stay on the layer (paper identity)', () => {
    const resolved = resolveWatercolorParams(
      { bleed: 0.3 },
      { paperId: 'rough-300', paperScale: 1.5, absorbency: 0.8 },
    )
    expect(resolved.paperId).toBe('rough-300')
    expect(resolved.paperScale).toBe(1.5)
    expect(resolved.absorbency).toBe(0.8)
  })

  it("Phase 3: paperId sentinel 'none' resolves through to the resolved bag", () => {
    const resolved = resolveWatercolorParams(undefined, { paperId: 'none' })
    expect(resolved.paperId).toBe('none')
  })

  it('keeps paper and optical-composite fields layer-scoped', () => {
    // These fields affect how wet pigment on the layer is interpreted
    // and composited. A brush preset must not be able to remap the
    // whole wet layer just by becoming the active brush.
    const resolved = resolveWatercolorParams(
      {
        paperGrainStrength: 0,
        paperTooth: 0.9,
        granulation: 0.8,
        pigmentDensity: 2.5,
      },
      {
        paperId: 'rough-300',
        paperScale: 1.5,
        paperGrainStrength: 0.45,
        paperTooth: 0.25,
        granulation: 0.35,
        pigmentDensity: 1.2,
      },
    )
    expect(resolved.paperId).toBe('rough-300')
    expect(resolved.paperScale).toBe(1.5)
    expect(resolved.paperGrainStrength).toBe(0.45)
    expect(resolved.paperTooth).toBe(0.25)
    expect(resolved.granulation).toBe(0.35)
    expect(resolved.pigmentDensity).toBe(1.2)
  })

  it('ignores non-finite or wrong-typed entries', () => {
    const resolved = resolveWatercolorParams(
      { flow: Number.NaN as unknown as number, bleed: 'hi' as unknown as number },
      undefined,
    )
    expect(resolved.flow).toBe(WATERCOLOR_DEFAULTS.flow)
    expect(resolved.bleed).toBe(WATERCOLOR_DEFAULTS.bleed)
  })

  it('resolves the front-deposition rim params on the brush + layer paths', () => {
    // rimIntensity scales the per-pass mass-boost cap inside the
    // wet-edge-deposit shader; rimWidth shapes the gradient band
    // smoothstep. Both promoted from hardcoded renderer values to
    // brush/layer params so presets can tune rim ceiling vs softness.
    const resolved = resolveWatercolorParams(
      { rimIntensity: 1.6, rimWidth: 0.08 },
      { rimIntensity: 0.4, rimWidth: 0.4 },
    )
    expect(resolved.rimIntensity).toBe(1.6)
    expect(resolved.rimWidth).toBe(0.08)
    // And layer-only fallback when the brush omits them.
    const layerOnly = resolveWatercolorParams(
      undefined,
      { rimIntensity: 0.5 },
    )
    expect(layerOnly.rimIntensity).toBe(0.5)
    expect(layerOnly.rimWidth).toBe(WATERCOLOR_DEFAULTS.rimWidth)
  })

  it('Phase 4: absorbency resolves on the layer-scope path (and not on the brush)', () => {
    // Phase 4 promotes absorbency from a no-op resolver field to a
    // real shader uniform read by the wet-seed pass: high absorbency
    // biases seed toward G (paper holds water), low biases toward R
    // (water beads / standing). The resolver contract is unchanged
    // beyond what was already covered: absorbency stays layer-exclusive
    // (sheet-scope), so a brush authoring an `absorbency` field has no
    // effect on the resolved bag — paper "thirstiness" is a property
    // of the sheet, not of whichever brush touched it last.
    const resolved = resolveWatercolorParams(
      // Brush tries to override absorbency — must be ignored.
      { absorbency: 0.99 } as unknown as Parameters<typeof resolveWatercolorParams>[0],
      { absorbency: 0.85 },
    )
    expect(resolved.absorbency).toBe(0.85)
  })

  it('Phase 4: dilution defaults preserve the legacy decay window', () => {
    // dilution stays brush-scope; Phase 4 only adds a downstream
    // consumer (the evaporate pass slows decay by mix(1.0, 0.5,
    // dilution)). Verify the resolver default is still 0.3 — the
    // family default WATERCOLOR_DEFAULTS.dilution that was tuned
    // with the legacy 5-second drying window. Anything else would
    // silently shift presets that omit dilution.
    expect(WATERCOLOR_DEFAULTS.dilution).toBe(0.3)
    const resolved = resolveWatercolorParams(undefined, undefined)
    expect(resolved.dilution).toBe(0.3)
  })
})
