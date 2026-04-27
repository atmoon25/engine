import type { LayerId } from './ids.js'
import type { ColorRGBA, DocumentPoint, Rect } from './primitives.js'
import type { RasterConstraint } from './constraint.js'

/**
 * Defaults shared by the engine's bucket-fill primitive and any host
 * preset that wants to derive from them. Numbers are byte-space (0..255)
 * unless otherwise noted.
 */
export const DEFAULT_FILL_TOLERANCE = 24
export const DEFAULT_FILL_CONNECTIVITY: FillConnectivity = 'four-way'
export const DEFAULT_ALPHA_MASK_THRESHOLD = 128
export const DEFAULT_MAX_FILL_PIXELS = 4096 * 4096
export const DEFAULT_QUEUE_GROWTH_CHUNK = 8192
export const DEFAULT_FILL_LABEL = 'Bucket fill'

/** Forgiving tolerance default for {@link FillEdgeExpansion}. */
export const DEFAULT_EDGE_EXPAND_TOLERANCE = 96

/** Brightness threshold default for {@link FillGapClosing}. */
export const DEFAULT_LINE_GAP_DARK_THRESHOLD = 128

/** Dark-neighbor count default for {@link FillGapClosing}. */
export const DEFAULT_LINE_GAP_DARK_NEIGHBORS = 4

/** Tolerance default for {@link FillSpeckleCleanup}. */
export const DEFAULT_SPECKLE_FILL_TOLERANCE = 160

/** Filled-neighbor count default for {@link FillSpeckleCleanup}. */
export const DEFAULT_SPECKLE_FILL_NEIGHBORS = 5

/**
 * Hard caps on per-pass counts. A misbehaving host can't ask for
 * `speckleCleanup.passes: 999` and walk the document N×9999 times.
 * Values above the caps are silently clamped (so callers never need
 * to error-handle the cap), and the cap is set high enough that
 * nothing legitimate ever runs into it.
 */
export const MAX_LINE_GAP_CLOSE_PASSES = 4
export const MAX_EDGE_EXPAND_PASSES = 4
export const MAX_SPECKLE_FILL_PASSES = 6

export type FillConnectivity = 'four-way' | 'eight-way'

/**
 * Discriminated paint source. v1 supported solid RGBA only; gradient
 * variants extend the union without breaking solid callers.
 *
 * Coordinates on gradients are document-space — multiple regions filled
 * with the same `LinearGradientPaintSource` therefore share one
 * continuous gradient. Demo UIs that want a region-local look should
 * derive `from` / `to` / `center` from the region bounds before passing
 * the source in.
 */
export type PaintSource =
  | SolidPaintSource
  | LinearGradientPaintSource
  | RadialGradientPaintSource
  | RainbowGradientPaintSource

export type SolidPaintSource = {
  readonly kind: 'solid'
  readonly color: ColorRGBA
}

export type LinearGradientPaintSource = {
  readonly kind: 'linear-gradient'
  readonly from: DocumentPoint
  readonly to: DocumentPoint
  readonly stops: readonly GradientStop[]
  readonly colorSpace?: GradientColorSpace
  readonly repeat?: GradientRepeatMode
}

export type RadialGradientPaintSource = {
  readonly kind: 'radial-gradient'
  readonly center: DocumentPoint
  readonly radius: number
  readonly stops: readonly GradientStop[]
  readonly colorSpace?: GradientColorSpace
  readonly repeat?: GradientRepeatMode
}

export type RainbowGradientPaintSource = {
  readonly kind: 'rainbow-gradient'
  readonly from: DocumentPoint
  readonly to: DocumentPoint
  readonly alpha?: number
  readonly repeat?: GradientRepeatMode
}

export type GradientStop = {
  readonly offset: number
  readonly color: ColorRGBA
}

export type GradientColorSpace = 'srgb' | 'linear-rgb'
export type GradientRepeatMode = 'clamp' | 'repeat' | 'mirror'

export const DEFAULT_GRADIENT_COLOR_SPACE: GradientColorSpace = 'srgb'
export const DEFAULT_GRADIENT_REPEAT_MODE: GradientRepeatMode = 'clamp'
export const DEFAULT_RAINBOW_ALPHA = 1

/**
 * Legacy fill constraint shape kept for backwards compatibility with
 * hosts that pass an inline alpha or binary buffer directly. The fill
 * op normalizes these into a {@link RasterConstraint} (`mask-inline`)
 * before calling the shared resolver, so there is exactly one mask
 * semantics path inside the engine.
 */
export type LegacyAlphaMaskFillConstraint = {
  readonly kind: 'alpha-mask'
  readonly width: number
  readonly height: number
  readonly alpha: Uint8Array
  /** Pixels where alpha[idx] >= threshold are fillable. Default 128. */
  readonly threshold?: number
}
export type LegacyBinaryMaskFillConstraint = {
  readonly kind: 'binary-mask'
  readonly width: number
  readonly height: number
  readonly data: Uint8Array
}

