import { GLProgram } from '../gl/program.js'
import { createStaticBuffer } from '../gl/buffer.js'
import type { Texture2D } from '../gl/texture.js'
import { WET_CAPILLARY_FRAG, WET_CAPILLARY_VERT } from '../shaders/wet-sources.js'

const QUAD = new Float32Array([
  -1, -1,  1, -1,  -1, 1,
  -1,  1,  1, -1,   1, 1,
])

export type WetCapillaryOptions = {
  readonly velocity: Texture2D
  readonly wetMap: Texture2D
  readonly paperTexture?: Texture2D | null
  readonly texelSize: { readonly x: number; readonly y: number }
  readonly documentSize: { readonly width: number; readonly height: number }
  readonly paperScale: number
  readonly damping: number
  readonly capillaryGain: number
  readonly backrunStrength: number
  readonly cellMode: number
  readonly cellThreshold: number
  readonly cellSoftness: number
  readonly cellScale: number
  readonly cellDepth: number
  readonly paperTooth: number
  readonly surfaceTension: number
  readonly dtMs: number
}

export type WetCapillaryProgram = {
  draw: (options: WetCapillaryOptions) => void
  dispose: () => void
}

export const createWetCapillaryProgram = (gl: WebGL2RenderingContext): WetCapillaryProgram => {
  const program = new GLProgram(gl, WET_CAPILLARY_VERT, WET_CAPILLARY_FRAG)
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
      gl.bindTexture(gl.TEXTURE_2D, options.velocity.handle)
      gl.uniform1i(program.uniform('u_velocity'), 0)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, options.wetMap.handle)
      gl.uniform1i(program.uniform('u_wetMap'), 1)
      gl.activeTexture(gl.TEXTURE2)
      gl.bindTexture(gl.TEXTURE_2D, options.paperTexture ? options.paperTexture.handle : null)
      gl.uniform1i(program.uniform('u_paperTexture'), 2)
      gl.uniform1i(program.uniform('u_paperReady'), options.paperTexture ? 1 : 0)
      gl.uniform2f(program.uniform('u_texelSize'), options.texelSize.x, options.texelSize.y)
      gl.uniform2f(program.uniform('u_documentSize'), options.documentSize.width, options.documentSize.height)
      gl.uniform1f(program.uniform('u_paperScale'), options.paperScale)
      gl.uniform1f(program.uniform('u_damping'), options.damping)
      gl.uniform1f(program.uniform('u_capillaryGain'), options.capillaryGain)
      gl.uniform1f(program.uniform('u_backrunStrength'), options.backrunStrength)
      gl.uniform1f(program.uniform('u_cellMode'), options.cellMode)
      gl.uniform1f(program.uniform('u_cellThreshold'), options.cellThreshold)
      gl.uniform1f(program.uniform('u_cellSoftness'), options.cellSoftness)
      gl.uniform1f(program.uniform('u_cellScale'), options.cellScale)
      gl.uniform1f(program.uniform('u_cellDepth'), options.cellDepth)
      gl.uniform1f(program.uniform('u_paperTooth'), options.paperTooth)
      gl.uniform1f(program.uniform('u_surfaceTension'), options.surfaceTension)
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
