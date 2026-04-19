import { GLProgram } from '../gl/program.js'
import { createStaticBuffer } from '../gl/buffer.js'
import type { Texture2D } from '../gl/texture.js'
import { KM_COMPOSITE_FRAG, KM_COMPOSITE_VERT } from '../shaders/wet-sources.js'

const QUAD = new Float32Array([
  -1, -1,  1, -1,  -1, 1,
  -1,  1,  1, -1,   1, 1,
])

export type KmCompositeOptions = {
  readonly pigmentA: Texture2D
  readonly substrate: Texture2D
  readonly paperRgba: { readonly r: number; readonly g: number; readonly b: number; readonly a: number }
  /** Maps accumulated pigment mass to visual thickness. Default 1.0. */
  readonly thicknessScale?: number
}

export type KmCompositeProgram = {
  draw: (options: KmCompositeOptions) => void
  dispose: () => void
}

export const createKmCompositeProgram = (gl: WebGL2RenderingContext): KmCompositeProgram => {
  const program = new GLProgram(gl, KM_COMPOSITE_VERT, KM_COMPOSITE_FRAG)
  const vao = gl.createVertexArray()
  if (!vao) throw new Error('createVertexArray failed')
  gl.bindVertexArray(vao)
  const buf = createStaticBuffer(gl, QUAD)
  const posLoc = program.attribute('a_position')
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.enableVertexAttribArray(posLoc)
  gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0)
  gl.bindVertexArray(null)

  return {
    draw(options) {
      program.use()
      gl.bindVertexArray(vao)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, options.pigmentA.handle)
      gl.uniform1i(program.uniform('u_pigmentA'), 0)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, options.substrate.handle)
      gl.uniform1i(program.uniform('u_substrate'), 1)
      const p = options.paperRgba
      gl.uniform4f(program.uniform('u_paperRgba'), p.r, p.g, p.b, p.a)
      gl.uniform1f(program.uniform('u_thicknessScale'), options.thicknessScale ?? 1.0)
      // No blending — fullscreen overwrite.
      gl.disable(gl.BLEND)
      gl.drawArrays(gl.TRIANGLES, 0, 6)
      gl.bindVertexArray(null)
    },
    dispose() {
      gl.deleteBuffer(buf)
      gl.deleteVertexArray(vao)
      program.dispose()
    },
  }
}
