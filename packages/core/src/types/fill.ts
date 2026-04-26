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
 * Forgiving secondary tolerance used during {@link FillAtPointInput.edgeExpand}
 * passes. Wide enough to absorb a typical anti-aliased halo at white-on-black
 * line art (gradient pixels up to ~38% gray) but far enough from dark line
 * colors that the line itself stays untouched.
 */
export const DEFAULT_EDGE_EXPAND_TOLERANCE = 96

/**
 * Brightness threshold (max-channel byte value) used by the line-gap
 * closure pre-pass to classify a pixel as "dark" (i.e. line) vs "bright"
 * (i.e. fillable). Pixels with all channels below this value are dark.
 * 128 is the natural midpoint — anything brighter than 50% gray is
 * considered fillable interior, anything darker is line.
 */
export const DEFAULT_LINE_GAP_DARK_THRESHOLD = 128

/**
 * Number of dark neighbors (out of 8 in a 3×3 kernel) required to
 * classify a bright pixel as "embedded inside a line" during the
 * line-gap closure pre-pass. 4/8 catches single bright dots and short
 * 1–2 px bright streaks inside a line without locking off ordinary AA
 * halo pixels (which typically have 2–3 dark neighbors at the boundary).
 */
export const DEFAULT_LINE_GAP_DARK_NEIGHBORS = 4

/**
 * Forgiving tolerance used by the speckle-fill post-pass. Wider than
 * edge-expand because speckles are typically interior bright specks
 * the line-gap pre-pass mistakenly locked, and they sit fully inside
 * the fill region — a wide tolerance is safe here because the
 * "surrounded by fill" check is the real gate.
 */
export const DEFAULT_SPECKLE_FILL_TOLERANCE = 160

/**
 * Number of filled neighbors (out of 8) a pixel needs to qualify for
 * speckle-fill absorption. 5/8 = "more than half surrounded by fill".
 * Higher values are more conservative but miss pixels at small notches
 * in the line; lower values risk eating into thin lines.
 */
export const DEFAULT_SPECKLE_FILL_NEIGHBORS = 5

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
  /**
   * Optional post-fill edge-expansion passes. After the strict tolerance
   * fill completes, the algorithm runs N additional 1-pixel dilation
   * passes that absorb pixels adjacent to the existing fill region whose
   * color matches the original target under {@link edgeExpandTolerance}.
   * This eats the 1–3 px white halo at anti-aliased line boundaries
   * without raising the primary tolerance (so thin lines stay safe).
   *
   * - `0` (default) preserves strict-tolerance spec semantics.
   * - `1` or `2` is enough for typical anti-aliased ink line art.
   *
   * Expansion respects {@link constraint} and {@link maxPixels}; if a
   * pass would push past `maxPixels`, the pass stops short rather than
   * failing. The main fill never partially commits.
   */
  readonly edgeExpand?: number
  /**
   * Forgiving byte-tolerance used during {@link edgeExpand} passes only.
   * Defaults to {@link DEFAULT_EDGE_EXPAND_TOLERANCE} (96). Higher values
   * eat more of the AA halo but risk touching the line itself.
   */
  readonly edgeExpandTolerance?: number
  /**
   * Optional preprocessing: identify bright pixels that are surrounded
   * by dark (line) neighbors and lock them off so fill cannot consume
   * them. This bridges sub-pixel gaps along sketchy / pencil strokes
   * where the brush leaves bright dots inside an otherwise solid line.
   *
   * - `0` (default) — disabled.
   * - `1` — single closure pass.
   * - `2+` — additional passes treat already-locked pixels as part of
   *   the line, which closes wider gaps (chains across 2-px streaks).
   */
  readonly lineGapClose?: number
  /**
   * Per-channel byte threshold below which a pixel is considered "dark"
   * (line) for the closure pre-pass. Defaults to
   * {@link DEFAULT_LINE_GAP_DARK_THRESHOLD} (128). Useful to lower for
   * artwork drawn with a soft / light pencil where line color rarely
   * gets darker than ~80.
   */
  readonly lineGapDarkThreshold?: number
  /**
   * Number of dark neighbors (out of 8) a bright pixel needs to be
   * classified as "embedded in the line" by the closure pre-pass.
   * Defaults to {@link DEFAULT_LINE_GAP_DARK_NEIGHBORS} (4). Lower
   * (3) catches specks at the line *edge* — pixels with only 3 dark
   * neighbors on the line-side and bright neighbors on the field-side.
   * Risk: locking too aggressively can pull the fill back from the
   * visual line edge. Combine with `edgeExpand` to keep the fill
   * looking flush.
   */
  readonly lineGapDarkNeighbors?: number
  /**
   * Optional final pass that absorbs unfilled pixels that are mostly
   * surrounded by already-filled neighbors. This recovers specks that
   * survive earlier passes — typically pixels that {@link lineGapClose}
   * locked as false positives at inside-corners of the line, where
   * after fill they end up sitting alone inside the filled region.
   *
   * Speckle-fill **ignores** {@link lockedPixels} (being surrounded by
   * fill is proof the lock was wrong) but still respects
   * {@link constraint} and the soft tolerance check, so it can't eat
   * the line itself.
   *
   * - `0` (default) — disabled.
   * - `1` is enough for almost all cases.
   * - `2+` chains for clusters of multiple adjacent specks.
   */
  readonly speckleFill?: number
  /**
   * Forgiving tolerance for the speckle-fill pass. Defaults to
   * {@link DEFAULT_SPECKLE_FILL_TOLERANCE} (160).
   */
  readonly speckleFillTolerance?: number
  /**
   * Filled-neighbor count (out of 8) required for a pixel to qualify
   * for speckle-fill. Defaults to {@link DEFAULT_SPECKLE_FILL_NEIGHBORS}
   * (5). Higher = more conservative.
   */
  readonly speckleFillNeighbors?: number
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
