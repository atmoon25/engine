import { describe, it, expect } from 'vitest'
import {
  WET_EVAPORATE_FRAG, WET_SEED_FRAG,
} from '../src/shaders/wet-sources.js'

/**
 * Phase 4 watercolor polish — locks in the two newly-wired params
 * (`absorbency` on wet-seed, `dilution` on wet-evaporate) at the
 * shader source level. Both knobs were resolver-only before Phase 4
 * (they appeared in the schema but never reached a shader); these
 * tests catch a future refactor accidentally dropping the wiring.
 *
 * Behaviour summary the tests pin:
 *   - wet-seed reads `u_absorbency` and biases the R (standing
 *     water) vs G (paper-held moisture) channels symmetrically
 *     around 0.5 so a layer with no absorbency field reproduces
 *     the prior baseline byte-for-byte.
 *   - wet-evaporate reads `u_dilution` and slows decay by up to
 *     50% as dilution → 1, leaving dilution = 0 byte-stable.
 *   - The legacy seed `seed * u_flow` / `seed * u_wetness` shape
 *     is preserved as a substring (the absorbency bias is a
 *     trailing multiplier, so the cross-stroke isolation lock-in
 *     in `wet-seed-cross-stroke.test.ts` still holds).
 */
describe('wet-seed absorbency wiring (Phase 4)', () => {
  it('declares the absorbency uniform alongside wetness and flow', () => {
    expect(WET_SEED_FRAG).toContain('uniform float u_absorbency')
    expect(WET_SEED_FRAG).toContain('uniform float u_wetness')
    expect(WET_SEED_FRAG).toContain('uniform float u_flow')
  })

  it('biases the seed channels symmetrically around 0.5', () => {
    // The contract: a layer with absorbency = 0.5 (the resolver
    // default) reproduces the prior baseline. ±0.5 from 0.5
    // produces ±25% bias on each channel, capped at [0.5, 1.5].
    // Pin the formula at the shader level so the bias direction
    // and amplitude don't drift.
    expect(WET_SEED_FRAG).toContain('(a - 0.5) * 0.5')
    expect(WET_SEED_FRAG).toContain('clamp(1.0 - bias')
    expect(WET_SEED_FRAG).toContain('clamp(1.0 + bias')
    // Output expression keeps the legacy shape so the cross-stroke
    // isolation lock holds: seed × u_flow × scale, seed × u_wetness × scale.
    expect(WET_SEED_FRAG).toContain('seed * u_flow * waterScale')
    expect(WET_SEED_FRAG).toContain('seed * u_wetness * wetScale')
  })

  it('clamps absorbency to [0, 1] before deriving the bias', () => {
    // Without the clamp, a host that passes an out-of-range value
    // could push the seed to negative or unbounded; the bias term
    // then poisons R/G and the diffusion pass amplifies it. Pin the
    // clamp here so a future refactor can't drop it silently.
    expect(WET_SEED_FRAG).toMatch(/clamp\(\s*u_absorbency\s*,\s*0\.0\s*,\s*1\.0\s*\)/)
  })
})

describe('wet-evaporate dilution wiring (Phase 4)', () => {
  it('declares the dilution uniform', () => {
    expect(WET_EVAPORATE_FRAG).toContain('uniform float u_dilution')
  })

  it('scales decay by mix(1.0, 0.5, dilution) so the legacy curve is byte-stable at dilution=0', () => {
    // dilution = 0 → dryScale = 1.0 (the prior 5s drying window).
    // dilution = 1 → dryScale = 0.5 (~10s window, "wet wash settles
    //   slowly").
    // Pin the formula so a future tuning pass that wants a
    // different curve has to update the test deliberately.
    expect(WET_EVAPORATE_FRAG).toContain('mix(1.0, 0.5, clamp(u_dilution, 0.0, 1.0))')
    // The decay expression must fold dryScale through, alongside
    // the existing dryingRate and dtMs factors.
    expect(WET_EVAPORATE_FRAG).toMatch(/u_dryingRate\s*\*\s*u_dtMs\s*\*\s*0\.0015\s*\*\s*dryScale/)
  })

  it('preserves the demoted edgeDarkening coefficient (edge-deposit-shader lock)', () => {
    // Phase 3 demoted the evaporate-side edgeBoost from ×2.0 to
    // ×0.6 because the dedicated wet-edge-deposit pass took over
    // the rim. Phase 4 must NOT undo that demotion; the rim
    // mechanism is still owned by the deposit pass, the evaporate
    // pass just nudges drying cadence. This locks the coefficient
    // alongside the older lock so a regression shows up here too.
    expect(WET_EVAPORATE_FRAG).toContain('* 0.6')
  })
})
