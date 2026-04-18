import type { Texture2D } from './texture.js'

export class GLFramebuffer {
  readonly handle: WebGLFramebuffer

  constructor(private readonly gl: WebGL2RenderingContext, public readonly texture: Texture2D) {
    const fb = gl.createFramebuffer()
    if (!fb) throw new Error('createFramebuffer failed')
    this.handle = fb
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.handle, 0)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('framebuffer incomplete')
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  bind(): void {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.handle)
    this.gl.viewport(0, 0, this.texture.width, this.texture.height)
  }

  dispose(): void {
    this.gl.deleteFramebuffer(this.handle)
  }
}
