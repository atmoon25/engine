import { describe, it, expect } from 'vitest'
import { STAMP_VERT, STAMP_FRAG, COMPOSITE_VERT, COMPOSITE_FRAG, PRESENT_VERT, PRESENT_FRAG } from '../src/shaders/sources.js'

describe('shader sources', () => {
  it('all shaders declare GLSL ES 3.00', () => {
    for (const src of [STAMP_VERT, STAMP_FRAG, COMPOSITE_VERT, COMPOSITE_FRAG, PRESENT_VERT, PRESENT_FRAG]) {
      expect(src.startsWith('#version 300 es')).toBe(true)
    }
  })

  it('stamp shader uses an instanced position attribute', () => {
    expect(STAMP_VERT).toContain('a_position')
    expect(STAMP_VERT).toContain('a_size')
  })

  it('stamp fragment shader declares texture uniforms', () => {
    expect(STAMP_FRAG).toContain('u_textureKind')
    expect(STAMP_FRAG).toContain('u_textureScale')
    expect(STAMP_FRAG).toContain('sampler2D u_texture')
  })

  it('stamp fragment shader implements all procedural texture kinds', () => {
    // Kind switch values must stay in sync with textureKindToInt in
    // stamp-program.ts: 1=grain, 2=weave, 3=dots, 4=sampler.
    expect(STAMP_FRAG).toContain('u_textureKind == 1')
    expect(STAMP_FRAG).toContain('u_textureKind == 2')
    expect(STAMP_FRAG).toContain('u_textureKind == 3')
    expect(STAMP_FRAG).toContain('u_textureKind == 4')
    expect(STAMP_FRAG).toContain('grainAlpha')
    expect(STAMP_FRAG).toContain('weaveAlpha')
    expect(STAMP_FRAG).toContain('dotsAlpha')
  })
})
