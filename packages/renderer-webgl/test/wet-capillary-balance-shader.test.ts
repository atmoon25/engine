import { describe, it, expect } from 'vitest'
import { WET_CAPILLARY_FRAG } from '../src/shaders/wet-sources.js'

/**
 * Phase 4 — rebalance capillary / backrun. Previously the capillary pass
 * built `vNext` from damping + capillary (paper-gradient) + backrun
 * (inward at drying edge). Both horizontal terms plus the capillary gate
 * biased common presets toward center-pooling (pigment migrated inward).
 * The new outward water-spread term sources motion from the standing-
 * water gradient so interior → edge motion is a first-class part of the
 * physics, not just a side effect of diffusion.
 */
describe('capillary balance (Phase 4)', () => {
  it('samples the standing-water (R) channel, not just paper-moisture (G)', () => {
    // Standing water (wetMap.r) is what drives the outward term;
    // previously the shader only sampled `.g`. Accessing `.r` is a
    // minimal proxy for "the new outward source is wired".
    expect(WET_CAPILLARY_FRAG).toMatch(/u_wetMap,\s*v_uv[^.]*\)\.r/)
  })

  it('computes an outward term that negates the water gradient', () => {
    // Physical intent: interior pools water, edge receives it. The
    // negative sign on gradWater is how the shader flips "toward
    // high-water" into "away from high-water".
    expect(WET_CAPILLARY_FRAG).toContain('-gradWater')
    expect(WET_CAPILLARY_FRAG).toContain('vec2 outward')
  })

  it('adds the outward term into vNext alongside backrun', () => {
    // If outward never lands on vNext, the term is dead code. Make
    // the signed addition explicit so a future refactor can't drop it
    // silently.
    expect(WET_CAPILLARY_FRAG).toMatch(/capillary\s*\+\s*backrun\s*\+\s*outward/)
  })

  it('outward coefficient is a fraction of backrunStrength (shares the budget)', () => {
    // Shared budget avoids doubling the per-tick pigment velocity.
    // Using `u_backrunStrength * 0.5` ties the outward push to the
    // same user-facing slider so high-bloom brushes also spread.
    expect(WET_CAPILLARY_FRAG).toContain('u_backrunStrength * 0.5')
  })
})
