import type {
  BrushShapeKind, BrushTextureKind, BrushTextureMapping, WetSplatCommand,
} from '@drawtopia/engine-core'
import { GLProgram } from '../gl/program.js'
import { createStaticBuffer, createStreamBuffer, uploadBuffer } from '../gl/buffer.js'
import { WET_DEPOSIT_FRAG, WET_DEPOSIT_VERT } from '../shaders/wet-sources.js'
import type { Texture2D } from '../gl/texture.js'

const QUAD_CORNERS = new Float32Array([
  -1, -1,
   1, -1,
  -1,  1,
  -1,  1,
   1, -1,
   1,  1,
])

// pos.xy(2) + size(1) + rotation(1) + aspect(1) + km.rgba(4) +
// strokeDistance(1) + tangent.xy(2) + pigmentSplatIdx(1) = 13
const FLOATS_PER_INSTANCE = 13

// Texture-kind enum mirrored in the wet-deposit fragment shader.
// Kept in sync with WET_DEPOSIT_FRAG: 0 none, 1 grain, 2 paper-grain,
// 3 chalk, 4 crayon, 5 weave, 6 canvas, 7 dots, 8 speckle, 9 sponge,
// 10 hatch, 11 crosshatch, 12 custom.
const wetTextureKindToInt = (kind: BrushTextureKind | undefined): number => {
  switch (kind) {
    case 'grain': return 1
    case 'paper-grain': return 2
    case 'chalk': return 3
    case 'crayon': return 4
    case 'weave': return 5
    case 'canvas': return 6
    case 'dots': return 7
    case 'speckle': return 8
    case 'sponge': return 9
    case 'hatch': return 10
    case 'crosshatch': return 11
    case 'custom': return 12
    default: return 0 // 'none' / undefined
  }
}

// Texture-mapping enum: 0 per-stamp, 1 per-stroke, 2 document.
// Rolling rejects at lock time so it never reaches this program.
const wetTextureMappingToInt = (mapping: BrushTextureMapping | undefined): number => {
  if (mapping === 'per-stroke') return 1
  if (mapping === 'document') return 2
  return 0 // 'per-stamp' / undefined
}

const wetShapeKindToInt = (kind: BrushShapeKind | undefined): number => {
  return kind === 'custom' ? 1 : 0
}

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
  /**
   * Phase 2 brush coverage. When supplied, the wet-deposit shader
   * multiplies brush coverage alpha (custom-tip silhouette and / or
   * brush texture / grain) into deposit mass per pixel across the
   * footprint. PaintSource still owns RGB; this affects mass only.
   *
   * Built-in analytic shapes (`shape.kind` other than `'custom'`)
   * keep the existing soft-circle deposit silhouette — `shape` only
   * needs to be set when the host wants a custom-tip mask. Likewise,
   * `texture.kind === 'none'` (or omitting the texture block) leaves
   * deposit mass unchanged.
   */
  readonly brushCoverage?: WetDepositBrushCoverage | null
  /**
   * Phase 2B per-pixel pigment atlas. When supplied, the wet-deposit
   * shader samples the atlas per fragment to derive a per-pixel K
   * via single-constant Kubelka–Munk back-solving — replacing the
   * per-stamp K from `kmColor`. The atlas is laid out vertically:
   * splat `i` occupies rows `[i*tileSize, (i+1)*tileSize)` of the
   * texture. The vertex shader carries each splat's index along the
   * `a_pigmentSplatIdx` attribute (set by the renderer caller from
   * the per-instance pigment-footprint indices).
   *
   * Pass `null` to disable per-pixel sampling — the shader falls
   * back to per-stamp `kmColor` (the Phase 2 path). Texture must be
   * RGBA8 with NEAREST/LINEAR filtering and CLAMP_TO_EDGE wrap.
   */
  readonly pigmentAtlas?: import('../gl/texture.js').Texture2D | null
  /**
   * Number of splats represented in `pigmentAtlas`. Must match the
   * `splats.length` passed in for this draw call. Used by the
   * shader to convert the splat index into a normalized atlas V
   * coordinate.
   */
  readonly pigmentAtlasBatchCount?: number
  /**
   * Tile size used in the atlas (square; same width and per-splat
   * height). Must match
   * `WetSplatCommand.pigmentFootprint.width === height` for every
   * splat in the batch.
   */
  readonly pigmentAtlasTileSize?: number
}

