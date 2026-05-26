/**
 * Stateless per-pixel brush-contact evaluator.
 *
 * Pure functions, no mutable state. Computes geometric coverage,
 * shape mask alpha, brush-texture alpha, and mapping UVs for a single
 * stamp at a single document pixel.
 *
 * This is the canonical math kernel shared by CPU rasterizers,
 * material simulators, and (via codegen) GLSL wet-deposit shaders.
 */

import type { BrushDefinition, BrushTextureMapping } from '../types/brush.js'
import type { DocumentPoint } from '../types/primitives.js'
import type {
  ResolvedBrushCoverage,
  ResolvedBrushTextureCoverage,
} from '../engine/operations/brush-coverage-assets.js'
import {
  sampleAlphaSourceClamped,
  sampleAlphaSourceWrapped,
  sampleProceduralTextureAlpha,
} from '../engine/operations/brush-coverage-assets.js'
import { PROCEDURAL_TEXTURE_NATURAL_PERIOD } from '../engine/operations/stroke-coverage.js'

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

export const hardnessFalloff = (normalizedDist: number, hardness: number): number => {
  if (normalizedDist >= 1) return 0
  if (normalizedDist <= 0) return 1
  const hardCore = hardness
  if (normalizedDist <= hardCore) return 1
  const t = (normalizedDist - hardCore) / Math.max(1e-6, 1 - hardCore)
  const fall = 0.5 * (1 + Math.cos(Math.PI * t))
  return clamp01(fall)
}

/** Plan-4 alias for {@link hardnessFalloff}. */
export const evalHardnessFalloff = hardnessFalloff

/**
 * Per-pixel contact sample for a single stamp.
 *
 * `totalAlpha` is the product of the component alphas (geometric x shape x texture),
 * before the stamp-level opacity x strokeOpacity scalar is applied. Callers that
 * need the final coverage weight multiply `totalAlpha` by those scalars.
 */
export type CoverageSample = {
  /** Hardness falloff at this pixel inside the stamp footprint ([0,1]). */
  readonly geometricAlpha: number
  /** Custom tip mask alpha sampled in stamp-local UV ([0,1]). */
  readonly shapeAlpha: number
  /** Brush texture / grain alpha ([0,1]). */
  readonly textureAlpha: number
  /** geometric x shape x texture ([0,1]). */
  readonly totalAlpha: number
  /** Texture mapping coordinates in conceptual space (document pixels,
   *  stroke-local pixels, or stamp-normalized). */
  readonly textureMappingCoord: { u: number; v: number }
  /** PaintSource sampling coordinates in conceptual space. Same formulas
   *  as textureMappingCoord but driven by paintSamplingSpace instead of texture.mapping. */
  readonly paintSourceUv: { u: number; v: number }
}

/** Mapping space names used by both texture and paint-source UV computation. */
type EvalMappingSpace = 'document' | 'stroke' | 'stamp'

const toEvalSpace = (mapping: BrushTextureMapping): EvalMappingSpace => {
  if (mapping === 'document') return 'document'
  if (mapping === 'per-stroke') return 'stroke'
  if (mapping === 'per-stamp') return 'stamp'
  throw new Error(`evalContactAlpha: unsupported texture mapping "${mapping}"`)
}

/**
 * Compute a conceptual UV coordinate for a given mapping space.
 *
 *   - `document`  -> raw document pixel position
 *   - `stroke`    -> (cumulativeDistance + projection onto tangent, perpendicular distance)
 *   - `stamp`     -> raw document pixel offset from stamp center (for PaintSource) or
 *                    normalized offset (for texture).  This helper is shared; callers that
 *                    need the raw offset use it directly for PaintSource stamp mode.
 */
const computeMappingUv = (
  space: EvalMappingSpace,
  documentPixel: DocumentPoint,
  stamp: { position: DocumentPoint; size: number },
  cumulativeDistance: number,
  tangent: { dx: number; dy: number },
): { u: number; v: number } => {
  if (space === 'document') {
    return { u: documentPixel.x, v: documentPixel.y }
  }

  const dx = documentPixel.x - stamp.position.x
  const dy = documentPixel.y - stamp.position.y

  if (space === 'stroke') {
    const along = cumulativeDistance + (dx * tangent.dx + dy * tangent.dy)
    const perp = -dx * tangent.dy + dy * tangent.dx
    return { u: along, v: perp }
  }

  // stamp: PaintSource expects raw document-pixel offsets for stamp space.
  return { u: dx, v: dy }
}

