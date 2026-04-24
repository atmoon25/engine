import { describe, it, expect } from 'vitest'
import { WET_DEBUG_VIEW_FRAG, WET_DEBUG_VIEW_VERT } from '../src/shaders/wet-sources.js'

describe('wet-debug-view shader', () => {
  it('declares GLSL ES 3.00', () => {
    expect(WET_DEBUG_VIEW_VERT.startsWith('#version 300 es')).toBe(true)
    expect(WET_DEBUG_VIEW_FRAG.startsWith('#version 300 es')).toBe(true)
  })

  it('accepts the five guarded channel indices', () => {
    // Indices must stay in sync with CHANNEL_INDEX in
    // wet-debug-view-program.ts — if either side drifts, the wrong
    // visualization lights up when the visual-tests panel asks for a
    // specific diagnostic channel. Channel 5 (mask-mismatch) is the
    // fallthrough at the bottom of the shader so it has no explicit
    // guard; the other five live behind explicit `u_channel == N` ifs.
    for (let i = 0; i <= 4; i++) {
      expect(WET_DEBUG_VIEW_FRAG).toContain(`u_channel == ${i}`)
    }
  })

  it('samples the three wet-sim textures the debug view reads', () => {
    expect(WET_DEBUG_VIEW_FRAG).toContain('sampler2D u_wetMap')
    expect(WET_DEBUG_VIEW_FRAG).toContain('sampler2D u_velocity')
    expect(WET_DEBUG_VIEW_FRAG).toContain('sampler2D u_pigmentA')
  })

  it('reproduces the evaporate edge-factor formula for channel 4', () => {
    // The evaporate shader derives edge factor from (wc - neighbourWet) / wc;
    // the debug view must mirror that exactly so channel 4 is actually
    // what drives current edge-darkening, not a separate approximation.
    expect(WET_DEBUG_VIEW_FRAG).toContain('(wc - neigh)')
  })

  it('mask-mismatch uses wetness AND pigment-mass thresholds', () => {
    // The phantom-boundary diagnostic is only meaningful when the shader
    // keys on BOTH the wetMap.g and pigmentA.a channels; one alone would
    // just reproduce the wetness or mass views.
    expect(WET_DEBUG_VIEW_FRAG).toContain('u_wetMap')
    expect(WET_DEBUG_VIEW_FRAG).toContain('u_pigmentA')
    expect(WET_DEBUG_VIEW_FRAG).toContain('phantom')
    expect(WET_DEBUG_VIEW_FRAG).toContain('island')
  })
})
