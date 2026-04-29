import { GLProgram } from '../gl/program.js'
import { createStaticBuffer } from '../gl/buffer.js'
import type { Texture2D } from '../gl/texture.js'
import { WET_EVAPORATE_FRAG, WET_EVAPORATE_VERT } from '../shaders/wet-sources.js'

const QUAD = new Float32Array([
  -1, -1,  1, -1,  -1, 1,
  -1,  1,  1, -1,   1, 1,
])

export type WetEvaporateOptions = {
  readonly wetMap: Texture2D
  readonly dryingRate: number
  readonly edgeDarkening: number
  /**
   * Brush-scope dilution (`WatercolorParams.dilution`). Phase 4 polish:
   * a wetter wash takes longer to settle, so the per-tick decay slows
   * by up to 50% as dilution → 1. At dilution = 0 (or unspecified) the
   * decay matches the legacy curve byte-for-byte.
   */
  readonly dilution: number
  readonly texelSize: { x: number; y: number }
  readonly dtMs: number
}

export type WetEvaporateProgram = {
  draw: (options: WetEvaporateOptions) => void
  dispose: () => void
}

export const createWetEvaporateProgram = (gl: WebGL2RenderingContext): WetEvaporateProgram => {
  const program = new GLProgram(gl, WET_EVAPORATE_VERT, WET_EVAPORATE_FRAG)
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
      gl.bindTexture(gl.TEXTURE_2D, options.wetMap.handle)
      gl.uniform1i(program.uniform('u_wetMap'), 0)
      gl.uniform1f(program.uniform('u_dryingRate'), options.dryingRate)
      gl.uniform1f(program.uniform('u_edgeDarkening'), options.edgeDarkening)
      gl.uniform1f(program.uniform('u_dilution'), options.dilution)
      gl.uniform2f(program.uniform('u_texelSize'), options.texelSize.x, options.texelSize.y)
      gl.uniform1f(program.uniform('u_dtMs'), options.dtMs)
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