/**
 * Bucket-fill constraint. Unified with the engine-wide
 * {@link RasterConstraint} so a single mask system covers strokes,
 * fills, and future selection / stencil operations. Hosts that already
 * pass the legacy `alpha-mask` / `binary-mask` shapes keep working —
 * those values are normalized to `mask-inline` at the public boundary.
 *
 * Prefer `mask-ref` against {@link MaskAssetRegistry} for repeated use:
 * the engine pays the validate-and-copy cost once at registration, not
 * once per fill.
 */
export type FillConstraint =
  | RasterConstraint
  | LegacyAlphaMaskFillConstraint
  | LegacyBinaryMaskFillConstraint

/**
 * Pre-fill morphological-close pass. Identifies bright pixels mostly
 * surrounded by dark (line) neighbors and locks them off so the strict
 * fill cannot leak through sub-pixel gaps in sketchy / pencil strokes.
 */
export type FillGapClosing = {
  /** Number of closure passes. Clamped to [0, {@link MAX_LINE_GAP_CLOSE_PASSES}]. */
  readonly passes?: number
  /**
   * Per-channel byte threshold below which a pixel is considered
   * "dark" (line). Default {@link DEFAULT_LINE_GAP_DARK_THRESHOLD}.
   */
  readonly darkThreshold?: number
  /**
   * Number of dark neighbors (out of 8) needed for a bright pixel to
   * lock. Default {@link DEFAULT_LINE_GAP_DARK_NEIGHBORS}.
   */
  readonly darkNeighbors?: number
}

/**
 * Post-fill 1-pixel dilation passes. Each pass absorbs unfilled pixels
 * adjacent to the existing fill region whose color matches the original
 * target under a forgiving secondary tolerance. Used to eat the AA
 * halo that strict tolerance leaves at line boundaries without raising
 * the primary tolerance enough to leak.
 */
export type FillEdgeExpansion = {
  /** Number of dilation passes. Clamped to [0, {@link MAX_EDGE_EXPAND_PASSES}]. */
  readonly passes?: number
  /**
   * Forgiving byte tolerance applied during expansion. Default
   * {@link DEFAULT_EDGE_EXPAND_TOLERANCE}.
   */
  readonly tolerance?: number
}

/**
 * Final post-fill pass that recovers trapped specks — typically pixels
 * that {@link FillGapClosing} mistakenly locked at inside-corners of
 * the line and ended up sitting fully inside the filled region.
 *
 * Speckle cleanup IGNORES the line-gap lock (being surrounded by fill
 * is independent proof the lock was wrong) but still respects the
 * caller-supplied {@link FillConstraint} and the colour tolerance.
 */
export type FillSpeckleCleanup = {
  /** Number of speckle passes. Clamped to [0, {@link MAX_SPECKLE_FILL_PASSES}]. */
  readonly passes?: number
  /** Forgiving tolerance. Default {@link DEFAULT_SPECKLE_FILL_TOLERANCE}. */
  readonly tolerance?: number
  /**
   * Filled-neighbor count (out of 8) required to absorb a speck.
   * Default {@link DEFAULT_SPECKLE_FILL_NEIGHBORS}.
   */
  readonly filledNeighbors?: number
}

/**
 * The reusable knobs that define a fill "feel" — everything except the
 * call-site specifics (target layer, point, paint colour). Named
 * presets like {@link FILL_PRESET_GENERAL} are exactly this shape so
 * they can be spread into a {@link FillAtPointInput}.
 */
export type FillTuning = {
  readonly tolerance?: number
  readonly connectivity?: FillConnectivity
  readonly gapClosing?: FillGapClosing
  readonly edgeExpansion?: FillEdgeExpansion
  readonly speckleCleanup?: FillSpeckleCleanup
  readonly maxPixels?: number
}

export type FillAtPointInput = FillTuning & {
  /** Optional override; defaults to the document's active layer. */
  readonly layerId?: LayerId
  /** Document-space seed point. Floored to integer pixel coordinates. */
  readonly point: DocumentPoint
  readonly paint: PaintSource
  /** Default `{ kind: 'none' }`. */
  readonly constraint?: FillConstraint
  /** History entry label. Default {@link DEFAULT_FILL_LABEL}. */
  readonly label?: string
}

export type FillSkippedReason =
  | 'outside_bounds'
  | 'blocked_by_constraint'
  | 'replacement_matches_target'
  | 'no_matching_pixels'
  | 'max_pixels_exceeded'
  /** {@link DrawingEngine.fillRegionAtPoint} hit region id 0 (sentinel "no region"). */
  | 'no_region'
  /**
   * {@link DrawingEngine.fillRegion} requested a positive region id that
   * is not present in the supplied region map. No history is recorded.
   */
  | 'missing_region'

export type FillOperationResult = {
  readonly changedPixelCount: number
  readonly bounds: Rect | null
  readonly skippedReason?: FillSkippedReason
}

// ---------------------------------------------------------------------------
// Named presets
// ---------------------------------------------------------------------------
//
// Spread one of these into the call site to get a vetted "feel":
//
//   engine.fillAtPoint({ ...FILL_PRESET_GENERAL, point, paint })
//
// Each preset documents its intended use, safety profile, and the
// kind of artwork it suits. Hosts that want different numbers can
// override individual fields after the spread.

