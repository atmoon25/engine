/**
 * Material Substrate types — reusable surface/substrate foundation
 * for the Drawing Engine.
 *
 * A Substrate is a document-fixed material surface with TWO tracks:
 *
 *   1. **Visual track** — what the blank document looks like. Base color
 *      (RGB), height-modulated luminance bump, fiber detail, warmth shift.
 *      Rendered as the document background.
 *
 *   2. **Interaction track** — what brushes/materials react to. Four
 *      independent channels packed into the RGBA texture:
 *        R = height (tooth peaks/valleys for crayon catch, pencil skip)
 *        G = absorbency (water uptake speed)
 *        B = roughness / friction (chalk grab, marker drag)
 *        A = weave direction anisotropy (canvas thread direction)
 *
 * These are generated from the same preset, sharing scale/seed/identity,
 * but modeled as DISTINCT outputs of the substrate system — never
 * collapsed into one flat texture.
 *
 * Every SubstrateDefinition produces a Float32Array RGBA texture via
 * a procedural generator. The visual track samples the R channel
 * (height) + base color. The interaction track provides all 4 channels
 * to brush/material code.
 *
 * Backward compatibility: substrates with `legacy: true` replicate the
 * R channel across G/B/A, matching the "legacy height-map" encoding
 * detected by SurfaceRegistry.
 */

// =============================================================================
// Channel noise generation parameters
// =============================================================================

/**
 * Per-channel noise generation configuration for a substrate.
 * Each of the four interaction channels (height, absorbency, tooth, weave)
 * has its own config, producing independent fractal noise with distinct
 * character.
 */
export type SubstrateChannelConfig = {
  /** Number of noise octaves. 3–6. More octaves = richer micro-detail. */
  readonly octaves: number
  /** Base frequency of the first octave. 1.0–8.0. Higher = finer grain. */
  readonly frequencyBase: number
  /** Amplitude persistence per octave. 0.4–0.7. Higher = more high-freq detail. */
  readonly persistence: number
  /** Frequency multiplier per octave. 1.8–2.3. Higher = more octave spread. */
  readonly lacunarity: number
  /** DOMAIN rotation angle in radians applied per octave for anti-tiling.
   * Each octave's UV is rotated by `domainRotation * octaveIndex` before
   * sampling, breaking alignment between octave lattices and preventing
   * visible tile boundaries. */
  readonly domainRotation: number
  /** Contrast curve strength 0.0–1.0. Applied as a smoothstep contrast
   * to the channel's noise output. 0 = linear, 1 = hard threshold. */
  readonly contrast: number
  /** Bias offset -0.5 to 0.5. Shifts the channel's noise baseline.
   * Negative = darker/deeper valleys, Positive = lighter/higher peaks. */
  readonly offset: number
}

// =============================================================================
// Visual appearance parameters
// =============================================================================

/**
 * Visual appearance parameters for blank substrate rendering.
 * These control what the document looks like before any strokes exist —
 * the subtle tonal variation, fiber detail, and color temperature
 * that make the substrate feel like a real material surface.
 */
export type SubstrateVisualParams = {
  /** Base color as RGB tuple in [0, 1]. e.g. [0.96, 0.94, 0.90] for
   * sketchbook paper, [0.98, 0.97, 0.95] for smooth drawing paper. */
  readonly baseColor: readonly [number, number, number]
  /** Height bump strength 0.0–1.0. Controls how much the height channel
   * modulates the base color luminance. 0 = flat color, 1 = full modulation. */
  readonly heightStrength: number
  /** Scale of visible fiber detail 1.0–10.0. Higher = finer fiber texture. */
  readonly fiberScale: number
  /** Fiber direction in radians, or null for isotropic (no directional fiber).
   * Used for paper grain direction, canvas weave, etc. */
  readonly fiberDirection: number | null
  /** Fiber detail visibility 0.0–1.0. How strongly fiber detail shows
   * in the visual rendering. 0 = no visible fiber. */
  readonly fiberStrength: number
  /** Color temperature warmth 0.0–1.0. 0 = cool (blue-white),
   * 0.5 = neutral, 1.0 = warm (yellow-cream). Adds subtle tint variation. */
  readonly warmth: number
}

