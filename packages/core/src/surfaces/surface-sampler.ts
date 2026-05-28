import { SURFACE_ID_NONE } from '../types/surface.js'
import type { SurfaceChannelEncoding, SurfaceId } from '../types/surface.js'
import type { SurfaceSample, SurfaceSampler, SurfaceSamplingParams } from '../types/surface-sampling.js'
import type { SurfaceRegistry } from './surface-registry.js'

const SENTINEL_SAMPLE: SurfaceSample = {
  present: false,
  height: 0.5,
  absorbency: 0.5,
  tooth: 0,
  weave: 0,
  encoding: 'legacy-height',
}

class SurfaceSamplerImpl implements SurfaceSampler {
  constructor(private readonly registry: SurfaceRegistry) {}

  sample(
    point: { readonly x: number; readonly y: number },
    params: SurfaceSamplingParams,
  ): SurfaceSample {
    if (params.surfaceId === SURFACE_ID_NONE) {
      return SENTINEL_SAMPLE
    }

    const reg = this.registry.get(params.surfaceId)
    if (!reg) {
      return SENTINEL_SAMPLE
    }

    if (!reg.procedural) {
      return SENTINEL_SAMPLE
    }

    const pixels = this.registry.getProceduralData(params.surfaceId)
    if (!pixels) {
      return SENTINEL_SAMPLE
    }

    const { width, height, encoding } = reg
    const { surfaceScale, surfaceStrength, surfaceRotation } = params

    // Compute sampling UV in document space, scaled
    let ux = point.x * surfaceScale
    let uy = point.y * surfaceScale

    // Apply rotation (counter-clockwise)
    if (surfaceRotation !== 0) {
      const cos = Math.cos(surfaceRotation)
      const sin = Math.sin(surfaceRotation)
      const rx = ux * cos - uy * sin
      const ry = ux * sin + uy * cos
      ux = rx
      uy = ry
    }

    // Periodic wrapping into texture space
    ux = ((ux % width) + width) % width
    uy = ((uy % height) + height) % height

    // Nearest-pixel sampling (intentional for Phase 5 — predictable, zero-cost per sample).
    // TODO(phase-6-crayon): Pixel-step artifacts at coarse surfaceScale may motivate
    // upgrading to bilinear filtered sampling. The crayon proof will be the first
    // consumer sensitive to per-pixel discontinuities.
    const cx = Math.floor(ux) % width
    const cy = Math.floor(uy) % height
    const idx = (cy * width + cx) * 4

    const rawR = pixels[idx]!
    const rawG = pixels[idx + 1]!
    const rawB = pixels[idx + 2]!
    const rawA = pixels[idx + 3]!

    // Decode channels based on encoding
    let heightVal: number
    let absorbencyVal: number
    let toothVal: number
    let weaveVal: number

    if (encoding === 'full-physical') {
      heightVal = rawR
      absorbencyVal = rawG
      toothVal = rawB
      weaveVal = rawA
    } else {
      // legacy-height: all channels identical, only height carries data
      heightVal = rawR
      absorbencyVal = 0.5
      toothVal = 0
      weaveVal = 0
    }

    // Apply surfaceStrength: neutral value + (raw - neutral) * strength
    // Neutral: height=0.5, absorbency=0.5, tooth=0, weave=0
    heightVal = 0.5 + (heightVal - 0.5) * surfaceStrength
    absorbencyVal = 0.5 + (absorbencyVal - 0.5) * surfaceStrength
    toothVal = toothVal * surfaceStrength
    weaveVal = weaveVal * surfaceStrength

    return {
      present: true,
      height: heightVal,
      absorbency: absorbencyVal,
      tooth: toothVal,
      weave: weaveVal,
      encoding,
    }
  }
}

export function createSurfaceSampler(registry: SurfaceRegistry): SurfaceSampler {
  return new SurfaceSamplerImpl(registry)
}