/**
 * Spec-strict fill. Equivalent to passing nothing at all — primary
 * tolerance only, no polish passes.
 *
 * - Safety: highest. Cannot leak through any gap the strict tolerance
 *   doesn't already pass.
 * - Visual quality: leaves the AA halo and any sub-pixel gaps in the
 *   line untouched.
 * - Use for: precise pixel artwork, pre-rendered line art, callers
 *   that need bit-for-bit deterministic output.
 */
export const FILL_PRESET_STRICT: FillTuning = Object.freeze({
  tolerance: DEFAULT_FILL_TOLERANCE,
  connectivity: DEFAULT_FILL_CONNECTIVITY,
  gapClosing: { passes: 0 },
  edgeExpansion: { passes: 0 },
  speckleCleanup: { passes: 0 },
})

/**
 * Default app bucket — moderate tolerance, single-pass edge cleanup.
 *
 * - Safety: low leak risk. No gap closure, so very thin artwork
 *   stays untouched.
 * - Visual quality: absorbs the immediate AA halo, leaves untouched
 *   any 2+ pixel gradient that isn't adjacent to the fill.
 * - Use for: clean digital artwork, vector-style line work, normal
 *   blank-canvas filling.
 */
export const FILL_PRESET_GENERAL: FillTuning = Object.freeze({
  tolerance: DEFAULT_FILL_TOLERANCE,
  connectivity: DEFAULT_FILL_CONNECTIVITY,
  gapClosing: { passes: 0 },
  edgeExpansion: { passes: 1, tolerance: DEFAULT_EDGE_EXPAND_TOLERANCE },
  speckleCleanup: { passes: 0 },
})

/**
 * Recommended bucket mode for sketchy / pencil / brush artwork — closes
 * sub-pixel gaps in the line and absorbs the AA halo without going
 * crazy with locks.
 *
 * - Safety: moderate. May very slightly overfill soft edges but won't
 *   eat thin lines.
 * - Visual quality: solid fill flush against the line, no halo, no
 *   stray specks for typical pencil strokes.
 * - Use for: hand-drawn artwork, default visible bucket mode in
 *   non-coloring-page hosts.
 */
export const FILL_PRESET_SKETCHY_LINE: FillTuning = Object.freeze({
  tolerance: DEFAULT_FILL_TOLERANCE,
  connectivity: DEFAULT_FILL_CONNECTIVITY,
  gapClosing: { passes: 2, darkThreshold: 176, darkNeighbors: 4 },
  edgeExpansion: { passes: 2, tolerance: 112 },
  speckleCleanup: { passes: 2, tolerance: 176, filledNeighbors: 5 },
})

/**
 * Maximum-cleanup mode — every polish dial pushed to or near its
 * documented cap. Designed as the most aggressive sane setting; the
 * pre-pass effectively dilates the line zone by a full pixel, polish
 * passes run to the cap, and the speckle tolerance is wide enough to
 * absorb anything that isn't pure ink.
 *
 * - Safety: lowest. WILL eat tiny details — 1-pixel ornaments, stipple,
 *   letterforms, fine ribbons of pen pressure. Test visually before
 *   shipping behind a user-visible bucket button.
 * - Visual quality: best gap-free finish on rough / sketchy line work.
 *   No surviving specks, no halo, gaps up to ~3 px wide get closed.
 * - Use for: dev / experimental "magic" bucket; hidden behind a
 *   power-user toggle. Not recommended as a default.
 */
export const FILL_PRESET_AGGRESSIVE_GAP_CLOSE: FillTuning = Object.freeze({
  tolerance: DEFAULT_FILL_TOLERANCE,
  connectivity: DEFAULT_FILL_CONNECTIVITY,
  gapClosing: { passes: 4, darkThreshold: 224, darkNeighbors: 2 },
  edgeExpansion: { passes: 4, tolerance: 160 },
  speckleCleanup: { passes: 6, tolerance: 240, filledNeighbors: 2 },
})

/**
 * Coloring-book preset — stricter primary tolerance, narrow AA halo
 * absorption, no gap closure or speckle cleanup. Pair with an
 * `alpha-mask` constraint at threshold 160 for "fill inside this
 * region" behaviour.
 *
 * - Safety: very high. Won't leak through anti-aliased line art,
 *   won't touch fuzzy mask boundary pixels.
 * - Visual quality: snug fill inside printed line art.
 * - Use for: coloring-page hosts (Drawtopia coloring mode, etc.).
 */
export const FILL_PRESET_COLORING_PAGE: FillTuning = Object.freeze({
  tolerance: 18,
  connectivity: DEFAULT_FILL_CONNECTIVITY,
  gapClosing: { passes: 0 },
  edgeExpansion: { passes: 1, tolerance: 80 },
  speckleCleanup: { passes: 0 },
})

/** Recommended host-side alpha-mask threshold for {@link FILL_PRESET_COLORING_PAGE}. */
export const COLORING_PAGE_ALPHA_MASK_THRESHOLD = 160
