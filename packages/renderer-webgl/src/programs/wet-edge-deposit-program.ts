import { GLProgram } from '../gl/program.js'
import { createStaticBuffer } from '../gl/buffer.js'
import type { Texture2D } from '../gl/texture.js'
import { WET_EDGE_DEPOSIT_FRAG, WET_EDGE_DEPOSIT_VERT } from '../shaders/wet-sources.js'

const QUAD = new Float32Array([
  -1, -1,  1, -1,  -1, 1,
  -1,  1,  1, -1,   1, 1,
])

export type WetEdgeDepositOptions = {
  readonly pigmentA: Texture2D
  readonly wetMap: Texture2D
  readonly paperTexture?: Texture2D | null
  readonly texelSize: { readonly x: number; readonly y: number }
  readonly documentSize: { readonly width: number; readonly height: number }
  readonly paperScale: number
  /** User slider 0..1. 0 disables the rim deposit. */
  readonly edgeDarkening: number
  /** Per-tick mass-boost scale. Callers typically pass 1.0 and let
   *  rimWidth + dtMs do the shaping. */
  readonly rimIntensity: number
  /** Smoothstep band width on the wetness-gradient magnitude. Narrow =
   *  crisp rim; wide = soft halo. */
  readonly rimWidth: number
  /** Paper-trough sedimentation deposit 0..1. 0 disables granulation. */
  readonly granulation: number
  readonly dtMs: number
}

export type WetEdgeDepositProgram = {
  draw: (options: WetEdgeDepositOptions) => void
  dispose: () => void
}

export const createWetEdgeDepositProgram = (gl: WebGL2RenderingContext): WetEdgeDepositProgram => {
  const program = new GLProgram(gl, WET_EDGE_DEPOSIT_VERT, WET_EDGE_DEPOSIT_FRAG)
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
      gl.bindTexture(gl.TEXTURE_2D, options.wetMap.handle)
      gl.uniform1i(program.uniform('u_wetMap'), 1)
      gl.activeTexture(gl.TEXTURE2)
      gl.bindTexture(gl.TEXTURE_2D, options.paperTexture ? options.paperTexture.handle : null)
      gl.uniform1i(program.uniform('u_paperTexture'), 2)
      gl.uniform1i(program.uniform('u_paperReady'), options.paperTexture ? 1 : 0)
      gl.uniform2f(program.uniform('u_documentSize'), options.documentSize.width, options.documentSize.height)
      gl.uniform1f(program.uniform('u_paperScale'), options.paperScale)
      gl.uniform2f(program.uniform('u_texelSize'), options.texelSize.x, options.texelSize.y)
      gl.uniform1f(program.uniform('u_edgeDarkening'), options.edgeDarkening)
      gl.uniform1f(program.uniform('u_rimIntensity'), options.rimIntensity)
      gl.uniform1f(program.uniform('u_rimWidth'), options.rimWidth)
      gl.uniform1f(program.uniform('u_granulation'), options.granulation)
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
