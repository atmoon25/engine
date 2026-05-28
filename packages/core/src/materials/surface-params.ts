import { SURFACE_ID_NONE } from '../types/surface.js'
import type { SurfaceSamplingParams } from '../types/surface-sampling.js'

/** Resolve surface layer params, applying defaults for absent values. */
export function resolveSurfaceLayerParams(
  params?: Partial<SurfaceSamplingParams>,
): SurfaceSamplingParams {
  return {
    surfaceId: params?.surfaceId ?? SURFACE_ID_NONE,
    surfaceScale: params?.surfaceScale ?? 1,
    surfaceStrength: params?.surfaceStrength ?? 1,
    surfaceRotation: params?.surfaceRotation ?? 0,
  }
}
