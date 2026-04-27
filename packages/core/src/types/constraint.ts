import type { LayerId } from './ids.js'
import type { RegionId, RegionMapId } from './region-map.js'

/**
 * Engine-native raster constraint system. A {@link RasterConstraint} is the
 * rule a single operation (stroke, fill, future selection / stencil) wants
 * applied; a {@link ResolvedRasterConstraint} is the locked binary mask the
 * engine carries through the operation. Hosts pass either an inline source
 * or a {@link MaskAssetId} pointing at a {@link MaskAssetRegistry} entry —
 * the engine never holds long-lived references into host buffers.
 *
 * This is intentionally renderer-agnostic. Stroke ops apply it at composite/
 * write time; fill ops apply it during traversal. Future shape rasterisers
 * apply it at the rasterise step. See `docs/constraints.md`.
 */

/** Stable id for a registered {@link MaskAssetRegistry} entry. */
export type MaskAssetId = string

/**
 * 'inside' (default): the source mask defines pixels the operation MAY
 * touch — everything outside is locked.
 * 'outside': inverts the source — the mask defines pixels the operation
 * MAY NOT touch.
 */
export type ConstraintMode = 'inside' | 'outside'

/**
 * Channel selector for {@link RgbaMaskSource}. Defaults to 'alpha'. Luminance
 * is the standard Rec. 709 mix.
 */
export type MaskChannel =
  | 'alpha'
  | 'luminance'
  | 'red'
  | 'green'
  | 'blue'

/**
 * Pre-resolved binary mask. One byte per pixel, row-major, length
 * `width * height`. Any non-zero byte means "allowed by source"; the
 * surrounding {@link RasterConstraint.mode} decides whether allowed-by-source
 * means inside or outside.
 */
export type BinaryMaskSource = {
  readonly kind: 'binary-mask'
  readonly width: number
  readonly height: number
  readonly data: Uint8Array
}

/**
 * Single-channel alpha source. Length `width * height`. Pixels with
 * `alpha[i] >= threshold` are allowed by the source.
 */
export type AlphaMaskSource = {
  readonly kind: 'alpha-mask'
  readonly width: number
  readonly height: number
  readonly alpha: Uint8Array
  /** Default {@link DEFAULT_ALPHA_MASK_THRESHOLD}. */
  readonly threshold?: number
}

/**
 * RGBA8 source. Length `width * height * 4`. The configured channel is
 * extracted (luminance if requested) and thresholded.
 */
export type RgbaMaskSource = {
  readonly kind: 'rgba-mask'
  readonly width: number
  readonly height: number
  readonly pixels: Uint8Array
  /** Default {@link DEFAULT_MASK_CHANNEL}. */
  readonly channel?: MaskChannel
  /** Default {@link DEFAULT_ALPHA_MASK_THRESHOLD}. */
  readonly threshold?: number
}

export type RasterMaskSource =
  | BinaryMaskSource
  | AlphaMaskSource
  | RgbaMaskSource

/**
 * Operation-time constraint. The engine resolves this into a
 * {@link ResolvedRasterConstraint} at op start; from that point on the
 * mask buffer is owned by the operation and untouched by host mutation.
 */
/**
 * Region-map constraint. Resolves into the same `kind: 'mask'`
 * {@link ResolvedRasterConstraint} shape `mask-inline` / `mask-ref`
 * produce — the binary mask layer is `data[i] === regionId ? 1 : 0`.
 * `mode` follows the engine-wide convention: `inside` (default) limits
 * the operation to the target region, `outside` excludes it.
 *
 * See `docs/region-maps.md`.
 */
export type RegionConstraint = {
  readonly kind: 'region-ref'
  readonly regionMapId: RegionMapId
  readonly regionId: RegionId
  /** Default {@link DEFAULT_CONSTRAINT_MODE}. */
  readonly mode?: ConstraintMode
}

export type RasterConstraint =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'mask-inline'
      readonly source: RasterMaskSource
      /** Default {@link DEFAULT_CONSTRAINT_MODE}. */
      readonly mode?: ConstraintMode
    }
  | {
      readonly kind: 'mask-ref'
      readonly maskId: MaskAssetId
      /** Default {@link DEFAULT_CONSTRAINT_MODE}. */
      readonly mode?: ConstraintMode
    }
  | RegionConstraint
  /**
   * Reserved. v1 returns `unsupported_feature` at resolve time — see
   * docs/constraints.md "Future work" for the intended semantics.
   */
  | {
      readonly kind: 'alpha-lock'
      readonly sourceLayerId?: LayerId
      readonly threshold?: number
    }

/**
 * Locked, copy-owned constraint produced by the resolver. Operations
 * reading this never look back at host buffers; mutations to the
 * original source after this point cannot affect the in-flight op.
 */
export type ResolvedRasterConstraint =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'mask'
      readonly width: number
      readonly height: number
      /**
       * Binary resolved mask, row-major, one byte per pixel.
       * 1 = source mask allows this pixel.
       * 0 = source mask blocks this pixel.
       * `mode` decides whether allowed means inside or outside.
       */
      readonly data: Uint8Array
      readonly mode: ConstraintMode
      readonly source: 'inline' | 'asset' | 'region'
      readonly maskId?: MaskAssetId
      readonly regionMapId?: RegionMapId
      readonly regionId?: RegionId
    }
  | {
      readonly kind: 'alpha-lock'
      readonly sourceLayerId: LayerId
      readonly threshold: number
    }

// ---------------------------------------------------------------------------
// Defaults

/** Default mode for {@link RasterConstraint}: 'inside' = paint where mask = 1. */
export const DEFAULT_CONSTRAINT_MODE: ConstraintMode = 'inside'

/** Default channel for {@link RgbaMaskSource}: alpha. */
export const DEFAULT_MASK_CHANNEL: MaskChannel = 'alpha'

/**
 * Default threshold for alpha / rgba sources. 128 is the median of the
 * 8-bit range and matches the engine-wide raster-mask convention.
 */
export const DEFAULT_ALPHA_MASK_THRESHOLD = 128

/**
 * Recommended host-side threshold for printed coloring-page line art —
 * leans stricter than the default so anti-aliased line edges land on the
 * "blocked" side of the cut. Hosts pass this when registering / inlining
 * a mask sourced from a coloring-book region map.
 */
export const DEFAULT_COLORING_PAGE_ALPHA_MASK_THRESHOLD = 160

/**
 * Default threshold for the (reserved) alpha-lock constraint. v1 is a
 * stub; the value is documented for forward compatibility.
 */
export const DEFAULT_ALPHA_LOCK_THRESHOLD = 1
