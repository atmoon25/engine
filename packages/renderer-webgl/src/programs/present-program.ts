import type { AffineMatrix } from '@drawtopia/engine-core'
import { GLProgram } from '../gl/program.js'
import { PRESENT_FRAG, PRESENT_VERT } from '../shaders/sources.js'
import { createStaticBuffer } from '../gl/buffer.js'
import type { Texture2D } from '../gl/texture.js'

const QUAD = new Float32Array([
  -1, -1,  1, -1,  -1, 1,
  -1,  1,  1, -1,   1, 1,
])

export type PresentProgram = {
  draw: (
    source: Texture2D,
    layerOpacity: number,
    documentSize: { width: number; height: number },
    viewportSize: { width: number; height: number },
    docToViewport: AffineMatrix,
  ) => void
  dispose: () => void
}

export const createPresentProgram = (gl: WebGL2RenderingContext): PresentProgram => {
  const program = new GLProgram(gl, PRESENT_VERT, PRESENT_FRAG)
  const vao = gl.createVertexArray()
  if (!vao) throw new Error('createVertexArray failed')
  gl.bindVertexArray(vao)
  const buf = createStaticBuffer(gl, QUAD)
  const cornerLoc = program.attribute('a_corner')
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.enableVertexAttribArray(cornerLoc)
  gl.vertexAttribPointer(cornerLoc, 2, gl.FLOAT, false, 0, 0)
  gl.bindVertexArray(null)

  return {
    draw: (source, layerOpacity, documentSize, viewportSize, m) => {
      program.use()
      gl.bindVertexArray(vao)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, source.handle)
      gl.uniform1i(program.uniform('u_source'), 0)
      gl.uniform1f(program.uniform('u_layerOpacity'), layerOpacity)
      gl.uniform2f(program.uniform('u_documentSize'), documentSize.width, documentSize.height)
      gl.uniform2f(program.uniform('u_viewportSize'), viewportSize.width, viewportSize.height)
      // Column-major 3x3
      gl.uniformMatrix3fv(
        program.uniform('u_docToViewport'),
        false,
        new Float32Array([m.a, m.b, 0, m.c, m.d, 0, m.tx, m.ty, 1]),
      )
      gl.enable(gl.BLEND)
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      gl.drawArrays(gl.TRIANGLES, 0, 6)
      gl.bindVertexArray(null)
    },
    dispose: () => {
      gl.deleteBuffer(buf)
      gl.deleteVertexArray(vao)
      program.dispose()
    },
  }
}
