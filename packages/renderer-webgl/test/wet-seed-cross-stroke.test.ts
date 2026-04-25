import { describe, it, expect } from 'vitest'
import { WET_SEED_FRAG } from '../src/shaders/wet-sources.js'

/**
 * Regression: drawing stroke 2 on one side of the canvas used to
 * visibly modify stroke 1 on the other side. Mechanism was the
 * fullscreen wet-seed pass, which read ACCUMULATED pigmentA.a and
 * MAX-blended `seed(accumulated) * current_brush.wetness` into the
 * wetMap — so any prior stroke's pigment footprint got rewetted with
 * the current brush's parameters and resumed diffusing / advecting /
 * depositing as if it were freshly painted.
 *
 * The fix snapshots pigmentA → pigmentB before every deposit batch and
 * has the seed shader ramp on `max(pigmentA.a - previousPigment.a, 0)`.
 * This test locks that invariant at the shader source level so a
 * future refactor can't drop the snapshot or revert to accumulated-
 * mass seeding.
 */
describe('wet-seed cross-stroke isolation', () => {
  it('reads the pre-batch pigmentA snapshot alongside the current pigmentA', () => {
    expect(WET_SEED_FRAG).toContain('sampler2D u_pigmentA')
    expect(WET_SEED_FRAG).toContain('sampler2D u_previousPigment')
  })

  it('clamps the delta to non-negative values so evaporation cannot re-trigger seeding', () => {
    // If `pig.a - prev.a` went negative (e.g. advect displaced pigment
    // out of a texel between the snapshot and the deposit) and we
    // didn't clamp, a smoothstep with negative input would still
    // return 0 — but a future refactor could change the ramp and
    // re-introduce the bug. Pin the clamp.
    expect(WET_SEED_FRAG).toContain('max(pig.a - prev.a, 0.0)')
  })

  it('scales wetness and flow by the delta-based seed, not by accumulated mass', () => {
    expect(WET_SEED_FRAG).toContain('seed * u_flow')
    expect(WET_SEED_FRAG).toContain('seed * u_wetness')
    // The variable actually fed into the seed smoothstep must be the
    // clamped delta, not the raw pig.a. Match the exact expression.
    expect(WET_SEED_FRAG).toContain('smoothstep(0.002, 0.06, delta)')
  })
})
