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
    // Must scale both K·c and c by the same effective factor so K_eff
    // stays the pigment's own; only thickness (mass) rises and the K-M
    // compositor reads that as a deeper rim. effFactor = newAlpha /
    // pig.a is the alpha boost ratio after the MAX_MASS cap, applied
    // identically to rgb so the K invariant is preserved even when the
    // raw factor would have blown past fp16 range.
    expect(WET_EDGE_DEPOSIT_FRAG).toContain('pig.rgb * effFactor')
    expect(WET_EDGE_DEPOSIT_FRAG).toMatch(/effFactor\s*=\s*newAlpha\s*\/\s*pig\.a/)
  })

  it('caps accumulated mass to stay inside fp16 range', () => {
    // pigmentA is RGBA16F; without this cap, large brush + many drying
    // ticks let pig.a overflow to Inf while pig.rgb stays finite for
    // K<1 colours, collapsing K = rgb/a to 0 and rendering pure white
    // through the K-M compositor (which then bakes into substrate and
    // propagates via rewetting). MAX_MASS = 32 leaves visual headroom
    // since outA = 1 - exp(-mass·0.7) saturates well below this.
    expect(WET_EDGE_DEPOSIT_FRAG).toContain('MAX_MASS')
    expect(WET_EDGE_DEPOSIT_FRAG).toMatch(/min\(\s*pig\.a\s*\*\s*factor\s*\+\s*granDeposit\s*,\s*MAX_MASS\s*\)/)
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

  it('caps the per-pass rim boost via a rimIntensity-scaled ceiling', () => {
    // Without the cap, a 1-texel band gets exponentially darker as the
    // pass re-applies across ticks — the mask-mismatch diagnostic
    // would then light up with an island that has no wet support.
    // rimIntensity scales the cap directly so the user-facing knob
    // means "rim ceiling" rather than "an extra multiplier the cap
    // ignores". Baseline is 0.10 (= +10 percent peak per tick).
    expect(WET_EDGE_DEPOSIT_FRAG).toContain('0.10 * max(u_rimIntensity, 0.0)')
    expect(WET_EDGE_DEPOSIT_FRAG).toContain('min(rimBoost, maxBoost)')
    // Old hardcoded 0.25 cap must be gone.
    expect(WET_EDGE_DEPOSIT_FRAG).not.toContain('min(boost, 0.25)')
  })

  it('rim is gated on wet-on-dry transitions, not wet-on-wet', () => {
    // A wetness gradient can exist between two actively-wet regions
    // (a stroke doubling back into its own wet area, two overlapping
    // stamps at different wetness levels). Physically no rim forms
    // there — there's no drying boundary, just adjacent pools. Require
    // at least one neighbour to be near-dry paper so the rim only
    // fires at genuine wet→dry transitions.
    expect(WET_EDGE_DEPOSIT_FRAG).toMatch(/minNeighborWet\s*=\s*min\(min\(wL,\s*wR\),\s*min\(wU,\s*wD\)\)/)
    expect(WET_EDGE_DEPOSIT_FRAG).toMatch(/wetOnDryGate\s*=\s*1\.0\s*-\s*smoothstep\(\s*0\.02\s*,\s*0\.10\s*,\s*minNeighborWet\s*\)/)
    // The gate must be folded into rimBoost, alongside rimCurve and
    // stillWet, so all three constraints have to be satisfied for
    // the rim to deposit.
    expect(WET_EDGE_DEPOSIT_FRAG).toContain('rimCurve * stillWet * wetOnDryGate')
  })

  it('granulation is additive, not multiplicative', () => {
    // Granulation has no wetness-gradient gate (paper texture reads
    // through the entire wet body, not just the receding front), so
    // when it was folded into rimBoost as `boost += trough * ... `
    // the multiplicative per-tick factor compounded across the full
    // drying window and saturated any wash to alpha=1 regardless of
    // opacity / dilution / pigment-load. Switching granulation to an
    // additive deposit keeps the trough texture readout while
    // bounding total contribution by per-tick rate × drying-window
    // length. Lock that in here so a future refactor doesn't quietly
    // re-introduce multiplicative granulation.
    expect(WET_EDGE_DEPOSIT_FRAG).toMatch(/granDeposit\s*=\s*trough\s*\*\s*stillWet/)
    // The granulation block must NOT add into the rim's multiplicative
    // boost — that was the bug.
    expect(WET_EDGE_DEPOSIT_FRAG).not.toMatch(/boost\s*\+=\s*trough/)
    expect(WET_EDGE_DEPOSIT_FRAG).not.toMatch(/rimBoost\s*\+=\s*trough/)
    // Final mass update folds in granDeposit additively, after the
    // rim multiplier has been applied and capped.
    expect(WET_EDGE_DEPOSIT_FRAG).toContain('pig.a * factor + granDeposit')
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