/**
 * Evaluate the PaintSource UV at a document pixel for one stamp.
 *
 * Returns the conceptual UV coordinates used by PaintSource samplers.
 * For `stamp` space this is raw document-pixel offsets, matching the
 * existing `sampleAtPixelForStamp` behaviour.
 */
export function evalPaintSourceUv(
  paintSamplingSpace: 'document' | 'stroke' | 'stamp',
  documentPixel: DocumentPoint,
  stamp: { position: DocumentPoint; size: number },
  cumulativeDistance: number,
  tangent: { dx: number; dy: number },
): { u: number; v: number } {
  return computeMappingUv(paintSamplingSpace, documentPixel, stamp, cumulativeDistance, tangent)
}

/**
 * Evaluate brush-texture alpha and its conceptual UV at a document pixel
 * for one stamp, using the existing CPU texture-sampling rules.
 *
 * Callers should use {@link evalContactAlpha} for the full sample.
 */
export function evalTextureAlphaAndUv(
  tex: ResolvedBrushTextureCoverage,
  documentPixel: DocumentPoint,
  stamp: { position: DocumentPoint; size: number; rotation: number },
  cumulativeDistance: number,
  tangent: { dx: number; dy: number },
): { alpha: number; uv: { u: number; v: number } } {
  const naturalPeriod = tex.alpha?.width ?? PROCEDURAL_TEXTURE_NATURAL_PERIOD
  const scale = tex.scale ?? 1

  // Compute conceptual UV first (returned to caller).
  const uv = computeMappingUv(
    toEvalSpace(tex.mapping),
    documentPixel,
    stamp,
    cumulativeDistance,
    tangent,
  )

  // For actual sampling we need period-normalised coordinates.
  let su: number
  let sv: number

  if (tex.mapping === 'document') {
    const period = Math.max(1e-6, scale * naturalPeriod)
    su = documentPixel.x / period
    sv = documentPixel.y / period
  } else if (tex.mapping === 'per-stroke') {
    const period = Math.max(1e-6, scale * naturalPeriod)
    const dx = documentPixel.x - stamp.position.x
    const dy = documentPixel.y - stamp.position.y
    const along = cumulativeDistance + (dx * tangent.dx + dy * tangent.dy)
    const perp = -dx * tangent.dy + dy * tangent.dx
    su = along / period
    sv = perp / period
  } else {
    // per-stamp
    const period = Math.max(1e-6, scale * Math.max(1, stamp.size))
    const cos = Math.cos(stamp.rotation)
    const sin = Math.sin(stamp.rotation)
    const dx = documentPixel.x - stamp.position.x
    const dy = documentPixel.y - stamp.position.y
    const lx = dx * cos + dy * sin
    const ly = -dx * sin + dy * cos
    su = lx / period + 0.5
    sv = ly / period + 0.5
  }

  // Apply texture rotation if any.
  const texRot = tex.rotation ?? 0
  if (texRot !== 0) {
    const rc = Math.cos(texRot)
    const rs = Math.sin(texRot)
    const ru = su * rc + sv * rs
    const rv = -su * rs + sv * rc
    su = ru
    sv = rv
  }

  let a: number
  if (tex.alpha) {
    a = sampleAlphaSourceWrapped(tex.alpha, su, sv)
  } else {
    a = sampleProceduralTextureAlpha(tex.kind, su, sv)
  }

  if (tex.opacity >= 1) {
    return { alpha: a, uv }
  }
  const inv = 1 - tex.opacity
  return { alpha: inv + tex.opacity * a, uv }
}