export type WetDepositBrushCoverage = {
  readonly shape?: {
    readonly kind: BrushShapeKind | undefined
    readonly asset?: Texture2D | null
  }
  readonly texture?: {
    readonly kind: BrushTextureKind | undefined
    readonly mapping: BrushTextureMapping | undefined
    readonly scale: number
    readonly rotation: number
    readonly opacity: number
    readonly asset?: Texture2D | null
  }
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
  const strokeDistLoc = program.attribute('a_strokeDistance')
  const tangentLoc = program.attribute('a_tangent')
  const pigmentIdxLoc = program.attribute('a_pigmentSplatIdx')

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
    gl.enableVertexAttribArray(strokeDistLoc)
    gl.vertexAttribPointer(strokeDistLoc, 1, gl.FLOAT, false, stride, 36)
    gl.vertexAttribDivisor(strokeDistLoc, 1)
    gl.enableVertexAttribArray(tangentLoc)
    gl.vertexAttribPointer(tangentLoc, 2, gl.FLOAT, false, stride, 40)
    gl.vertexAttribDivisor(tangentLoc, 1)
    gl.enableVertexAttribArray(pigmentIdxLoc)
    gl.vertexAttribPointer(pigmentIdxLoc, 1, gl.FLOAT, false, stride, 48)
    gl.vertexAttribDivisor(pigmentIdxLoc, 1)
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
      let splatIdx = 0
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
        data[o++] = s.cumulativeStrokeDistance
        data[o++] = s.tangent.dx
        data[o++] = s.tangent.dy
        // Atlas row index for Phase 2B pigment sampling. The renderer
        // supplies splats in the same order it loaded the atlas with,
        // so a monotonically-increasing index maps each splat's quad
        // to its row of the atlas.
        data[o++] = splatIdx
        splatIdx++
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
      // Phase 2 — brush coverage shape / texture. TEXTURE4 = custom-tip
      // shape asset, TEXTURE5 = brush texture asset. Both null-bind to
      // the substrate (a guaranteed valid sampler) when no asset is
      // provided so the GLSL sampler stays well-defined; the
      // u_*AssetReady uniforms gate whether the shader actually
      // samples them.
      const bc = options.brushCoverage ?? null
      const shapeKindInt = wetShapeKindToInt(bc?.shape?.kind)
      const shapeAssetReady = (shapeKindInt === 1 && bc?.shape?.asset) ? 1 : 0
      const texKindInt = wetTextureKindToInt(bc?.texture?.kind)
      const texMappingInt = wetTextureMappingToInt(bc?.texture?.mapping)
      const texAssetReady = (texKindInt === 12 && bc?.texture?.asset) ? 1 : 0
      gl.activeTexture(gl.TEXTURE4)
      gl.bindTexture(
        gl.TEXTURE_2D,
        bc?.shape?.asset?.handle ?? (options.substrate?.handle ?? null),
      )
      gl.uniform1i(program.uniform('u_brushShapeAsset'), 4)
      gl.uniform1i(program.uniform('u_brushShapeAssetReady'), shapeAssetReady)
      gl.uniform1i(program.uniform('u_brushShapeKind'), shapeKindInt)
      gl.activeTexture(gl.TEXTURE5)
      gl.bindTexture(
        gl.TEXTURE_2D,
        bc?.texture?.asset?.handle ?? (options.substrate?.handle ?? null),
      )
      gl.uniform1i(program.uniform('u_brushTextureAsset'), 5)
      gl.uniform1i(program.uniform('u_brushTextureAssetReady'), texAssetReady)
      gl.uniform1i(program.uniform('u_brushTextureKind'), texKindInt)
      gl.uniform1i(program.uniform('u_brushTextureMapping'), texMappingInt)
      gl.uniform1f(program.uniform('u_brushTextureScale'), bc?.texture?.scale ?? 1)
      gl.uniform1f(program.uniform('u_brushTextureRotation'), bc?.texture?.rotation ?? 0)
      gl.uniform1f(program.uniform('u_brushTextureOpacity'), bc?.texture?.opacity ?? 1)
      const texAssetW = bc?.texture?.asset?.width ?? 0
      const texAssetH = bc?.texture?.asset?.height ?? 0
      gl.uniform2f(program.uniform('u_brushTextureAssetSize'), texAssetW, texAssetH)
      // Phase 2B per-pixel pigment atlas. TEXTURE6 is the atlas;
      // null-bind to the substrate so the sampler stays well-defined
      // when no pigment buffer is supplied. `u_pigmentAtlasReady`
      // gates whether the shader actually samples it; the splat-index
      // attribute is still uploaded so an existing per-instance
      // pointer stays valid when the atlas is unbound.
      const pigmentAtlas = options.pigmentAtlas ?? null
      const pigmentBatchCount = options.pigmentAtlasBatchCount ?? 0
      const pigmentTileSize = options.pigmentAtlasTileSize ?? 0
      gl.activeTexture(gl.TEXTURE6)
      gl.bindTexture(
        gl.TEXTURE_2D,
        pigmentAtlas?.handle ?? (options.substrate?.handle ?? null),
      )
      gl.uniform1i(program.uniform('u_pigmentAtlas'), 6)
      gl.uniform1i(program.uniform('u_pigmentAtlasReady'), pigmentAtlas ? 1 : 0)
      gl.uniform1f(program.uniform('u_pigmentAtlasBatchCount'),
        pigmentAtlas ? Math.max(1, pigmentBatchCount) : 1)
      gl.uniform1f(program.uniform('u_pigmentAtlasTileSize'),
        pigmentAtlas ? Math.max(1, pigmentTileSize) : 1)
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
