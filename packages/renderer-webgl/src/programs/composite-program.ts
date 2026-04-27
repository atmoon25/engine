import { GLProgram } from '../gl/program.js'
import { COMPOSITE_FRAG, COMPOSITE_VERT } from '../shaders/sources.js'
import { createStaticBuffer } from '../gl/buffer.js'
import type { Texture2D } from '../gl/texture.js'
import type { BlendMode } from '@drawtopia/engine-core'

const QUAD = new Float32Array([
  -1, -1,  1, -1,  -1, 1,
  -1,  1,  1, -1,   1, 1,
])

export type CompositeProgram = {
  blit: (
    source: Texture2D,
    strokeOpacity: number,
    blendMode: BlendMode,
    /**
     * Optional binary raster mask. Sampled in v_uv space, multiplied
     * into the source's alpha and rgb (premul) so disallowed pixels
     * contribute zero. Pass `null` for the unconstrained fast path.
     */
    mask?: Texture2D | null,
  ) => void
  dispose: () => void
}

const setBlendForMode = (gl: WebGL2RenderingContext, mode: BlendMode) => {
  gl.enable(gl.BLEND)
  gl.blendEquation(gl.FUNC_ADD)
  switch (mode) {
    case 'destination-out':
      gl.blendFuncSeparate(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA)
      return
    case 'multiply':
      gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      return
    case 'screen':
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      return
    case 'normal':
    default:
      // Premultiplied over-compositing. Layer textures and the active-stroke
      // surface store pixels as (color·alpha, alpha) because the stamp program
      // blends non-premul source into a cleared-transparent FBO, producing
      // premul output. Blending those premul pixels with SRC_ALPHA (the old
      // value here) re-multiplied the rgb channels by alpha every composite
      // pass — a 0.5-alpha white stamp stored (0.5,0.5,0.5,0.5) became
      // (0.25,0.25,0.25,0.5) after being blit into the layer, then stayed
      // premul-dark when blit into the doc scratch, and finally landed on
      // the white canvas as 0.75 grey instead of 1.0 white. User-reported
      // symptom: grey halo around every soft-edged stroke, especially
      // visible with white paint on the white canvas. The premul blend
      // below is the standard over-operation for premultiplied sources.
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      return
  }
}

export const createCompositeProgram = (gl: WebGL2RenderingContext): CompositeProgram => {
  const program = new GLProgram(gl, COMPOSITE_VERT, COMPOSITE_FRAG)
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
    blit: (source, strokeOpacity, blendMode, mask = null) => {
      program.use()
      gl.bindVertexArray(vao)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, source.handle)
      gl.uniform1i(program.uniform('u_source'), 0)
      // Always bind something to TEXTURE1 so the sampler is valid even
      // when the mask branch is dead. Reuse `source` as a benign dummy
      // — the shader gates with `u_useMask`, so it's never sampled.
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, (mask ?? source).handle)
      gl.uniform1i(program.uniform('u_mask'), 1)
      gl.uniform1i(program.uniform('u_useMask'), mask ? 1 : 0)
      gl.uniform1f(program.uniform('u_strokeOpacity'), strokeOpacity)
      setBlendForMode(gl, blendMode)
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
