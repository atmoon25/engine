import { describe, expect, it } from 'vitest'
import { SurfaceRegistry } from '../../src/surfaces/surface-registry.js'
import { createSurfaceSampler } from '../../src/surfaces/surface-sampler.js'
import { SURFACE_ID_NONE } from '../../src/types/surface.js'

function makeProceduralSource(w: number, h: number, r: number, g: number, b: number, a: number) {
  const pixels = new Float32Array(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    pixels[i * 4] = r
    pixels[i * 4 + 1] = g
    pixels[i * 4 + 2] = b
    pixels[i * 4 + 3] = a
  }
  return { kind: 'procedural' as const, generator: () => pixels, width: w, height: h }
}

function makeFullPhysicalProcedural(w: number, h: number) {
  // Distinct per-channel values
  const pixels = new Float32Array(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    pixels[i * 4] = 0.3     // height
    pixels[i * 4 + 1] = 0.6 // absorbency
    pixels[i * 4 + 2] = 0.4 // tooth
    pixels[i * 4 + 3] = 0.8 // weave
  }
  return { kind: 'procedural' as const, generator: () => pixels, width: w, height: h }
}

function makeLegacyHeightProcedural(w: number, h: number) {
  // All channels identical
  const pixels = new Float32Array(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    const v = 0.7
    pixels[i * 4] = v
    pixels[i * 4 + 1] = v
    pixels[i * 4 + 2] = v
    pixels[i * 4 + 3] = v
  }
  return { kind: 'procedural' as const, generator: () => pixels, width: w, height: h }
}

/** A 2x2 procedural with asymmetric values so rotation tests are meaningful. */
function makeAsymmetricProcedural(): { kind: 'procedural'; generator: () => Float32Array; width: number; height: number } {
  // pixel 0 (0,0): r=0.1, pixel 1 (1,0): r=0.9
  // pixel 2 (0,1): r=0.2, pixel 3 (1,1): r=0.8
  const pixels = new Float32Array(2 * 2 * 4)
  // (0,0)
  pixels[0] = 0.1; pixels[1] = 0.5; pixels[2] = 0.3; pixels[3] = 0.7
  // (1,0)
  pixels[4] = 0.9; pixels[5] = 0.5; pixels[6] = 0.3; pixels[7] = 0.7
  // (0,1)
  pixels[8] = 0.2; pixels[9] = 0.5; pixels[10] = 0.3; pixels[11] = 0.7
  // (1,1)
  pixels[12] = 0.8; pixels[13] = 0.5; pixels[14] = 0.3; pixels[15] = 0.7
  return { kind: 'procedural', generator: () => pixels, width: 2, height: 2 }
}

function makeNonProceduralSource() {
  const pixels = new Uint8Array(4)
  pixels[0] = 128; pixels[1] = 128; pixels[2] = 128; pixels[3] = 255
  return { kind: 'rgba' as const, pixels, width: 1, height: 1 }
}