// =============================================================================
// Substrate definition
// =============================================================================

/**
 * A complete substrate preset definition.
 *
 * This is the core model: a substrate has visual appearance params AND
 * four independent channel noise configs. The procedural generator uses
 * this definition to produce the RGBA texture that serves both the
 * visual rendering and brush interaction data.
 *
 * Design principle: Visual appearance and interaction data share the
 * same preset identity but are modeled as DISTINCT outputs. They are
 * NOT collapsed into one flat texture.
 */
export type SubstrateDefinition = {
  /** Unique preset identifier. Matches pattern 'substrate-{material-type}'. */
  readonly id: SubstratePresetId
  /** Human-readable name for UI display. */
  readonly name: string
  /** Visual appearance params for blank-document rendering. */
  readonly visual: SubstrateVisualParams
  /** Per-channel noise generation configs for the interaction RGBA texture. */
  readonly channel: {
    readonly height: SubstrateChannelConfig
    readonly absorbency: SubstrateChannelConfig
    readonly tooth: SubstrateChannelConfig
    readonly weave: SubstrateChannelConfig
  }
  /** Generation resolution in pixels. Default 1024.
   * Larger = less visible tiling at the cost of more memory.
   * Minimum 512, maximum 4096. */
  readonly tileSize: number
  /** Legacy compatibility mode. When true, all 4 RGBA channels carry
   * the same height data (R repeated), matching the SurfaceRegistry's
   * 'legacy-height' encoding. Modern presets set this to false. */
  readonly legacy: boolean
}

// =============================================================================
// Preset identifiers
// =============================================================================

/** Smooth drawing paper — bright white, nearly flat, fine-line work. */
export const SUBSTRATE_SMOOTH_DRAWING = 'substrate-smooth-drawing'

/** Sketchbook paper — warm off-white, slight tooth, friendly for sketching. */
export const SUBSTRATE_SKETCHBOOK = 'substrate-sketchbook'

/** Hot press watercolor paper — bright white, fine grain, smooth finish. */
export const SUBSTRATE_HOTPRESS_WATERCOLOR = 'substrate-hotpress-watercolor'

/** Cold press watercolor paper — warm white, visible tooth, organic grain. */
export const SUBSTRATE_COLDPRESS_WATERCOLOR = 'substrate-coldpress-watercolor'

/** Rough watercolor paper — cream, pronounced texture, deep valleys. */
export const SUBSTRATE_ROUGH_WATERCOLOR = 'substrate-rough-watercolor'

/** Fine canvas / painted canvas substrate — woven thread pattern. */
export const SUBSTRATE_FINE_CANVAS = 'substrate-fine-canvas'

/** Illustration board / smooth board — hard, smooth, non-absorbent. */
export const SUBSTRATE_ILLUSTRATION_BOARD = 'substrate-illustration-board'

/**
 * Union of all built-in substrate preset IDs.
 * Extensible — host code can register custom substrates with arbitrary IDs.
 */
export type SubstratePresetId =
  | typeof SUBSTRATE_SMOOTH_DRAWING
  | typeof SUBSTRATE_SKETCHBOOK
  | typeof SUBSTRATE_HOTPRESS_WATERCOLOR
  | typeof SUBSTRATE_COLDPRESS_WATERCOLOR
  | typeof SUBSTRATE_ROUGH_WATERCOLOR
  | typeof SUBSTRATE_FINE_CANVAS
  | typeof SUBSTRATE_ILLUSTRATION_BOARD

/**
 * Array of all built-in substrate preset ID constants.
 */
export const SUBSTRATE_PRESET_IDS: readonly SubstratePresetId[] = [
  SUBSTRATE_SMOOTH_DRAWING,
  SUBSTRATE_SKETCHBOOK,
  SUBSTRATE_HOTPRESS_WATERCOLOR,
  SUBSTRATE_COLDPRESS_WATERCOLOR,
  SUBSTRATE_ROUGH_WATERCOLOR,
  SUBSTRATE_FINE_CANVAS,
  SUBSTRATE_ILLUSTRATION_BOARD,
]
