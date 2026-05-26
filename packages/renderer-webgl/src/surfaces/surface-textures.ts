import type { SurfaceSource } from '@drawtopia/engine-core'
import { createTexture2D, createTextureFromBitmap, disposeTexture, type Texture2D } from '../gl/texture.js'

export type SurfaceTextureStats = {
  readonly count: number
  readonly totalBytes: number
}

/**
 * GPU-side store for surface/substrate textures received from the engine.
 *
 * The engine converts procedural surface sources to RGBA Uint8Array before
 * uploading — this store only handles bitmap-like sources. The engine-side
 * SurfaceRegistry handles procedural generation; this store just uploads
 * the expanded RGBA to GPU memory.
 */
export class SurfaceTextureStore {
  private readonly textures = new Map<string, Texture2D>()

  constructor(private readonly gl: WebGL2RenderingContext) {}

  stats(): SurfaceTextureStats {
    let bytes = 0
    for (const tex of this.textures.values()) bytes += tex.width * tex.height * 4
    return { count: this.textures.size, totalBytes: bytes }
  }

  register(surfaceId: string, source: SurfaceSource): void {
    this.release(surfaceId)
    const tex = this.upload(source)
    this.textures.set(surfaceId, tex)
  }

  release(surfaceId: string): void {
    const tex = this.textures.get(surfaceId)
    if (!tex) return
    disposeTexture(this.gl, tex)
    this.textures.delete(surfaceId)
  }

  get(surfaceId: string): Texture2D | null {
    return this.textures.get(surfaceId) ?? null
  }

  disposeAll(): void {
    for (const tex of this.textures.values()) disposeTexture(this.gl, tex)
    this.textures.clear()
  }

  private upload(source: SurfaceSource): Texture2D {
    switch (source.kind) {
      case 'rgba':
        return createTexture2D(this.gl, source.width, source.height, source.pixels, 'repeat')
      case 'image-bitmap':
        return createTextureFromBitmap(this.gl, source.bitmap)
      case 'image-data':
        return createTextureFromBitmap(this.gl, source.data)
      case 'procedural': {
        // The engine should have expanded procedural sources to rgba before
        // reaching the GPU store. Defensive: generate on the spot.
        const pixels = source.generator(source.width, source.height, 0)
        const rgba = new Uint8Array(pixels.length)
        for (let i = 0; i < pixels.length; i++) {
          rgba[i] = Math.max(0, Math.min(255, Math.round(pixels[i]! * 255)))
        }
        return createTexture2D(this.gl, source.width, source.height, rgba, 'repeat')
      }
    }
  }
}