describe('SurfaceSampler', () => {
  it('SURFACE_ID_NONE returns sentinel', () => {
    const registry = new SurfaceRegistry()
    const sampler = createSurfaceSampler(registry)
    const result = sampler.sample({ x: 0, y: 0 }, {
      surfaceId: SURFACE_ID_NONE,
      surfaceScale: 1,
      surfaceStrength: 1,
      surfaceRotation: 0,
    })
    expect(result.present).toBe(false)
    expect(result.height).toBe(0.5)
    expect(result.absorbency).toBe(0.5)
    expect(result.tooth).toBe(0)
    expect(result.weave).toBe(0)
    expect(result.encoding).toBe('legacy-height')
  })

  it('unknown id returns sentinel', () => {
    const registry = new SurfaceRegistry()
    const sampler = createSurfaceSampler(registry)
    const result = sampler.sample({ x: 0, y: 0 }, {
      surfaceId: 'nonexistent',
      surfaceScale: 1,
      surfaceStrength: 1,
      surfaceRotation: 0,
    })
    expect(result.present).toBe(false)
  })

  it('full-physical surface returns all four channels', () => {
    const registry = new SurfaceRegistry()
    registry.register('test-full', makeFullPhysicalProcedural(2, 2), 'full-physical')
    const sampler = createSurfaceSampler(registry)
    // Sample center of pixel (0,0) — point (0.5, 0.5) with scale 1 => ux=0.5, uy=0.5 => floor = (0,0)
    const result = sampler.sample({ x: 0.5, y: 0.5 }, {
      surfaceId: 'test-full',
      surfaceScale: 1,
      surfaceStrength: 1,
      surfaceRotation: 0,
    })
    expect(result.present).toBe(true)
    expect(result.height).toBeCloseTo(0.3, 5)
    expect(result.absorbency).toBeCloseTo(0.6, 5)
    expect(result.tooth).toBeCloseTo(0.4, 5)
    expect(result.weave).toBeCloseTo(0.8, 5)
    expect(result.encoding).toBe('full-physical')
  })

  it('legacy-height detected automatically, maps R to height with absorbency/tooth/weave default', () => {
    const registry = new SurfaceRegistry()
    registry.register('test-legacy', makeLegacyHeightProcedural(2, 2))
    const sampler = createSurfaceSampler(registry)
    const result = sampler.sample({ x: 0.5, y: 0.5 }, {
      surfaceId: 'test-legacy',
      surfaceScale: 1,
      surfaceStrength: 1,
      surfaceRotation: 0,
    })
    expect(result.present).toBe(true)
    expect(result.height).toBeCloseTo(0.7, 5)
    expect(result.absorbency).toBe(0.5)
    expect(result.tooth).toBe(0)
    expect(result.weave).toBe(0)
    expect(result.encoding).toBe('legacy-height')
  })

  it('surfaceStrength=0 returns neutral values with present:true', () => {
    const registry = new SurfaceRegistry()
    registry.register('test-str0', makeFullPhysicalProcedural(2, 2), 'full-physical')
    const sampler = createSurfaceSampler(registry)
    const result = sampler.sample({ x: 0.5, y: 0.5 }, {
      surfaceId: 'test-str0',
      surfaceScale: 1,
      surfaceStrength: 0,
      surfaceRotation: 0,
    })
    expect(result.present).toBe(true)
    expect(result.height).toBe(0.5)
    expect(result.absorbency).toBe(0.5)
    expect(result.tooth).toBe(0)
    expect(result.weave).toBe(0)
  })

  it('surfaceStrength=0.5 produces interpolated values', () => {
    const registry = new SurfaceRegistry()
    registry.register('test-half', makeFullPhysicalProcedural(2, 2), 'full-physical')
    const sampler = createSurfaceSampler(registry)
    const result = sampler.sample({ x: 0.5, y: 0.5 }, {
      surfaceId: 'test-half',
      surfaceScale: 1,
      surfaceStrength: 0.5,
      surfaceRotation: 0,
    })
    // height = 0.5 + (0.3 - 0.5)*0.5 = 0.5 + (-0.2)*0.5 = 0.4
    // absorbency = 0.5 + (0.6 - 0.5)*0.5 = 0.55
    // tooth = 0.4 * 0.5 = 0.2
    // weave = 0.8 * 0.5 = 0.4
    expect(result.present).toBe(true)
    expect(result.height).toBeCloseTo(0.4, 5)
    expect(result.absorbency).toBeCloseTo(0.55, 5)
    expect(result.tooth).toBeCloseTo(0.2, 5)
    expect(result.weave).toBeCloseTo(0.4, 5)
  })

  it('rotation changes sampled value (asymmetric data)', () => {
    const registry = new SurfaceRegistry()
    registry.register('test-rot', makeAsymmetricProcedural(), 'full-physical')
    const sampler = createSurfaceSampler(registry)
    // Sample at x=0.5, y=0 with scale 1, no rotation => ux=0.5, uy=0 => pixel (0,0) height=0.1
    const r0 = sampler.sample({ x: 0.5, y: 0 }, {
      surfaceId: 'test-rot',
      surfaceScale: 1,
      surfaceStrength: 1,
      surfaceRotation: 0,
    })
    // With PI/2 rotation: ux = 0.5*cos - 0*sin = 0, uy = 0.5*sin + 0*cos = 0.5 => pixel (0,0) height=0.1
    // Wait, that's the same. Let me think about a point where rotation matters.
    // Sample at x=0.5, y=1.5 with no rotation: ux=0.5, uy=1.5 => wrap to (0.5, 1.5) => floor (0,1) height=0.2
    // With PI/2: ux = 0.5*0 - 1.5*1 = -1.5, wrap => 0.5; uy = 0.5*1 + 1.5*0 = 0.5 => floor (0,0) height=0.1
    // Better: use x=1.5, y=0. With no rotation: ux=1.5, uy=0 => wrap (1.5,0) => floor (1,0) height=0.9
    // With PI/2: ux = 1.5*0 - 0*1 = 0, uy = 1.5*1 + 0*0 = 1.5 => wrap (0,1.5) => floor (0,1) height=0.2
    const a = sampler.sample({ x: 1.5, y: 0 }, {
      surfaceId: 'test-rot',
      surfaceScale: 1,
      surfaceStrength: 1,
      surfaceRotation: 0,
    })
    const b = sampler.sample({ x: 1.5, y: 0 }, {
      surfaceId: 'test-rot',
      surfaceScale: 1,
      surfaceStrength: 1,
      surfaceRotation: Math.PI / 2,
    })
    expect(a.height).not.toBe(b.height)
    // a should hit pixel (1,0) => height 0.9
    // b should hit pixel (0,1) => height 0.2
    expect(a.height).toBeCloseTo(0.9, 5)
    expect(b.height).toBeCloseTo(0.2, 5)
  })

  it('surfaceScale affects where in texture we sample', () => {
    const registry = new SurfaceRegistry()
    registry.register('test-scale', makeAsymmetricProcedural(), 'full-physical')
    const sampler = createSurfaceSampler(registry)
    // point at x=0.75, scale=1 => ux=0.75 => floor 0 => pixel (0,0) height=0.1
    const r1 = sampler.sample({ x: 0.75, y: 0 }, {
      surfaceId: 'test-scale',
      surfaceScale: 1,
      surfaceStrength: 1,
      surfaceRotation: 0,
    })
    // point at x=0.75, scale=2 => ux=1.5 => wrap (1.5,0) => floor 1 => pixel (1,0) height=0.9
    const r2 = sampler.sample({ x: 0.75, y: 0 }, {
      surfaceId: 'test-scale',
      surfaceScale: 2,
      surfaceStrength: 1,
      surfaceRotation: 0,
    })
    expect(r1.height).toBeCloseTo(0.1, 5)
    expect(r2.height).toBeCloseTo(0.9, 5)
  })

  it('two samplers over same registry produce identical outputs', () => {
    const registry = new SurfaceRegistry()
    registry.register('test-det', makeFullPhysicalProcedural(4, 4), 'full-physical')
    const s1 = createSurfaceSampler(registry)
    const s2 = createSurfaceSampler(registry)
    const params = { surfaceId: 'test-det' as const, surfaceScale: 1, surfaceStrength: 1, surfaceRotation: 0 }
    const r1 = s1.sample({ x: 1.5, y: 2.5 }, params)
    const r2 = s2.sample({ x: 1.5, y: 2.5 }, params)
    expect(r1).toEqual(r2)
  })

  it('non-procedural surface returns present:false', () => {
    const registry = new SurfaceRegistry()
    registry.register('test-rgba', makeNonProceduralSource())
    const sampler = createSurfaceSampler(registry)
    const result = sampler.sample({ x: 0, y: 0 }, {
      surfaceId: 'test-rgba',
      surfaceScale: 1,
      surfaceStrength: 1,
      surfaceRotation: 0,
    })
    expect(result.present).toBe(false)
  })
})
