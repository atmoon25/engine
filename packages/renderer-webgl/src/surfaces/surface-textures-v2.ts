import { createTexture2D, disposeTexture, type Texture2D } from '../gl/texture.js'
import type { BrushTextureSource } from '@drawtopia/engine-core'

/**
 * Phase 4 — dedicated WebGL texture store for substrate surface textures.
 * Separate from PaperTextureStore; surfaces are CPU-generated RGBA height
 * maps that describe the physical grain of each surface. Mipmaps are
 * generated on upload so the texture samples cleanly at any minification
 * level.
 */
export class SurfaceTextureStoreV2 {
  private readonly textures = new Map<string, Texture2D>()

  constructor(private readonly gl: WebGL2RenderingContext) {}

  register(surfaceId: string, source: BrushTextureSource): void {
    const existing = this.textures.get(surfaceId)
    if (existing) disposeTexture(this.gl, existing)

    const texture = this.upload(source)
    this.textures.set(surfaceId, texture)
  }

  get(surfaceId: string): Texture2D | null {
    return this.textures.get(surfaceId) ?? null
  }

  disposeAll(): void {
    for (const t of this.textures.values()) disposeTexture(this.gl, t)
    this.textures.clear()
  }

  private upload(source: BrushTextureSource): Texture2D {
    // Only handle 'rgba' kind for Phase 4 (CPU-generated surfaces)
    if (source.kind !== 'rgba') {
      throw new Error(
        `SurfaceTextureStoreV2 only supports 'rgba' sources, got '${source.kind}'`,
      )
    }
    const tex = createTexture2D(
      this.gl,
      source.width,
      source.height,
      source.pixels,
      'repeat',
    )
    // Generate mipmaps for smooth minification
    this.gl.bindTexture(this.gl.TEXTURE_2D, tex.handle)
    this.gl.generateMipmap(this.gl.TEXTURE_2D)
    this.gl.texParameteri(
      this.gl.TEXTURE_2D,
      this.gl.TEXTURE_MIN_FILTER,
      this.gl.LINEAR_MIPMAP_LINEAR,
    )
    this.gl.texParameteri(
      this.gl.TEXTURE_2D,
      this.gl.TEXTURE_MAG_FILTER,
      this.gl.LINEAR,
    )
    this.gl.bindTexture(this.gl.TEXTURE_2D, null)
    return tex
  }
}
