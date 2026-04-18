import { describe, it, expect } from 'vitest'
import { ScratchPool } from '../src/surfaces/scratch-pool.js'

type Counters = {
  createdTextures: number
  deletedTextures: number
  createdFramebuffers: number
  deletedFramebuffers: number
}

// Minimal WebGL2 mock: records created textures & framebuffers and supports
// the exact calls ScratchPool goes through. Anything else no-ops.
const makeGL = (): { gl: WebGL2RenderingContext; counters: Counters } => {
  const counters: Counters = {
    createdTextures: 0, deletedTextures: 0,
    createdFramebuffers: 0, deletedFramebuffers: 0,
  }
  let textureId = 0
  let framebufferId = 0
  const constants = {
    TEXTURE_2D: 1, RGBA8: 2, RGBA: 3, UNSIGNED_BYTE: 4,
    TEXTURE_MIN_FILTER: 5, TEXTURE_MAG_FILTER: 6,
    TEXTURE_WRAP_S: 7, TEXTURE_WRAP_T: 8,
    LINEAR: 9, CLAMP_TO_EDGE: 10, REPEAT: 11,
    FRAMEBUFFER: 12, COLOR_ATTACHMENT0: 13, FRAMEBUFFER_COMPLETE: 14,
    COLOR_BUFFER_BIT: 15, BLEND: 16,
  }
  const gl = {
    ...constants,
    createTexture: () => { counters.createdTextures++; return { id: ++textureId } as unknown as WebGLTexture },
    deleteTexture: () => { counters.deletedTextures++ },
    bindTexture: () => { /* noop */ },
    texImage2D: () => { /* noop */ },
    texParameteri: () => { /* noop */ },
    createFramebuffer: () => { counters.createdFramebuffers++; return { id: ++framebufferId } as unknown as WebGLFramebuffer },
    deleteFramebuffer: () => { counters.deletedFramebuffers++ },
    bindFramebuffer: () => { /* noop */ },
    framebufferTexture2D: () => { /* noop */ },
    checkFramebufferStatus: () => constants.FRAMEBUFFER_COMPLETE,
    viewport: () => { /* noop */ },
  } as unknown as WebGL2RenderingContext
  return { gl, counters }
}

describe('ScratchPool', () => {
  it('reuses a released slot of the same size instead of allocating again', () => {
    const { gl, counters } = makeGL()
    const pool = new ScratchPool(gl)
    const a = pool.acquire({ width: 100, height: 100 })
    expect(counters.createdTextures).toBe(1)
    a.release()
    const b = pool.acquire({ width: 100, height: 100 })
    expect(counters.createdTextures).toBe(1) // reused!
    b.release()
  })

  it('allocates separate slots for concurrent acquisitions', () => {
    const { gl, counters } = makeGL()
    const pool = new ScratchPool(gl)
    const a = pool.acquire({ width: 50, height: 50 })
    const b = pool.acquire({ width: 50, height: 50 })
    expect(counters.createdTextures).toBe(2)
    a.release()
    b.release()
  })

  it('allocates new slot for a different size', () => {
    const { gl, counters } = makeGL()
    const pool = new ScratchPool(gl)
    const a = pool.acquire({ width: 100, height: 100 })
    a.release()
    const b = pool.acquire({ width: 200, height: 200 })
    expect(counters.createdTextures).toBe(2)
    b.release()
  })

  it('evicts idle slots beyond the cap when many slots are released', () => {
    const { gl, counters } = makeGL()
    const pool = new ScratchPool(gl)
    const handles = []
    for (let i = 0; i < 10; i++) handles.push(pool.acquire({ width: 128, height: 128 }))
    expect(counters.createdTextures).toBe(10)
    for (const h of handles) h.release()
    const s = pool.stats()
    expect(s.slotCount).toBeLessThanOrEqual(4)
    expect(counters.deletedTextures).toBeGreaterThanOrEqual(6)
  })

  it('stats tracks in-use and idle slots', () => {
    const { gl } = makeGL()
    const pool = new ScratchPool(gl)
    const a = pool.acquire({ width: 10, height: 10 })
    const b = pool.acquire({ width: 10, height: 10 })
    let s = pool.stats()
    expect(s.slotCount).toBe(2)
    expect(s.inUseCount).toBe(2)
    a.release()
    s = pool.stats()
    expect(s.inUseCount).toBe(1)
    b.release()
    s = pool.stats()
    expect(s.inUseCount).toBe(0)
    expect(s.totalBytes).toBeGreaterThan(0)
  })

  it('dispose releases all slots', () => {
    const { gl, counters } = makeGL()
    const pool = new ScratchPool(gl)
    const a = pool.acquire({ width: 10, height: 10 })
    a.release()
    pool.dispose()
    expect(counters.deletedTextures).toBe(1)
    expect(counters.deletedFramebuffers).toBe(1)
    expect(pool.stats().slotCount).toBe(0)
  })
})
