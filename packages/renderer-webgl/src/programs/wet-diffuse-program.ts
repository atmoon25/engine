import { GLProgram } from '../gl/program.js'
import { createStaticBuffer } from '../gl/buffer.js'
import type { Texture2D } from '../gl/texture.js'
import { WET_DIFFUSE_FRAG, WET_DIFFUSE_VERT } from '../shaders/wet-sources.js'

const QUAD = new Float32Array([
  -1, -1,  1, -1,  -1, 1,
  -1,  1,  1, -1,   1, 1,
])

export type WetDiffuseOptions = {
  readonly pigmentA: Texture2D
  readonly wetMap: Texture2D
  readonly texelSize: { readonly x: number; readonly y: number }
  readonly diffuseRate: number
  readonly capillaryRadius: number
  readonly cellMode: number
  readonly cellThreshold: number
  readonly cellSoftness: number
  readonly cellScale: number
  readonly cellDepth: number
}

export type WetDiffuseProgram = {
  draw: (options: WetDiffuseOptions) => void
  dispose: () => void
}

export const createWetDiffuseProgram = (gl: WebGL2RenderingContext): WetDiffuseProgram => {
  const program = new GLProgram(gl, WET_DIFFUSE_VERT, WET_DIFFUSE_FRAG)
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
      gl.uniform2f(program.uniform('u_texelSize'), options.texelSize.x, options.texelSize.y)
      gl.uniform1f(program.uniform('u_diffuseRate'), options.diffuseRate)
      gl.uniform1f(program.uniform('u_capillaryRadius'), options.capillaryRadius)
      gl.uniform1f(program.uniform('u_cellMode'), options.cellMode)
      gl.uniform1f(program.uniform('u_cellThreshold'), options.cellThreshold)
      gl.uniform1f(program.uniform('u_cellSoftness'), options.cellSoftness)
      gl.uniform1f(program.uniform('u_cellScale'), options.cellScale)
      gl.uniform1f(program.uniform('u_cellDepth'), options.cellDepth)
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
