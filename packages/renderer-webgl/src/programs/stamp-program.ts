import type { BrushShapeKind, BrushTextureKind, BrushTextureMapping, StampCommand } from '@drawtopia/engine-core'
import { GLProgram } from '../gl/program.js'
import { STAMP_FRAG, STAMP_VERT } from '../shaders/sources.js'
import { createStaticBuffer, createStreamBuffer, uploadBuffer } from '../gl/buffer.js'
import type { Texture2D } from '../gl/texture.js'

const QUAD_CORNERS = new Float32Array([
  -1, -1,
   1, -1,
  -1,  1,
  -1,  1,
   1, -1,
   1,  1,
])

const FLOATS_PER_INSTANCE = 10 // pos.xy(2) + size(1) + rotation(1) + aspect(1) + texSeed(1) + color.rgba(4)

export type StampDrawOptions = {
  readonly documentSize: { width: number; height: number }
  readonly hardness: number
  readonly shapeKind?: BrushShapeKind
  /**
   * Asset texture used as the stamp mask when shapeKind is 'custom'. The
   * asset's alpha channel becomes the silhouette; hardness is ignored for
   * asset shapes since the image controls its own falloff.
   */
  readonly shapeAsset?: Texture2D | null
  readonly texture?: Texture2D | null
  readonly textureScale?: number
  readonly textureKind?: BrushTextureKind
  readonly textureMapping?: BrushTextureMapping
}

// Maps the declarative BrushShapeKind to the shader's u_shapeKind enum.
// Kept in sync with STAMP_FRAG: 0 soft-circle, 1 circle, 2 rectangle,
// 3 ring, 4 custom (asset stub — renders as soft-circle until Phase 4).
const shapeKindToInt = (kind: BrushShapeKind | undefined): number => {
  if (kind === 'circle') return 1
  if (kind === 'rectangle') return 2
  if (kind === 'ring') return 3
  if (kind === 'custom') return 4
  return 0 // 'soft-circle' or unspecified
}

// Maps the declarative BrushTextureKind to the shader's u_textureKind enum.
// Kept in sync with STAMP_FRAG: 0 none, 1 grain, 2 weave, 3 dots, 4 sampler.
//
// The engine forces textured brushes through the masked-source CPU
// coverage path for draw strokes, so the canonical look for every new
// procedural kind (paper-grain, chalk, crayon, canvas, sponge, hatch,
// crosshatch, speckle) lives in `sampleProceduralTextureAlpha`. The GPU
// stamp shader only fires for paths that bypass the CPU rasterizer
// (eraser strokes; legacy renderer-direct flows). Mapping the new
// kinds to the closest existing shader enum here keeps those paths
// from rendering as plain soft circles, but the CPU path is the
// reference implementation — preview / final parity is byte-exact on
// the CPU side.
const textureKindToInt = (kind: BrushTextureKind | undefined, hasTexture: boolean): number => {
  if (kind === 'grain' || kind === 'paper-grain' || kind === 'chalk' || kind === 'speckle') return 1
  if (kind === 'weave' || kind === 'canvas' || kind === 'hatch' || kind === 'crosshatch' || kind === 'crayon') return 2
  if (kind === 'dots' || kind === 'sponge') return 3
  if (kind === 'custom' && hasTexture) return 4
  return 0 // 'none' or custom-with-missing-asset
}

// Maps the declarative BrushTextureMapping to the shader's
// u_textureMapping enum. Kept in sync with STAMP_FRAG:
//   0 per-stamp
//   1 per-stroke
//   2 rolling / document  (document is the canonical name for the
//      shader's rolling-pitch path — UV is already sampled in document
//      space, which is exactly the "scratch-off" feel. `'rolling'`
//      stays as a legacy alias so existing brushes keep working.)
//
// Exported so the package's tests can lock the mapping table in
// without instantiating a WebGL2 context.
export const _textureMappingToIntForTest = (
  mapping: BrushTextureMapping | undefined,
): number => {
  if (mapping === 'per-stroke') return 1
  if (mapping === 'rolling' || mapping === 'document') return 2
  return 0 // 'per-stamp' (default)
}
const textureMappingToInt = _textureMappingToIntForTest

export type StampProgram = {
  draw: (stamps: readonly StampCommand[], options: StampDrawOptions) => void
  dispose: () => void
}

