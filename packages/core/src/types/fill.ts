import type { LayerId } from './ids.js'
import type { ColorRGBA, DocumentPoint, Rect } from './primitives.js'

/**
 * Defaults shared by the engine's bucket-fill primitive and any host
 * preset that wants to derive from them. Numbers are byte-space (0..255)
 * unless otherwise noted.
 *
 * The principle: keep the engine default conservative enough to avoid
 * leaking through anti-aliased line art, but forgiving enough for typical
 * canvas/WebGL edge pixels. Hosts in coloring-book mode should pass a
 * stricter `tolerance` and `alphaMaskThreshold`.
 */
export const DEFAULT_FILL_TOLERANCE = 24
export const DEFAULT_FILL_CONNECTIVITY: FillConnectivity = 'four-way'
export const DEFAULT_ALPHA_MASK_THRESHOLD = 128
export const DEFAULT_MAX_FILL_PIXELS = 4096 * 4096
export const DEFAULT_QUEUE_GROWTH_CHUNK = 8192
export const DEFAULT_FILL_LABEL = 'Bucket fill'

/**
 * Connectivity model for flood expansion. Four-way is safer for
 * coloring-book boundaries; eight-way is opt-in only because it can
 * leak diagonally through tiny corner gaps.
 */
export type FillConnectivity = 'four-way' | 'eight-way'

/**
 * v1 PaintSource — solid RGBA only. The discriminated-union shape leaves
 * room for `gradient` / `pattern` / `rainbow` sources later without
 * rewriting the public API.
 */
export type PaintSource =
  | { readonly kind: 'solid'; readonly color: ColorRGBA }

/**
 * Optional region constraint that restricts which pixels the fill is
 * allowed to mutate. `none` means unconstrained. Mask dimensions must
 * match the document/layer dimensions exactly — masks are not scaled,
 * cropped or guessed.
 */
export type FillConstraint =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'alpha-mask'
      readonly width: number
      readonly height: number
      readonly alpha: Uint8Array
      /** Pixels where alpha[idx] >= threshold are fillable. Default 128. */
      readonly threshold?: number
    }
  | {
      readonly kind: 'binary-mask'
      readonly width: number
      readonly height: number
      /** Non-zero values mark fillable pixels. */
      readonly data: Uint8Array
    }

export type FillAtPointInput = {
  /** Optional override; defaults to the document's active layer. */
  readonly layerId?: LayerId
  /** Document-space seed point. Floored to integer pixel coordinates. */
  readonly point: DocumentPoint
  readonly paint: PaintSource
  /** Per-channel byte tolerance. Default {@link DEFAULT_FILL_TOLERANCE}. */
  readonly tolerance?: number
  /** Default {@link DEFAULT_FILL_CONNECTIVITY}. */
  readonly connectivity?: FillConnectivity
  /** Default `{ kind: 'none' }`. */
  readonly constraint?: FillConstraint
  /** Hard upper bound on changed pixels. Default {@link DEFAULT_MAX_FILL_PIXELS}. */
  readonly maxPixels?: number
  /** History entry label. Default {@link DEFAULT_FILL_LABEL}. */
  readonly label?: string
}

export type FillSkippedReason =
  | 'outside_bounds'
  | 'blocked_by_constraint'
  | 'replacement_matches_target'
  | 'no_matching_pixels'
  | 'max_pixels_exceeded'

export type FillOperationResult = {
  readonly changedPixelCount: number
  readonly bounds: Rect | null
  readonly skippedReason?: FillSkippedReason
}
