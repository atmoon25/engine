import type { Layer, LayerId, Size } from '@drawtopia/engine-core'
import { createTexture2D, disposeTexture, type Texture2D } from '../gl/texture.js'
import { GLFramebuffer } from '../gl/framebuffer.js'

type Entry = {
  texture: Texture2D
  framebuffer: GLFramebuffer
  layer: Layer
}

export type LayerTextureStats = {
  readonly count: number
  readonly totalBytes: number
}

export class LayerTextureStore {
  private readonly entries = new Map<LayerId, Entry>()

  constructor(private readonly gl: WebGL2RenderingContext) {}

  stats(): LayerTextureStats {
    let bytes = 0
    for (const entry of this.entries.values()) {
      bytes += entry.texture.width * entry.texture.height * 4
    }
    return { count: this.entries.size, totalBytes: bytes }
  }

  ensure(layer: Layer, size: Size): void {
    const existing = this.entries.get(layer.id)
    if (existing && existing.texture.width === size.width && existing.texture.height === size.height) {
      this.entries.set(layer.id, { ...existing, layer })
      return
    }
    if (existing) {
      existing.framebuffer.dispose()
      disposeTexture(this.gl, existing.texture)
    }
    const texture = createTexture2D(this.gl, size.width, size.height)
    const framebuffer = new GLFramebuffer(this.gl, texture)
    framebuffer.bind()
    this.gl.disable(this.gl.BLEND)
    this.gl.clearColor(0, 0, 0, 0)
    this.gl.clear(this.gl.COLOR_BUFFER_BIT)
    this.entries.set(layer.id, { texture, framebuffer, layer })
  }

  release(id: LayerId): void {
    const entry = this.entries.get(id)
    if (!entry) return
    entry.framebuffer.dispose()
    disposeTexture(this.gl, entry.texture)
    this.entries.delete(id)
  }

  /**
   * Reallocate every tracked layer texture at `size`. Used by the renderer's
   * `resizeDocument` hook. Existing contents are not preserved here — the
   * engine-level resize operation is responsible for any geometric transfer
   * (anchor/fill/crop) before or after this call.
   */
  resizeAll(size: Size): void {
    for (const [id, entry] of this.entries) {
      if (entry.texture.width === size.width && entry.texture.height === size.height) continue
      entry.framebuffer.dispose()
      disposeTexture(this.gl, entry.texture)
      const texture = createTexture2D(this.gl, size.width, size.height)
      const framebuffer = new GLFramebuffer(this.gl, texture)
      framebuffer.bind()
      this.gl.disable(this.gl.BLEND)
      this.gl.clearColor(0, 0, 0, 0)
      this.gl.clear(this.gl.COLOR_BUFFER_BIT)
      this.entries.set(id, { texture, framebuffer, layer: entry.layer })
    }
  }

  get(id: LayerId): Entry | null {
    return this.entries.get(id) ?? null
  }

  bindFramebufferFor(id: LayerId): boolean {
    const entry = this.entries.get(id)
    if (!entry) return false
    entry.framebuffer.bind()
    return true
  }

  forEachInOrder(order: readonly LayerId[], fn: (entry: Entry) => void): void {
    for (const id of order) {
      const entry = this.entries.get(id)
      if (entry) fn(entry)
    }
  }

  disposeAll(): void {
    for (const entry of this.entries.values()) {
      entry.framebuffer.dispose()
      disposeTexture(this.gl, entry.texture)
    }
    this.entries.clear()
  }
}