export const createStampProgram = (gl: WebGL2RenderingContext): StampProgram => {
  const program = new GLProgram(gl, STAMP_VERT, STAMP_FRAG)
  const vao = gl.createVertexArray()
  if (!vao) throw new Error('createVertexArray failed')
  gl.bindVertexArray(vao)

  const cornerBuf = createStaticBuffer(gl, QUAD_CORNERS)
  const cornerLoc = program.attribute('a_corner')
  gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuf)
  gl.enableVertexAttribArray(cornerLoc)
  gl.vertexAttribPointer(cornerLoc, 2, gl.FLOAT, false, 0, 0)

  let instanceCapacity = 256
  let instanceBuf = createStreamBuffer(gl, instanceCapacity * FLOATS_PER_INSTANCE * 4)
  const instanceData = new Float32Array(instanceCapacity * FLOATS_PER_INSTANCE)

  const posLoc = program.attribute('a_position')
  const sizeLoc = program.attribute('a_size')
  const rotLoc = program.attribute('a_rotation')
  const aspectLoc = program.attribute('a_aspect')
  const texSeedLoc = program.attribute('a_texStrokeSeed')
  const colorLoc = program.attribute('a_color')
  const stride = FLOATS_PER_INSTANCE * 4

  const setupInstancedAttribs = () => {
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
    gl.enableVertexAttribArray(texSeedLoc)
    gl.vertexAttribPointer(texSeedLoc, 1, gl.FLOAT, false, stride, 20)
    gl.vertexAttribDivisor(texSeedLoc, 1)
    gl.enableVertexAttribArray(colorLoc)
    gl.vertexAttribPointer(colorLoc, 4, gl.FLOAT, false, stride, 24)
    gl.vertexAttribDivisor(colorLoc, 1)
  }
  setupInstancedAttribs()
  gl.bindVertexArray(null)

  const ensureCapacity = (count: number) => {
    if (count <= instanceCapacity) return
    while (instanceCapacity < count) instanceCapacity *= 2
    gl.deleteBuffer(instanceBuf)
    instanceBuf = createStreamBuffer(gl, instanceCapacity * FLOATS_PER_INSTANCE * 4)
    gl.bindVertexArray(vao)
    setupInstancedAttribs()
    gl.bindVertexArray(null)
  }

  const draw: StampProgram['draw'] = (stamps, options) => {
    if (stamps.length === 0) return
    ensureCapacity(stamps.length)
    const data = instanceData.length >= stamps.length * FLOATS_PER_INSTANCE
      ? instanceData
      : new Float32Array(stamps.length * FLOATS_PER_INSTANCE)
    let o = 0
    for (const s of stamps) {
      data[o++] = s.position.x
      data[o++] = s.position.y
      data[o++] = s.size
      data[o++] = s.rotation
      data[o++] = s.aspect
      data[o++] = s.texStrokeSeed
      data[o++] = s.color.r
      data[o++] = s.color.g
      data[o++] = s.color.b
      data[o++] = s.color.a * s.opacity
    }
    program.use()
    gl.bindVertexArray(vao)
    uploadBuffer(gl, instanceBuf, data.subarray(0, stamps.length * FLOATS_PER_INSTANCE))
    gl.uniform2f(program.uniform('u_documentSize'), options.documentSize.width, options.documentSize.height)
    gl.uniform1f(program.uniform('u_hardness'), options.hardness)
    gl.uniform1i(program.uniform('u_shapeKind'), shapeKindToInt(options.shapeKind))
    gl.uniform1i(
      program.uniform('u_textureKind'),
      textureKindToInt(options.textureKind, !!options.texture),
    )
    gl.uniform1i(program.uniform('u_textureMapping'), textureMappingToInt(options.textureMapping))
    gl.uniform1f(program.uniform('u_textureScale'), options.textureScale ?? 1)
    // Always rebind TEXTURE0 — if we leave a prior binding in place (e.g. the
    // active-stroke framebuffer's own texture, which `composite.blit` leaves
    // bound after compositing a stroke into a layer) and then draw into that
    // same framebuffer, the driver raises GL_INVALID_OPERATION for a feedback
    // loop even when the shader does not sample the texture. Binding null
    // here breaks that loop; when a brush texture is in use we bind it.
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, options.texture ? options.texture.handle : null)
    gl.uniform1i(program.uniform('u_texture'), 0)
    // TEXTURE1 carries the shape asset (PNG silhouette) when shapeKind ===
    // 'custom'. Same feedback-loop concern as TEXTURE0 — bind null when no
    // asset is available so a stale binding from a previous operation can't
    // alias the active framebuffer.
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, options.shapeAsset ? options.shapeAsset.handle : null)
    gl.uniform1i(program.uniform('u_shapeAsset'), 1)
    gl.uniform1i(program.uniform('u_shapeAssetReady'), options.shapeAsset ? 1 : 0)
    gl.enable(gl.BLEND)
    gl.blendEquation(gl.FUNC_ADD)
    // Premultiplied: src is non-premultiplied in our pipeline, so use SRC_ALPHA, ONE_MINUS_SRC_ALPHA.
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, stamps.length)
    gl.bindVertexArray(null)
  }

  return {
    draw,
    dispose: () => {
      gl.deleteBuffer(cornerBuf)
      gl.deleteBuffer(instanceBuf)
      gl.deleteVertexArray(vao)
      program.dispose()
    },
  }
}
