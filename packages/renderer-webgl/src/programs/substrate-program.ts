import type { AffineMatrix } from '@drawtopia/engine-core'
import { GLProgram } from '../gl/program.js'
import SUBSTRATE_VERT from '../shaders/substrate.vert.glsl'
import { createStaticBuffer } from '../gl/buffer.js'
import type { Texture2D } from '../gl/texture.js'
import SUBSTRATE_FRAG from '../shaders/substrate.frag.glsl'

const QUAD = new Float32Array([
  -1, -1,  1, -1,  -1, 1,
  -1,  1,  1, -1,   1, 1,
])

export type SubstrateProgram = {
  draw: (
    surfaceTexture: Texture2D,
    baseColor: [number, number, number],
    heightStrength: number,
    documentSize: { width: number; height: number },
    viewportSize: { width: number; height: number },
    docToViewport: AffineMatrix,
  ) => void
  dispose: () => void
}

export const createSubstrateProgram = (gl: WebGL2RenderingContext): SubstrateProgram => {
  const program = new GLProgram(gl, PRESENT_VERT, SUBSTRATE_FRAG)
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
    draw: (surfaceTexture, baseColor, heightStrength, documentSize, viewportSize, m) => {
      program.use()
      gl.bindVertexArray(vao)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, surfaceTexture.handle)
      gl.uniform1i(program.uniform('u_surfaceTexture'), 0)
      gl.uniform3f(program.uniform('u_baseColor'), baseColor[0], baseColor[1], baseColor[2])
      gl.uniform1f(program.uniform('u_heightStrength'), heightStrength)
      gl.uniform2f(program.uniform('u_documentSize'), documentSize.width, documentSize.height)
      gl.uniform2f(program.uniform('u_viewportSize'), viewportSize.width, viewportSize.height)
      gl.uniformMatrix3fv(
        program.uniform('u_docToViewport'),
        false,
        new Float32Array([m.a, m.b, 0, m.c, m.d, 0, m.tx, m.ty, 1]),
      )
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
