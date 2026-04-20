import { GLProgram } from '../gl/program.js'
import { createStaticBuffer } from '../gl/buffer.js'
import type { Texture2D } from '../gl/texture.js'
import { WET_EDGE_DARKEN_FRAG, WET_EDGE_DARKEN_VERT } from '../shaders/wet-sources.js'

const QUAD = new Float32Array([
  -1, -1,  1, -1,  -1, 1,
  -1,  1,  1, -1,   1, 1,
])

export type WetEdgeDarkenOptions = {
  readonly pigmentA: Texture2D
  readonly texelSize: { readonly x: number; readonly y: number }
  readonly edgeDarkening: number
}

export type WetEdgeDarkenProgram = {
  draw: (options: WetEdgeDarkenOptions) => void
  dispose: () => void
}

export const createWetEdgeDarkenProgram = (gl: WebGL2RenderingContext): WetEdgeDarkenProgram => {
  const program = new GLProgram(gl, WET_EDGE_DARKEN_VERT, WET_EDGE_DARKEN_FRAG)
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
      gl.uniform2f(program.uniform('u_texelSize'), options.texelSize.x, options.texelSize.y)
      gl.uniform1f(program.uniform('u_edgeDarkening'), options.edgeDarkening)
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