/**
 * Evaluate brush-contact alpha at a document pixel for one stamp.
 *
 * Returns a {@link CoverageSample} with decomposed and total alpha.
 * `totalAlpha` does NOT include `stamp.opacity x strokeOpacity` — that
 * scalar is applied by the caller (e.g. the accumulator when writing
 * tile bytes).
 *
 * `stampIndex` is reserved for future use (e.g. per-stamp random seed
 * offsets) and currently unused.
 *
 * `textureMapping` overrides `brush.texture.mapping` when supplied.
 * This lets the accumulator pass the validated mapping instead of
 * re-reading it from the brush definition on every pixel.
 */
export function evalContactAlpha(
  brush: BrushDefinition,
  resolvedCoverage: ResolvedBrushCoverage | undefined,
  stamp: {
    position: DocumentPoint
    size: number
    rotation: number
    aspect: number
    opacity: number
  },
  documentPixel: DocumentPoint,
  stampIndex: number,
  cumulativeDistance: number,
  tangent: { dx: number; dy: number },
  paintSamplingSpace: 'document' | 'stroke' | 'stamp' = 'document',
  textureMapping?: BrushTextureMapping,
): CoverageSample {
  void stampIndex

  const radius = Math.max(0.5, stamp.size * 0.5)
  const aspect = stamp.aspect <= 0 ? 1 : stamp.aspect
  const halfX = radius
  const halfY = radius / Math.max(1e-6, aspect)

  const cos = Math.cos(stamp.rotation)
  const sin = Math.sin(stamp.rotation)

  const dxPx = documentPixel.x - stamp.position.x
  const dyPx = documentPixel.y - stamp.position.y

  // Inverse-rotate pixel offset into stamp-local frame.
  const lx = dxPx * cos + dyPx * sin
  const ly = -dxPx * sin + dyPx * cos

  const nx = lx * (1 / halfX)
  const ny = ly * (1 / halfY)
  const dist = Math.sqrt(nx * nx + ny * ny)

  // Geometric coverage (hardness falloff).
  const hardness = brush.shape.hardness ?? 0.4
  const geometricAlpha = hardnessFalloff(dist, hardness)

  const effectiveTextureMapping = textureMapping ?? brush.texture?.mapping

  if (geometricAlpha <= 0) {
    return {
      geometricAlpha: 0,
      shapeAlpha: 1,
      textureAlpha: 1,
      totalAlpha: 0,
      textureMappingCoord: computeMappingUv(
        effectiveTextureMapping ? toEvalSpace(effectiveTextureMapping) : 'document',
        documentPixel,
        stamp,
        cumulativeDistance,
        tangent,
      ),
      paintSourceUv: computeMappingUv(
        paintSamplingSpace,
        documentPixel,
        stamp,
        cumulativeDistance,
        tangent,
      ),
    }
  }

  // Shape alpha (custom tip mask).
  let shapeAlpha = 1
  const shapeAlphaSrc = resolvedCoverage?.shapeAlpha
  if (shapeAlphaSrc) {
    const u = (nx + 1) * 0.5
    const v = (ny + 1) * 0.5
    shapeAlpha = sampleAlphaSourceClamped(shapeAlphaSrc, u, v)
  }

  // Texture alpha and UV.
  let textureAlpha = 1
  let textureMappingCoord: { u: number; v: number } = computeMappingUv(
    effectiveTextureMapping ? toEvalSpace(effectiveTextureMapping) : 'document',
    documentPixel,
    stamp,
    cumulativeDistance,
    tangent,
  )

  const tex = resolvedCoverage?.texture
  if (tex) {
    const sampled = evalTextureAlphaAndUv(
      tex,
      documentPixel,
      stamp,
      cumulativeDistance,
      tangent,
    )
    textureAlpha = sampled.alpha
    textureMappingCoord = sampled.uv
  }

  const paintSourceUv = computeMappingUv(
    paintSamplingSpace,
    documentPixel,
    stamp,
    cumulativeDistance,
    tangent,
  )

  const totalAlpha = geometricAlpha * shapeAlpha * textureAlpha

  return {
    geometricAlpha,
    shapeAlpha,
    textureAlpha,
    totalAlpha,
    textureMappingCoord,
    paintSourceUv,
  }
}
