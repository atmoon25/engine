import type { BrushTextureSource } from '@drawtopia/engine-core'
import { createTexture2D, createTextureFromBitmap, disposeTexture, type Texture2D } from '../gl/texture.js'

export type BrushTextureStats = {
  readonly count: number
  readonly totalBytes: number
}

/**
 * Registry for alpha-modulating brush textures. Entries are keyed by the
 * string assetRef a brush references via `brush.texture.assetRef`.
 */
export class BrushTextureStore {
  private readonly textures = new Map<string, Texture2D>()

  constructor(private readonly gl: WebGL2RenderingContext) {}

  stats(): BrushTextureStats {
    let bytes = 0
    for (const tex of this.textures.values()) bytes += tex.width * tex.height * 4
    return { count: this.textures.size, totalBytes: bytes }
  }

  register(assetRef: string, source: BrushTextureSource): void {
    this.release(assetRef)
    const tex = this.upload(source)
    this.textures.set(assetRef, tex)
  }

  release(assetRef: string): void {
    const tex = this.textures.get(assetRef)
    if (!tex) return
    disposeTexture(this.gl, tex)
    this.textures.delete(assetRef)
  }

  get(assetRef: string): Texture2D | null {
    return this.textures.get(assetRef) ?? null
  }

  disposeAll(): void {
    for (const tex of this.textures.values()) disposeTexture(this.gl, tex)
    this.textures.clear()
  }

  private upload(source: BrushTextureSource): Texture2D {
    switch (source.kind) {
      case 'rgba':
        return createTexture2D(this.gl, source.width, source.height, source.pixels, 'repeat')
      case 'image-bitmap':
        return createTextureFromBitmap(this.gl, source.bitmap)
      case 'image-data':
        return createTextureFromBitmap(this.gl, source.data)
    }
  }
}
