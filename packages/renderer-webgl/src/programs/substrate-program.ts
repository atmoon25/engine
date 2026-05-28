import { GLProgram } from '../gl/program.js'
import { SUBSTRATE_VERT, SUBSTRATE_FRAG } from '../shaders/sources.js'
import { createStaticBuffer } from '../gl/buffer.js'
import type { Texture2D } from '../gl/texture.js'

const QUAD = new Float32Array([
  -1, -1,  1, -1,  -1, 1,
  -1,  1,  1, -1,   1, 1,
])

/**
 * Phase 4 — substrate visual underlay program.
 * Renders a CPU-generated surface texture as a document-space underlay
 * with optional beauty tinting.
 */
export type SubstrateProgram = {
  draw: (
    surfaceTexture: Texture2D,
    documentSize: { readonly width: number; readonly height: number },
    surfaceScale: number,
    paperColor: { readonly r: number; readonly g: number; readonly b: number; readonly a: number },
    beautyMode: boolean,
  ) => void
  dispose: () => void
}

export const createSubstrateProgram = (gl: WebGL2RenderingContext): SubstrateProgram => {
  const program = new GLProgram(gl, SUBSTRATE_VERT, SUBSTRATE_FRAG)

  // Set up VAO with the quad buffer for a_corner attribute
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
    draw: (surfaceTexture, documentSize, surfaceScale, paperColor, beautyMode) => {
      program.use()
      gl.bindVertexArray(vao)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, surfaceTexture.handle)
      gl.uniform1i(program.uniform('u_surfaceTexture'), 0)
      gl.uniform2f(program.uniform('u_documentSize'), documentSize.width, documentSize.height)
      gl.uniform1f(program.uniform('u_surfaceScale'), surfaceScale)
      gl.uniform4f(program.uniform('u_paperColor'), paperColor.r, paperColor.g, paperColor.b, paperColor.a)
      gl.uniform1f(program.uniform('u_beautyMode'), beautyMode ? 1.0 : 0.0)
      gl.disable(gl.BLEND)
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
