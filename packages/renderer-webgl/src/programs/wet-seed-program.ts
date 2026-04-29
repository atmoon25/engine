import { GLProgram } from '../gl/program.js'
import { createStaticBuffer } from '../gl/buffer.js'
import type { Texture2D } from '../gl/texture.js'
import { WET_SEED_FRAG, WET_SEED_VERT } from '../shaders/wet-sources.js'

const QUAD = new Float32Array([
  -1, -1,  1, -1,  -1, 1,
  -1,  1,  1, -1,   1, 1,
])

export type WetSeedOptions = {
  readonly pigmentA: Texture2D
  /**
   * Snapshot of pigmentA taken BEFORE this batch's deposit. The seed
   * shader reads both textures and ramps wetness on `pig.a - prev.a`,
   * which scopes the seed to cells where this batch actually added
   * pigment. Without the snapshot the fullscreen pass re-wetted every
   * earlier stroke on the layer with the current brush's wetness.
   */
  readonly previousPigment: Texture2D
  readonly wetness: number
  readonly flow: number
  /**
   * Sheet-scope absorbency (`WatercolorLayerParams.absorbency`). 0.5
   * reproduces the prior balanced behaviour. Below 0.5 biases the seed
   * toward standing water (R) — less wicking, more puddle. Above 0.5
   * biases toward paper-held moisture (G) — more wicking, longer
   * transport window. Promoted from no-op param to real shader input
   * in the Phase 4 polish pass.
   */
  readonly absorbency: number
}

export type WetSeedProgram = {
  draw: (options: WetSeedOptions) => void
  dispose: () => void
}

export const createWetSeedProgram = (gl: WebGL2RenderingContext): WetSeedProgram => {
  const program = new GLProgram(gl, WET_SEED_VERT, WET_SEED_FRAG)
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
      gl.bindTexture(gl.TEXTURE_2D, options.previousPigment.handle)
      gl.uniform1i(program.uniform('u_previousPigment'), 1)
      gl.uniform1f(program.uniform('u_wetness'), options.wetness)
      gl.uniform1f(program.uniform('u_flow'), options.flow)
      gl.uniform1f(program.uniform('u_absorbency'), options.absorbency)
      // MAX blend so existing wet regions stay wet even when a drier
      // stroke passes over them. Preserves wet-on-wet blooming.
      gl.enable(gl.BLEND)
      gl.blendEquation(gl.MAX)
      gl.blendFunc(gl.ONE, gl.ONE)
      gl.drawArrays(gl.TRIANGLES, 0, 6)
      // Restore default blend equation for subsequent draws.
      gl.blendEquation(gl.FUNC_ADD)
      gl.bindVertexArray(null)
    },
    dispose() {
      gl.deleteBuffer(buf)
      gl.deleteVertexArray(vao)
      program.dispose()
    },
  }
}
