import { describe, it, expect } from 'vitest'
import { createWebGLRenderer } from '../src/index.js'
import { LayerTextureStore } from '../src/surfaces/layer-textures.js'
import { layerId, type Layer } from '@drawtopia/engine-core'

type Counters = {
  createdTextures: number
  deletedTextures: number
  createdFramebuffers: number
  deletedFramebuffers: number
}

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
    disable: () => { /* noop */ },
    clearColor: () => { /* noop */ },
    clear: () => { /* noop */ },
  } as unknown as WebGL2RenderingContext
  return { gl, counters }
}

const makeLayer = (id: string): Layer => ({
  id: layerId(id), name: id, kind: 'paint_raster',
  visible: true, locked: false, opacity: 1, blendMode: 'normal',
})

describe('createWebGLRenderer factory', () => {
  it('returns an object satisfying the DrawingRenderer interface shape', () => {
    const r = createWebGLRenderer()
    expect(typeof r.initialize).toBe('function')
    expect(typeof r.dispose).toBe('function')
    expect(typeof r.attachDocument).toBe('function')
    expect(typeof r.resizeDocument).toBe('function')
    expect(typeof r.beginActiveStroke).toBe('function')
    expect(typeof r.drawStamps).toBe('function')
    expect(typeof r.compositeActiveStrokeIntoLayer).toBe('function')
    expect(typeof r.presentScene).toBe('function')
    expect(typeof r.exportFlat).toBe('function')
    expect(typeof r.onContextLost).toBe('function')
    expect(typeof r.onContextRestored).toBe('function')
  })
})

describe('LayerTextureStore — Phase 2 resize contract', () => {
  it('reuses the existing texture when size matches', () => {
    const { gl, counters } = makeGL()
    const store = new LayerTextureStore(gl)
    const layer = makeLayer('L1')
    store.ensure(layer, { width: 64, height: 64 })
    expect(counters.createdTextures).toBe(1)
    // Same size re-ensure must not reallocate.
    store.ensure(layer, { width: 64, height: 64 })
    expect(counters.createdTextures).toBe(1)
  })

  it('reallocates when size changes', () => {
    const { gl, counters } = makeGL()
    const store = new LayerTextureStore(gl)
    const layer = makeLayer('L1')
    store.ensure(layer, { width: 64, height: 64 })
    store.ensure(layer, { width: 128, height: 64 })
    expect(counters.createdTextures).toBe(2)
    expect(counters.deletedTextures).toBe(1)
  })

  it('resizeAll reallocates every entry to the new size', () => {
    const { gl, counters } = makeGL()
    const store = new LayerTextureStore(gl)
    store.ensure(makeLayer('A'), { width: 40, height: 40 })
    store.ensure(makeLayer('B'), { width: 40, height: 40 })
    expect(counters.createdTextures).toBe(2)
    store.resizeAll({ width: 80, height: 20 })
    expect(counters.createdTextures).toBe(4)
    expect(counters.deletedTextures).toBe(2)
  })

  it('resizeAll is a no-op when all entries already match the size', () => {
    const { gl, counters } = makeGL()
    const store = new LayerTextureStore(gl)
    store.ensure(makeLayer('A'), { width: 40, height: 40 })
    const before = counters.createdTextures
    store.resizeAll({ width: 40, height: 40 })
    expect(counters.createdTextures).toBe(before)
  })

  it('disposeAll frees every tracked texture and framebuffer', () => {
    const { gl, counters } = makeGL()
    const store = new LayerTextureStore(gl)
    store.ensure(makeLayer('A'), { width: 10, height: 10 })
    store.ensure(makeLayer('B'), { width: 10, height: 10 })
    store.disposeAll()
    expect(counters.deletedTextures).toBe(2)
    expect(counters.deletedFramebuffers).toBe(2)
  })
})
