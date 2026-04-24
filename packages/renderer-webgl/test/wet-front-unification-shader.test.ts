import { describe, it, expect } from 'vitest'
import {
  WET_SEED_FRAG,
  WET_DIFFUSE_FRAG,
  WET_CAPILLARY_FRAG,
} from '../src/shaders/wet-sources.js'

/**
 * Phase 2 — wet-front unification. These assertions lock in the smoothing
 * the watercolor polish pass wants applied consistently across the three
 * transport passes. The earlier binary `step(0.005, mass)` seed and the
 * `wetness < X` hard cutoffs in diffuse / capillary produced a phantom
 * boundary that drifted away from the visible pigment silhouette. The
 * unified smoothstep gate keeps the wet-front envelope aligned with the
 * pigment mass envelope.
 */
describe('wet-front smoothing (Phase 2)', () => {
  it('seed pass uses a smoothstep ramp on the mass delta, not accumulated mass', () => {
    // Previously: `smoothstep(0.002, 0.06, pig.a)`. That was a fullscreen
    // pass over ACCUMULATED mass, so every deposit batch re-wetted every
    // earlier stroke's pigment with the current brush's wetness — drawing
    // stroke 2 on the other side of the canvas visibly changed stroke 1.
    // The fix samples pigmentA (post-deposit) AND u_previousPigment (the
    // pre-batch snapshot) and ramps on `max(pig.a - prev.a, 0)` so only
    // cells that actually received paint this batch get seeded.
    expect(WET_SEED_FRAG).toContain('sampler2D u_previousPigment')
    expect(WET_SEED_FRAG).toContain('max(pig.a - prev.a, 0.0)')
    expect(WET_SEED_FRAG).toContain('smoothstep(0.002, 0.06, delta)')
    // Must not use the old accumulated-mass seed anywhere in control flow.
    expect(WET_SEED_FRAG).not.toContain('smoothstep(0.002, 0.06, pig.a)')
    expect(WET_SEED_FRAG).not.toContain('step(0.005, pig.a)')
  })

  it('diffuse pass gates on a smooth wetness ramp, not a hard cutoff', () => {
    // Previously: `if (wetness < 0.01 || ...)`. The hard cutoff let pigment
    // sit in transition cells without any diffusion, which froze the
    // silhouette at a band that didn't match the K-M composite's edge.
    expect(WET_DIFFUSE_FRAG).toContain('smoothstep(0.002, 0.08, wetness)')
    expect(WET_DIFFUSE_FRAG).toContain('wetGate < 0.001')
    // Must not use the old hard-cutoff in actual code — the literal still
    // appears in comments documenting the previous behaviour, so we look
    // for it specifically inside an `if (...)` expression.
    expect(WET_DIFFUSE_FRAG).not.toMatch(/if\s*\(\s*wetness\s*<\s*0\.01/)
  })

  it('capillary pass gates on the same smooth wetness ramp as diffuse', () => {
    // The three transport passes (seed / diffuse / capillary) must use
    // the SAME gate shape so the wet-front envelope is one coherent
    // surface, not three independent decisions.
    expect(WET_CAPILLARY_FRAG).toContain('smoothstep(0.002, 0.08, wetness)')
    // Same rationale as diffuse: the old cutoff literal can live in a
    // comment, but must not drive control flow in the shader body.
    expect(WET_CAPILLARY_FRAG).not.toMatch(/if\s*\(\s*wetness\s*<\s*0\.005/)
  })

  it('capillary pass scales source terms by the smooth gate, not raw wetness', () => {
    // Using wetGate instead of raw wetness for the capillary + backrun
    // terms keeps the ramp continuous through the boundary and makes the
    // source terms saturate once the paper is reliably wet, rather than
    // a linear ramp that disadvantages thin edges.
    expect(WET_CAPILLARY_FRAG).toContain('u_capillaryGain * wetGate')
    expect(WET_CAPILLARY_FRAG).toContain('u_backrunStrength * wetGate')
  })

  it('diffuse mix factor uses wetGate so the drying transition is continuous', () => {
    expect(WET_DIFFUSE_FRAG).toContain('u_diffuseRate * wetGate')
    expect(WET_DIFFUSE_FRAG).not.toMatch(/u_diffuseRate\s*\*\s*wetness\b/)
  })
})
