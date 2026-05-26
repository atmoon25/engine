import { describe, expect, it } from 'vitest'
import { SurfaceRegistry, detectSurfaceEncoding } from '../../src/surfaces/surface-registry.js'

describe('SurfaceRegistry', () => {
  it('register() with rgba source returns registration with correct id and encoding detection', () => {
    const registry = new SurfaceRegistry()
    const pixels = new Uint8Array([
      255, 128, 64, 255,
      255, 128, 64, 255,
      255, 128, 64, 255,
      255, 128, 64, 255,
    ])
    const reg = registry.register('surf1', { kind: 'rgba', width: 2, height: 2, pixels })
    expect(reg.id).toBe('surf1')
    expect(reg.width).toBe(2)
    expect(reg.height).toBe(2)
    expect(reg.procedural).toBe(false)
    expect(reg.encoding).toBe('full-physical')
  })

  it('register() with procedural source generates pixel data and caches it', () => {
    const registry = new SurfaceRegistry()
    const reg = registry.register('proc1', {
      kind: 'procedural',
      width: 4,
      height: 4,
      generator: (w, h, _seed) => {
        const arr = new Float32Array(w * h * 4)
        for (let i = 0; i < arr.length; i++) arr[i] = 0.5
        return arr
      },
    })
    expect(reg.id).toBe('proc1')
    expect(reg.procedural).toBe(true)
    expect(reg.width).toBe(4)
    expect(reg.height).toBe(4)

    const data = registry.getProceduralData('proc1')
    expect(data).not.toBeNull()
    expect(data!.length).toBe(4 * 4 * 4)
  })

  it('register() with procedural source where all 4 channels are identical gets legacy-height encoding', () => {
    const registry = new SurfaceRegistry()
    const reg = registry.register('proc2', {
      kind: 'procedural',
      width: 4,
      height: 4,
      generator: (w, h, _seed) => {
        const arr = new Float32Array(w * h * 4)
        for (let i = 0; i < arr.length; i++) arr[i] = 0.3
        return arr
      },
    })
    expect(reg.encoding).toBe('legacy-height')
  })

  it('register() with rgba where channels differ gets full-physical encoding', () => {
    const registry = new SurfaceRegistry()
    const pixels = new Uint8Array([
      255, 0, 0, 255,
      0, 255, 0, 255,
      0, 0, 255, 255,
      255, 255, 0, 255,
    ])
    const reg = registry.register('surf2', { kind: 'rgba', width: 2, height: 2, pixels })
    expect(reg.encoding).toBe('full-physical')
  })

  it('has() returns true/false correctly', () => {
    const registry = new SurfaceRegistry()
    expect(registry.has('missing')).toBe(false)
    registry.register('exists', {
      kind: 'procedural',
      width: 2,
      height: 2,
      generator: (w, h, _seed) => new Float32Array(w * h * 4),
    })
    expect(registry.has('exists')).toBe(true)
  })

  it('get() returns registration or null', () => {
    const registry = new SurfaceRegistry()
    expect(registry.get('missing')).toBeNull()
    registry.register('exists', {
      kind: 'procedural',
      width: 2,
      height: 2,
      generator: (w, h, _seed) => new Float32Array(w * h * 4),
    })
    expect(registry.get('exists')?.id).toBe('exists')
  })

  it('release() removes surface', () => {
    const registry = new SurfaceRegistry()
    registry.register('to-remove', {
      kind: 'procedural',
      width: 2,
      height: 2,
      generator: (w, h, _seed) => new Float32Array(w * h * 4),
    })
    expect(registry.has('to-remove')).toBe(true)
    registry.release('to-remove')
    expect(registry.has('to-remove')).toBe(false)
    expect(registry.get('to-remove')).toBeNull()
    expect(registry.getProceduralData('to-remove')).toBeNull()
  })

  it('clear() removes all surfaces', () => {
    const registry = new SurfaceRegistry()
    registry.register('a', {
      kind: 'procedural',
      width: 2,
      height: 2,
      generator: (w, h, _seed) => new Float32Array(w * h * 4),
    })
    registry.register('b', {
      kind: 'procedural',
      width: 2,
      height: 2,
      generator: (w, h, _seed) => new Float32Array(w * h * 4),
    })
    registry.clear()
    expect(registry.has('a')).toBe(false)
    expect(registry.has('b')).toBe(false)
    expect(registry.ids.size).toBe(0)
  })

  it('getProceduralData() returns data for procedural, null for rgba', () => {
    const registry = new SurfaceRegistry()
    registry.register('proc', {
      kind: 'procedural',
      width: 2,
      height: 2,
      generator: (w, h, _seed) => new Float32Array(w * h * 4),
    })
    registry.register('img', {
      kind: 'rgba',
      width: 2,
      height: 2,
      pixels: new Uint8Array(2 * 2 * 4),
    })
    expect(registry.getProceduralData('proc')).not.toBeNull()
    expect(registry.getProceduralData('img')).toBeNull()
  })

  it('ids set stays in sync with register/release', () => {
    const registry = new SurfaceRegistry()
    expect(registry.ids.size).toBe(0)
    registry.register('x', {
      kind: 'procedural',
      width: 2,
      height: 2,
      generator: (w, h, _seed) => new Float32Array(w * h * 4),
    })
    expect(registry.ids.size).toBe(1)
    expect(registry.ids.has('x')).toBe(true)
    registry.release('x')
    expect(registry.ids.size).toBe(0)
  })

  it('register same id twice overwrites', () => {
    const registry = new SurfaceRegistry()
    registry.register('same', {
      kind: 'procedural',
      width: 2,
      height: 2,
      generator: (w, h, _seed) => new Float32Array(w * h * 4),
    })
    const second = registry.register('same', {
      kind: 'rgba',
      width: 4,
      height: 4,
      pixels: new Uint8Array(4 * 4 * 4),
    })
    expect(second.width).toBe(4)
    expect(second.procedural).toBe(false)
    expect(registry.getProceduralData('same')).toBeNull()
  })
})

describe('detectSurfaceEncoding', () => {
  it('returns legacy-height for uniform channels', () => {
    const pixels = new Float32Array(4 * 4 * 4)
    for (let i = 0; i < pixels.length; i++) pixels[i] = 0.5
    expect(detectSurfaceEncoding(pixels, 4, 4)).toBe('legacy-height')
  })

  it('returns full-physical when channels differ', () => {
    const pixels = new Float32Array(4 * 4 * 4)
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = 0.1
      pixels[i + 1] = 0.5
      pixels[i + 2] = 0.9
      pixels[i + 3] = 1.0
    }
    expect(detectSurfaceEncoding(pixels, 4, 4)).toBe('full-physical')
  })

  it('returns legacy-height for empty dimensions', () => {
    const pixels = new Float32Array(0)
    expect(detectSurfaceEncoding(pixels, 0, 0)).toBe('legacy-height')
  })
})
