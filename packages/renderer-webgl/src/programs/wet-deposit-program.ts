import type { WetSplatCommand } from '@drawtopia/engine-core'
import { GLProgram } from '../gl/program.js'
import { createStaticBuffer, createStreamBuffer, uploadBuffer } from '../gl/buffer.js'
import { WET_DEPOSIT_FRAG, WET_DEPOSIT_VERT } from '../shaders/wet-sources.js'

const QUAD_CORNERS = new Float32Array([
  -1, -1,
   1, -1,
  -1,  1,
  -1,  1,
   1, -1,
   1,  1,
])

// pos.xy(2) + size(1) + rotation(1) + aspect(1) + km.rgba(4) = 9
const FLOATS_PER_INSTANCE = 9

export type WetDepositOptions = {
  readonly documentSize: { width: number; height: number }
  readonly hardness: number
  readonly paperTexture?: import('../gl/texture.js').Texture2D | null
  readonly paperScale?: number
  readonly paperGrainStrength?: number
  /** Phase 4: snapshot of pigmentA from before this deposit batch. The
   *  shader samples it to compute pickup. Passing null disables pickup. */
  readonly previousPigment?: import('../gl/texture.js').Texture2D | null
  /** Layer RGBA8 — dry substrate the brush can lift via rewetting. */
  readonly substrate?: import('../gl/texture.js').Texture2D | null
  readonly pickup?: number
  readonly rewetting?: number
  readonly pigmentStaining?: number
  /**
   * Optional engine-native raster constraint. When supplied, deposit
   * mass is multiplied by the mask sample so disallowed pixels never
   * accumulate pigment. Pass `null` for unconstrained strokes.
   */
  readonly mask?: import('../gl/texture.js').Texture2D | null
}

export type WetDepositProgram = {
  draw: (splats: readonly WetSplatCommand[], options: WetDepositOptions) => void
  dispose: () => void
}

