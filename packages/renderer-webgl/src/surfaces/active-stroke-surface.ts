import type { Size } from '@drawtopia/engine-core'
import { createTexture2D, disposeTexture, type Texture2D } from '../gl/texture.js'
import { GLFramebuffer } from '../gl/framebuffer.js'

export type ActiveStrokeSurfaceStats = {
  readonly hasTexture: boolean
  readonly width: number
  readonly height: number
  readonly bytes: number
}

export class ActiveStrokeSurface {
  private texture: Texture2D | null = null
  private fbo: GLFramebuffer | null = null
  private docSize: Size = { width: 0, height: 0 }

  constructor(private readonly gl: WebGL2RenderingContext) {}

  ensure(size: Size): void {
    if (this.texture && this.docSize.width === size.width && this.docSize.height === size.height) return
    this.disposeInternal()
    this.texture = createTexture2D(this.gl, size.width, size.height)
    this.fbo = new GLFramebuffer(this.gl, this.texture)
    this.docSize = size
  }

  bind(): void {
    if (!this.fbo) throw new Error('ActiveStrokeSurface not initialized')
    this.fbo.bind()
  }

  clear(): void {
    this.bind()
    this.gl.disable(this.gl.BLEND)
    this.gl.clearColor(0, 0, 0, 0)
    this.gl.clear(this.gl.COLOR_BUFFER_BIT)
  }

  getTexture(): Texture2D {
    if (!this.texture) throw new Error('ActiveStrokeSurface not initialized')
    return this.texture
  }

  getSize(): Size { return this.docSize }

  stats(): ActiveStrokeSurfaceStats {
    if (!this.texture) return { hasTexture: false, width: 0, height: 0, bytes: 0 }
    return {
      hasTexture: true,
      width: this.docSize.width,
      height: this.docSize.height,
      bytes: this.docSize.width * this.docSize.height * 4,
    }
  }

  dispose(): void {
    this.disposeInternal()
  }

  private disposeInternal(): void {
    if (this.fbo) this.fbo.dispose()
    if (this.texture) disposeTexture(this.gl, this.texture)
    this.fbo = null
    this.texture = null
  }
}
