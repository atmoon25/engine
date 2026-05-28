import type { SurfaceChannelEncoding, SurfaceId } from './surface.js'

/** Result of sampling a surface at a document-space point. */
export type SurfaceSample = {
  readonly present: boolean
  readonly height: number      // 0..1
  readonly absorbency: number  // 0..1 (0=sealed, 1=blotter)
  readonly tooth: number       // 0..1 (0=paved, 1=rough)
  readonly weave: number       // 0..1 (0=isotropic, 1=woven)
  readonly encoding: SurfaceChannelEncoding
}

export type SurfaceSamplingParams = {
  readonly surfaceId: SurfaceId
  readonly surfaceScale: number    // larger = finer grain
  readonly surfaceStrength: number // 0=no influence, 1=full
  readonly surfaceRotation: number // radians, for canvas weave alignment
}

export interface SurfaceSampler {
  /** Sample at a document-space point. Returns sentinel if id is SURFACE_ID_NONE or unknown. */
  sample(point: { readonly x: number; readonly y: number }, params: SurfaceSamplingParams): SurfaceSample
}