export const createWetDepositProgram = (gl: WebGL2RenderingContext): WetDepositProgram => {
  const program = new GLProgram(gl, WET_DEPOSIT_VERT, WET_DEPOSIT_FRAG)
  const vao = gl.createVertexArray()
  if (!vao) throw new Error('createVertexArray failed')
  gl.bindVertexArray(vao)

  const cornerBuf = createStaticBuffer(gl, QUAD_CORNERS)
  const cornerLoc = program.attribute('a_corner')
  gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuf)
  gl.enableVertexAttribArray(cornerLoc)
  gl.vertexAttribPointer(cornerLoc, 2, gl.FLOAT, false, 0, 0)

  let capacity = 256
  let instanceBuf = createStreamBuffer(gl, capacity * FLOATS_PER_INSTANCE * 4)
  const stride = FLOATS_PER_INSTANCE * 4

  const posLoc = program.attribute('a_position')
  const sizeLoc = program.attribute('a_size')
  const rotLoc = program.attribute('a_rotation')
  const aspectLoc = program.attribute('a_aspect')
  const kmLoc = program.attribute('a_km')

  const setupAttribs = (): void => {
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuf)
    gl.enableVertexAttribArray(posLoc)
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, stride, 0)
    gl.vertexAttribDivisor(posLoc, 1)
    gl.enableVertexAttribArray(sizeLoc)
    gl.vertexAttribPointer(sizeLoc, 1, gl.FLOAT, false, stride, 8)
    gl.vertexAttribDivisor(sizeLoc, 1)
    gl.enableVertexAttribArray(rotLoc)
    gl.vertexAttribPointer(rotLoc, 1, gl.FLOAT, false, stride, 12)
    gl.vertexAttribDivisor(rotLoc, 1)
    gl.enableVertexAttribArray(aspectLoc)
    gl.vertexAttribPointer(aspectLoc, 1, gl.FLOAT, false, stride, 16)
    gl.vertexAttribDivisor(aspectLoc, 1)
    gl.enableVertexAttribArray(kmLoc)
    gl.vertexAttribPointer(kmLoc, 4, gl.FLOAT, false, stride, 20)
    gl.vertexAttribDivisor(kmLoc, 1)
  }
  setupAttribs()
  gl.bindVertexArray(null)

  const ensureCapacity = (count: number): void => {
    if (count <= capacity) return
    while (capacity < count) capacity *= 2
    gl.deleteBuffer(instanceBuf)
    instanceBuf = createStreamBuffer(gl, capacity * FLOATS_PER_INSTANCE * 4)
    gl.bindVertexArray(vao)
    setupAttribs()
    gl.bindVertexArray(null)
  }

  return {
    draw(splats, options) {
      if (splats.length === 0) return
      ensureCapacity(splats.length)
      const data = new Float32Array(splats.length * FLOATS_PER_INSTANCE)
      let o = 0
      for (const s of splats) {
        data[o++] = s.position.x
        data[o++] = s.position.y
        data[o++] = s.size
        data[o++] = s.rotation
        data[o++] = s.aspect
        // v_km = (Kr, Kg, Kb, mass) pre-multiplied by the stamp's effective
        // contribution (opacity × flow × pigmentLoad); the fragment shader
        // multiplies again by shape coverage.
        const mass = s.opacity * s.flow * s.pigmentLoad * Math.max(s.kmColor.a, 0)
        data[o++] = s.kmColor.r * mass
        data[o++] = s.kmColor.g * mass
        data[o++] = s.kmColor.b * mass
        data[o++] = mass
      }
      program.use()
      gl.bindVertexArray(vao)
      uploadBuffer(gl, instanceBuf, data)
      gl.uniform2f(program.uniform('u_documentSize'), options.documentSize.width, options.documentSize.height)
      gl.uniform1f(program.uniform('u_hardness'), options.hardness)
      // Bind the paper texture if available. Unbound == no grain modulation.
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, options.paperTexture ? options.paperTexture.handle : null)
      gl.uniform1i(program.uniform('u_paperTexture'), 0)
      gl.uniform1i(program.uniform('u_paperReady'), options.paperTexture ? 1 : 0)
      gl.uniform1f(program.uniform('u_paperScale'), options.paperScale ?? 1.0)
      gl.uniform1f(program.uniform('u_paperGrainStrength'), options.paperGrainStrength ?? 0.0)
      // Phase 4 brush-awareness uniforms: pickup from wet neighbours and
      // lift from dry substrate. Pass zeros/null to disable so this path
      // is a no-op for brushes that don't want the behaviour.
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, options.previousPigment ? options.previousPigment.handle : null)
      gl.uniform1i(program.uniform('u_previousPigment'), 1)
      gl.activeTexture(gl.TEXTURE2)
      gl.bindTexture(gl.TEXTURE_2D, options.substrate ? options.substrate.handle : null)
      gl.uniform1i(program.uniform('u_substrate'), 2)
      gl.uniform1f(program.uniform('u_pickup'), options.pickup ?? 0)
      gl.uniform1f(program.uniform('u_rewetting'), options.rewetting ?? 0)
      gl.uniform1f(program.uniform('u_pigmentStaining'), options.pigmentStaining ?? 0)
      // Raster constraint mask. Bound to TEXTURE3 so it never collides
      // with the wet pipeline's other samplers (paper / prevPigment /
      // substrate on 0/1/2). The shader gates by u_useMask; binding the
      // substrate texture as a benign dummy keeps the sampler valid.
      gl.activeTexture(gl.TEXTURE3)
      gl.bindTexture(
        gl.TEXTURE_2D,
        options.mask ? options.mask.handle : (options.substrate?.handle ?? null),
      )
      gl.uniform1i(program.uniform('u_mask'), 3)
      gl.uniform1i(program.uniform('u_useMask'), options.mask ? 1 : 0)
      // Additive blending so overlapping stamps accumulate pigment mass + K·mass.
      gl.enable(gl.BLEND)
      gl.blendEquation(gl.FUNC_ADD)
      gl.blendFunc(gl.ONE, gl.ONE)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, splats.length)
      gl.bindVertexArray(null)
    },
    dispose() {
      gl.deleteBuffer(cornerBuf)
      gl.deleteBuffer(instanceBuf)
      gl.deleteVertexArray(vao)
      program.dispose()
    },
  }
}
