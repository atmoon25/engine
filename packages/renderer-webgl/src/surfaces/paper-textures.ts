import type { BrushTextureSource } from '@drawtopia/engine-core'
import { createTexture2D, createTextureFromBitmap, disposeTexture, type Texture2D } from '../gl/texture.js'

export type PaperTextureStats = {
  readonly count: number
  readonly totalBytes: number
}

/**
 * Phase 3 — registry for document-fixed paper / surface height-maps.
 * Entries are keyed by the `paperId` a watercolor `material_raster`
 * layer references via `materialParams.paperId`. The wet-deposit /
 * capillary / km-composite shaders sample paper textures in document
 * coordinates with REPEAT wrap so two strokes overlapping on the canvas
 * see the same grain — paper is a property of the surface, not of the
 * brush.
 *
 * Identical implementation shape to {@link BrushTextureStore}, but
 * deliberately separate: paper texture and brush texture are different
 * architectural concepts and the two registries must not blur. The
 * R channel carries the paper height field (0 = valley, 1 = peak);
 * other channels are ignored by the wet-sim shaders.
 */
export class PaperTextureStore {
  private readonly textures = new Map<string, Texture2D>()

  constructor(private readonly gl: WebGL2RenderingContext) {}

  stats(): PaperTextureStats {
    let bytes = 0
    for (const tex of this.textures.values()) bytes += tex.width * tex.height * 4
    return { count: this.textures.size, totalBytes: bytes }
  }

  register(paperId: string, source: BrushTextureSource): void {
    this.release(paperId)
    const tex = this.upload(source)
    this.textures.set(paperId, tex)
  }

  release(paperId: string): void {
    const tex = this.textures.get(paperId)
    if (!tex) return
    disposeTexture(this.gl, tex)
    this.textures.delete(paperId)
  }

  get(paperId: string): Texture2D | null {
    return this.textures.get(paperId) ?? null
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
