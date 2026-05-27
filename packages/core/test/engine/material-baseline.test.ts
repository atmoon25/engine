import { describe, it, expect } from 'vitest'
import { SurfaceRegistry } from '../../src/surfaces/surface-registry.js'
import { SURFACE_ID_NONE } from '../../src/types/surface.js'
import type { SurfaceSource } from '../../src/types/surface.js'
import type { BrushTextureSource } from '../../src/types/renderer.js'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'

// ---------------------------------------------------------------------------
// Step 1 — SurfaceRegistry guardrail tests
// ---------------------------------------------------------------------------

describe('SurfaceRegistry guardrails', () => {
  it('SurfaceRegistry detects full-physical encoding when RGBA channels differ', () => {
    const registry = new SurfaceRegistry()
    // 2x2 = 4 pixels, channels differ per pixel
    const pixels = new Uint8Array(16)
    // Pixel 0: R=64, G=128, B=192, A=255
    pixels[0] = 64; pixels[1] = 128; pixels[2] = 192; pixels[3] = 255
    // Pixel 1: R=32, G=96, B=160, A=224
    pixels[4] = 32; pixels[5] = 96; pixels[6] = 160; pixels[7] = 224
    // Pixel 2: R=16, G=48, B=80, A=112
    pixels[8] = 16; pixels[9] = 48; pixels[10] = 80; pixels[11] = 112
    // Pixel 3: R=8, G=24, B=40, A=56
    pixels[12] = 8; pixels[13] = 24; pixels[14] = 40; pixels[15] = 56

    const source: SurfaceSource = { kind: 'rgba', width: 2, height: 2, pixels }
    const result = registry.register('test-surface', source)
    expect(result.encoding).toBe('full-physical')
  })

  it('SurfaceRegistry detects legacy-height encoding when all four channels are identical', () => {
    const registry = new SurfaceRegistry()
    // 2x2 = 4 pixels, every channel = 128
    const pixels = new Uint8Array(16).fill(128)

    const source: SurfaceSource = { kind: 'rgba', width: 2, height: 2, pixels }
    const result = registry.register('test-legacy', source)
    expect(result.encoding).toBe('legacy-height')
  })

  it('SurfaceRegistry procedural registration caches and releases data', () => {
    const registry = new SurfaceRegistry()

    const generator = (w: number, h: number, _seed: number): Float32Array => {
      const out = new Float32Array(w * h * 4)
      // Fill with differing values so encoding is full-physical
      for (let i = 0; i < out.length; i++) {
        out[i] = (i % 4) * 0.25 // R=0, G=0.25, B=0.5, A=0.75 repeating
      }
      return out
    }

    const source: SurfaceSource = {
      kind: 'procedural',
      generator,
      width: 4,
      height: 4,
    }

    const result = registry.register('proc-surf', source)
    expect(result.procedural).toBe(true)
    expect(registry.ids.size).toBe(1)

    const data = registry.getProceduralData('proc-surf')
    expect(data).not.toBeNull()
    expect(data).toBeInstanceOf(Float32Array)
    expect(data!.length).toBe(64) // 4 * 4 * 4

    registry.release('proc-surf')
    expect(registry.getProceduralData('proc-surf')).toBeNull()
    expect(registry.ids.size).toBe(0)
  })

  it('SURFACE_ID_NONE is exported as "none"', () => {
    expect(SURFACE_ID_NONE).toBe('none')
  })
})

// ---------------------------------------------------------------------------
// Step 2 — Engine API guardrail tests
// ---------------------------------------------------------------------------

describe('Engine surface/paper API guardrails', () => {
  it("engine.registerPaperTexture('none', source) returns ok === false and error.code === 'invalid_argument'", () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })

    const pixels = new Uint8Array(16).fill(128)
    const source: BrushTextureSource = { kind: 'rgba', width: 2, height: 2, pixels }

    const result = engine.registerPaperTexture('none', source)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('invalid_argument')
    }
  })

  it('engine.registerSurface("surface-a", proceduralSource) returns ok === true and getSurfaceInfo shows procedural === true', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })

    const generator = (w: number, h: number, _seed: number): Float32Array => {
      return new Float32Array(w * h * 4)
    }

    const source: SurfaceSource = {
      kind: 'procedural',
      generator,
      width: 4,
      height: 4,
    }

    const result = engine.registerSurface('surface-a', source)
    expect(result.ok).toBe(true)

    const info = engine.getSurfaceInfo('surface-a')
    expect(info).not.toBeNull()
    expect(info!.procedural).toBe(true)
    expect(info!.id).toBe('surface-a')
  })

  it('engine.releaseSurface("surface-a") makes getSurfaceInfo return null', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })

    const generator = (w: number, h: number, _seed: number): Float32Array => {
      return new Float32Array(w * h * 4)
    }

    const source: SurfaceSource = {
      kind: 'procedural',
      generator,
      width: 4,
      height: 4,
    }

    const regResult = engine.registerSurface('surface-a', source)
    expect(regResult.ok).toBe(true)

    const releaseResult = engine.releaseSurface('surface-a')
    expect(releaseResult.ok).toBe(true)

    const info = engine.getSurfaceInfo('surface-a')
    expect(info).toBeNull()
  })
})
