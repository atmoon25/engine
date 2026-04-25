import { describe, it, expect } from 'vitest'
import {
  WET_EDGE_DEPOSIT_FRAG,
  WET_EDGE_DEPOSIT_VERT,
  WET_EVAPORATE_FRAG,
} from '../src/shaders/wet-sources.js'

/**
 * Phase 3 — front-coupled pigment deposition. The previous rim mechanism
 * lived inside the evaporate pass as a drying-rate bias, so the rim was
 * only visible via the indirect path (higher edgeDarkening ⇒ faster
 * drying ⇒ less diffusion ⇒ mass stays sharp). That broke the rule the
 * polish plan cares about: rim placement must track visible pigment
 * silhouette, not a wetMap gradient.
 *
 * These tests lock in:
 *   1. The new pass exists and does what it says (mass accumulation at
 *      receding fronts).
 *   2. The evaporate pass's edgeBoost is cut down to a secondary effect
 *      (§3.1 of the plan) so the two mechanisms don't double up.
 */
describe('wet-edge-deposit pass (Phase 3)', () => {
  it('declares GLSL ES 3.00 for both stages', () => {
    expect(WET_EDGE_DEPOSIT_VERT.startsWith('#version 300 es')).toBe(true)
    expect(WET_EDGE_DEPOSIT_FRAG.startsWith('#version 300 es')).toBe(true)
  })

  it('takes pigmentA and wetMap as inputs and writes mass-scaled output', () => {
    expect(WET_EDGE_DEPOSIT_FRAG).toContain('sampler2D u_pigmentA')
    expect(WET_EDGE_DEPOSIT_FRAG).toContain('sampler2D u_wetMap')
    // Must scale both K·c and c by the same factor so K_eff stays the
    // pigment's own; only thickness (mass) rises and the K-M
    // compositor reads that as a deeper rim.
    expect(WET_EDGE_DEPOSIT_FRAG).toContain('pig.rgb * factor')
    expect(WET_EDGE_DEPOSIT_FRAG).toContain('pig.a * factor')
  })

  it('gates on wetness-gradient magnitude, not wetness itself', () => {
    // The rim fires at receding fronts where gradMag spikes, not just
    // "where the cell is wet". This keeps the deposition band aligned
    // with the visible silhouette rather than the full wet footprint.
    expect(WET_EDGE_DEPOSIT_FRAG).toContain('length(gradWet)')
    expect(WET_EDGE_DEPOSIT_FRAG).toContain('smoothstep')
  })

  it('exposes the three tunables the plan mentions', () => {
    // edgeDarkening (intensity alias) · rimWidth (gradient band) ·
    // rimIntensity (per-tick scale).
    expect(WET_EDGE_DEPOSIT_FRAG).toContain('u_edgeDarkening')
    expect(WET_EDGE_DEPOSIT_FRAG).toContain('u_rimWidth')
    expect(WET_EDGE_DEPOSIT_FRAG).toContain('u_rimIntensity')
  })

  it('caps the per-pass boost via a rimIntensity-scaled ceiling', () => {
    // Without the cap, a 1-texel band gets exponentially darker as the
    // pass re-applies across ticks — the mask-mismatch diagnostic
    // would then light up with an island that has no wet support.
    // rimIntensity scales the cap directly so the user-facing knob
    // means "rim ceiling" rather than "an extra multiplier the cap
    // ignores". Baseline is 0.10 (= +10 percent peak per tick).
    expect(WET_EDGE_DEPOSIT_FRAG).toContain('0.10 * max(u_rimIntensity, 0.0)')
    expect(WET_EDGE_DEPOSIT_FRAG).toContain('min(boost, maxBoost)')
    // Old hardcoded 0.25 cap must be gone.
    expect(WET_EDGE_DEPOSIT_FRAG).not.toContain('min(boost, 0.25)')
  })
})

describe('evaporate edge boost is demoted (Phase 3 §3.1)', () => {
  it('evaporate shader keeps an edge factor but uses a smaller coefficient', () => {
    // Previously: `edgeBoost = 1 + edgeFactor * edgeDarkening * 2.0`.
    // The 2.0 coefficient carried the whole rim look — not acceptable
    // now that the dedicated deposit pass fires in parallel.
    expect(WET_EVAPORATE_FRAG).toContain('edgeBoost')
    expect(WET_EVAPORATE_FRAG).not.toMatch(/edgeFactor[^;]*u_edgeDarkening[^;]*\*\s*2\.0/)
    // The new coefficient is 0.6 — still nonzero so edgeDarkening still
    // has a say in drying cadence, but subordinate to the deposit pass.
    expect(WET_EVAPORATE_FRAG).toContain('* 0.6')
  })
})
