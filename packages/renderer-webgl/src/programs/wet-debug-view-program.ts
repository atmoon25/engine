import { GLProgram } from '../gl/program.js'
import { createStaticBuffer } from '../gl/buffer.js'
import type { Texture2D } from '../gl/texture.js'
import { WET_DEBUG_VIEW_FRAG, WET_DEBUG_VIEW_VERT } from '../shaders/wet-sources.js'

const QUAD = new Float32Array([
  -1, -1,  1, -1,  -1, 1,
  -1,  1,  1, -1,   1, 1,
])

export type WetDebugViewChannel =
  | 'wetness'
  | 'water'
  | 'velocity'
  | 'mass'
  | 'edge-factor'
  | 'mask-mismatch'

const CHANNEL_INDEX: Readonly<Record<WetDebugViewChannel, number>> = {
  wetness: 0,
  water: 1,
  velocity: 2,
  mass: 3,
  'edge-factor': 4,
  'mask-mismatch': 5,
}

export type WetDebugViewOptions = {
  readonly wetMap: Texture2D
  readonly velocity: Texture2D
  readonly pigmentA: Texture2D
  readonly texelSize: { readonly x: number; readonly y: number }
  readonly channel: WetDebugViewChannel
  readonly edgeDarkening: number
}

export type WetDebugViewProgram = {
  draw: (options: WetDebugViewOptions) => void
  dispose: () => void
}

export const createWetDebugViewProgram = (gl: WebGL2RenderingContext): WetDebugViewProgram => {
  const program = new GLProgram(gl, WET_DEBUG_VIEW_VERT, WET_DEBUG_VIEW_FRAG)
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
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, options.velocity.handle)
      gl.uniform1i(program.uniform('u_velocity'), 1)
      gl.activeTexture(gl.TEXTURE2)
      gl.bindTexture(gl.TEXTURE_2D, options.pigmentA.handle)
      gl.uniform1i(program.uniform('u_pigmentA'), 2)
      gl.uniform2f(program.uniform('u_texelSize'), options.texelSize.x, options.texelSize.y)
      gl.uniform1i(program.uniform('u_channel'), CHANNEL_INDEX[options.channel])
      gl.uniform1f(program.uniform('u_edgeDarkening'), options.edgeDarkening)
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
