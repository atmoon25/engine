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
    expect(STAMP_FRAG).toContain('u_useTexture')
    expect(STAMP_FRAG).toContain('u_textureScale')
    expect(STAMP_FRAG).toContain('sampler2D u_texture')
  })
})
