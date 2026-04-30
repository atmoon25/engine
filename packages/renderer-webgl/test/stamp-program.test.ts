import { describe, it, expect } from 'vitest'
import { STAMP_VERT, STAMP_FRAG, COMPOSITE_VERT, COMPOSITE_FRAG, PRESENT_VERT, PRESENT_FRAG } from '../src/shaders/sources.js'
import { _textureMappingToIntForTest } from '../src/programs/stamp-program.js'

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
    // stamp-program.ts: 1..11=built-in procedural kinds, 12=sampler.
    expect(STAMP_FRAG).toContain('u_textureKind >= 1 && u_textureKind <= 11')
    expect(STAMP_FRAG).toContain('u_textureKind == 12')
    expect(STAMP_FRAG).toContain('proceduralTextureAlpha')
    expect(STAMP_FRAG).toContain('kind == 1')
    expect(STAMP_FRAG).toContain('kind == 6')
    expect(STAMP_FRAG).toContain('kind == 11')
  })

  it('stamp fragment shader implements non-default shape kinds', () => {
    // Shape enum must stay in sync with shapeKindToInt in stamp-program.ts.
    // 0=soft-circle (default, no branch), 1=circle, 2=rectangle, 3=ring,
    // 4=custom (samples u_shapeAsset with u_shapeAssetReady == 1).
    expect(STAMP_FRAG).toContain('u_shapeKind')
    expect(STAMP_FRAG).toContain('u_shapeKind == 1')
    expect(STAMP_FRAG).toContain('u_shapeKind == 2')
    expect(STAMP_FRAG).toContain('u_shapeKind == 3')
    expect(STAMP_FRAG).toContain('u_shapeKind == 4')
    expect(STAMP_FRAG).toContain('u_shapeAsset')
    expect(STAMP_FRAG).toContain('u_shapeAssetReady')
  })

  it('stamp shaders wire the texture mapping path', () => {
    // Mapping enum stays in sync with textureMappingToInt in stamp-program.ts:
    // 0 per-stamp (default), 1 per-stroke, 2 rolling/document. Per-stroke
    // needs the stroke seed varying; rolling needs the doc-pos varying.
    expect(STAMP_VERT).toContain('a_texStrokeSeed')
    expect(STAMP_VERT).toContain('v_docPos')
    expect(STAMP_FRAG).toContain('u_textureMapping')
    expect(STAMP_FRAG).toContain('u_textureMapping == 1')
    expect(STAMP_FRAG).toContain('u_textureMapping == 2')
    expect(STAMP_FRAG).toContain('v_texStrokeSeed')
    expect(STAMP_FRAG).toContain('v_docPos')
  })

  it('document mapping aliases to the rolling shader enum (canvas-fixed)', () => {
    // Regression: `'document'` previously fell through the
    // textureMappingToInt switch to per-stamp (0), so picking
    // "Document (scratch-off)" in the demo silently rendered as
    // per-stamp. The shader's rolling enum (2) already samples in
    // document space (`v_docPos × scale / ROLLING_PITCH_PX`), which
    // is exactly the scratch-off feel — so document and rolling are
    // semantic aliases for the same shader path.
    expect(_textureMappingToIntForTest('document')).toBe(2)
    expect(_textureMappingToIntForTest('rolling')).toBe(2)
    expect(_textureMappingToIntForTest('per-stroke')).toBe(1)
    expect(_textureMappingToIntForTest('per-stamp')).toBe(0)
    expect(_textureMappingToIntForTest(undefined)).toBe(0)
  })

  it('samples procedural texture kinds through the mapping-aware UV helper', () => {
    expect(STAMP_FRAG).toContain('return v_docPos / (ROLLING_PITCH_PX * scale);')
    expect(STAMP_FRAG).toContain('alpha *= proceduralTextureAlpha(u_textureKind, patternUv())')
    expect(STAMP_FRAG).toContain('float coarse = fbm2(uv * 0.85);')
  })
})
