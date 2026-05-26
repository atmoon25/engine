/**
 * Built-in substrate preset definitions.
 *
 * Each preset is a fully-formed SubstrateDefinition with visual appearance
 * params AND four independent channel noise configs. The procedural
 * generator uses these to produce the RGBA texture.
 *
 * Every preset is designed to feel like a real, distinct material surface —
 * not a grey noise overlay. Visual and interaction tracks are independently
 * tuned per preset.
 *
 * Legacy presets (smooth-drawing, rough-watercolor) set `legacy: true` so
 * all 4 channels carry identical height data, matching the SurfaceRegistry's
 * 'legacy-height' encoding for backward compatibility with watercolor
 * paper behavior.
 */

import type { SubstrateDefinition } from '../types/substrate.js'
import {
  SUBSTRATE_SMOOTH_DRAWING,
  SUBSTRATE_SKETCHBOOK,
  SUBSTRATE_HOTPRESS_WATERCOLOR,
  SUBSTRATE_COLDPRESS_WATERCOLOR,
  SUBSTRATE_ROUGH_WATERCOLOR,
  SUBSTRATE_FINE_CANVAS,
  SUBSTRATE_ILLUSTRATION_BOARD,
} from '../types/substrate.js'

// =============================================================================
// 1. Smooth Drawing Paper
// =============================================================================
// Bright white, nearly flat surface. Engineered for fine-line pencil/ink work.
// Minimal tooth, very low absorbency, no visible fiber direction.

const smoothDrawing: SubstrateDefinition = {
  id: SUBSTRATE_SMOOTH_DRAWING,
  name: 'Smooth Drawing Paper',
  visual: {
    baseColor: [0.98, 0.97, 0.95] as const,
    heightStrength: 0.15,
    fiberScale: 1.5,
    fiberDirection: null,
    fiberStrength: 0.3,
    warmth: 0.45,
  },
  channel: {
    height: { octaves: 3, frequencyBase: 4.0, persistence: 0.45, lacunarity: 2.0, domainRotation: 0.3, contrast: 0.3, offset: 0.0 },
    absorbency: { octaves: 3, frequencyBase: 4.0, persistence: 0.45, lacunarity: 2.0, domainRotation: 0.3, contrast: 0.3, offset: 0.0 },
    tooth: { octaves: 3, frequencyBase: 4.0, persistence: 0.45, lacunarity: 2.0, domainRotation: 0.3, contrast: 0.3, offset: 0.0 },
    weave: { octaves: 3, frequencyBase: 4.0, persistence: 0.45, lacunarity: 2.0, domainRotation: 0.3, contrast: 0.3, offset: 0.0 },
  },
  tileSize: 1024,
  legacy: true,
}

// =============================================================================
// 2. Sketchbook Paper
// =============================================================================
// Warm off-white with slight tooth. Slight fiber direction for organic feel.
// Moderate absorbency — good for sketching with markers or light washes.

const sketchbook: SubstrateDefinition = {
  id: SUBSTRATE_SKETCHBOOK,
  name: 'Sketchbook Paper',
  visual: {
    baseColor: [0.96, 0.94, 0.90] as const,
    heightStrength: 0.25,
    fiberScale: 2.5,
    fiberDirection: 0.1745, // ~10° for subtle directional bias
    fiberStrength: 0.5,
    warmth: 0.65,
  },
  channel: {
    height: { octaves: 4, frequencyBase: 3.0, persistence: 0.5, lacunarity: 2.0, domainRotation: 0.5, contrast: 0.4, offset: 0.0 },
    absorbency: { octaves: 4, frequencyBase: 3.5, persistence: 0.5, lacunarity: 2.1, domainRotation: 0.6, contrast: 0.35, offset: 0.0 },
    tooth: { octaves: 4, frequencyBase: 3.0, persistence: 0.5, lacunarity: 2.0, domainRotation: 0.5, contrast: 0.4, offset: 0.0 },
    weave: { octaves: 3, frequencyBase: 2.0, persistence: 0.4, lacunarity: 1.9, domainRotation: 0.25, contrast: 0.2, offset: 0.0 },
  },
  tileSize: 1024,
  legacy: false,
}

// =============================================================================
// 3. Hot Press Watercolor Paper
// =============================================================================
// Bright white, fine grain, smooth finish. Controlled absorbency for even
// watercolor washes. Fine detail — good for botanical/architectural work.

const hotpressWatercolor: SubstrateDefinition = {
  id: SUBSTRATE_HOTPRESS_WATERCOLOR,
  name: 'Hot Press Watercolor Paper',
  visual: {
    baseColor: [0.97, 0.96, 0.93] as const,
    heightStrength: 0.25,
    fiberScale: 3.5,
    fiberDirection: null,
    fiberStrength: 0.4,
    warmth: 0.50,
  },
  channel: {
    height: { octaves: 5, frequencyBase: 5.0, persistence: 0.5, lacunarity: 2.1, domainRotation: 0.7, contrast: 0.35, offset: 0.0 },
    absorbency: { octaves: 5, frequencyBase: 5.5, persistence: 0.5, lacunarity: 2.1, domainRotation: 0.8, contrast: 0.3, offset: 0.1 },
    tooth: { octaves: 5, frequencyBase: 5.0, persistence: 0.5, lacunarity: 2.1, domainRotation: 0.7, contrast: 0.35, offset: 0.0 },
    weave: { octaves: 4, frequencyBase: 3.0, persistence: 0.45, lacunarity: 2.0, domainRotation: 0.4, contrast: 0.2, offset: 0.0 },
  },
  tileSize: 1024,
  legacy: false,
}

// =============================================================================
// 4. Cold Press Watercolor Paper
// =============================================================================
// Warm white, visible tooth, organic grain. Classic watercolor paper with
// interesting pigment granulation and bloom behavior.

const coldpressWatercolor: SubstrateDefinition = {
  id: SUBSTRATE_COLDPRESS_WATERCOLOR,
  name: 'Cold Press Watercolor Paper',
  visual: {
    baseColor: [0.95, 0.93, 0.88] as const,
    heightStrength: 0.40,
    fiberScale: 4.0,
    fiberDirection: null,
    fiberStrength: 0.55,
    warmth: 0.70,
  },
  channel: {
    height: { octaves: 5, frequencyBase: 3.0, persistence: 0.55, lacunarity: 2.1, domainRotation: 0.8, contrast: 0.45, offset: 0.0 },
    absorbency: { octaves: 5, frequencyBase: 3.5, persistence: 0.55, lacunarity: 2.2, domainRotation: 0.9, contrast: 0.4, offset: 0.1 },
    tooth: { octaves: 5, frequencyBase: 3.0, persistence: 0.55, lacunarity: 2.1, domainRotation: 0.8, contrast: 0.45, offset: 0.0 },
    weave: { octaves: 4, frequencyBase: 2.0, persistence: 0.45, lacunarity: 2.0, domainRotation: 0.5, contrast: 0.25, offset: 0.0 },
  },
  tileSize: 1024,
  legacy: false,
}

// =============================================================================
// 5. Rough Watercolor Paper
// =============================================================================
// Cream, pronounced texture, deep valleys. Heavy texture for dramatic pigment
// granulation and interesting bloom patterns.

const roughWatercolor: SubstrateDefinition = {
  id: SUBSTRATE_ROUGH_WATERCOLOR,
  name: 'Rough Watercolor Paper',
  visual: {
    baseColor: [0.93, 0.90, 0.85] as const,
    heightStrength: 0.55,
    fiberScale: 3.0,
    fiberDirection: null,
    fiberStrength: 0.6,
    warmth: 0.75,
  },
  channel: {
    height: { octaves: 6, frequencyBase: 2.5, persistence: 0.6, lacunarity: 2.2, domainRotation: 0.9, contrast: 0.5, offset: 0.0 },
    absorbency: { octaves: 6, frequencyBase: 3.0, persistence: 0.6, lacunarity: 2.3, domainRotation: 1.0, contrast: 0.45, offset: 0.1 },
    tooth: { octaves: 6, frequencyBase: 2.5, persistence: 0.6, lacunarity: 2.2, domainRotation: 0.9, contrast: 0.5, offset: 0.0 },
    weave: { octaves: 4, frequencyBase: 1.5, persistence: 0.45, lacunarity: 2.0, domainRotation: 0.5, contrast: 0.25, offset: 0.0 },
  },
  tileSize: 1024,
  legacy: false,
}

// =============================================================================
// 6. Fine Canvas / Painted Canvas
// =============================================================================
// Warm cream, woven thread pattern visible. Sized canvas for oil/acrylic —
// low absorbency, moderate tooth, strong directional weave.

const fineCanvas: SubstrateDefinition = {
  id: SUBSTRATE_FINE_CANVAS,
  name: 'Fine Canvas',
  visual: {
    baseColor: [0.92, 0.89, 0.84] as const,
    heightStrength: 0.50,
    fiberScale: 1.5,
    fiberDirection: 0.7854, // ~45° typical canvas thread angle
    fiberStrength: 0.75,
    warmth: 0.70,
  },
  channel: {
    height: { octaves: 4, frequencyBase: 3.0, persistence: 0.5, lacunarity: 2.0, domainRotation: 0.5, contrast: 0.5, offset: 0.0 },
    absorbency: { octaves: 4, frequencyBase: 2.0, persistence: 0.45, lacunarity: 2.0, domainRotation: 0.6, contrast: 0.3, offset: -0.1 },
    tooth: { octaves: 4, frequencyBase: 3.0, persistence: 0.5, lacunarity: 2.0, domainRotation: 0.5, contrast: 0.45, offset: 0.0 },
    weave: { octaves: 5, frequencyBase: 6.0, persistence: 0.55, lacunarity: 2.1, domainRotation: 0.9, contrast: 0.6, offset: 0.1 },
  },
  tileSize: 1024,
  legacy: false,
}

// =============================================================================
// 7. Illustration Board / Smooth Board
// =============================================================================
// Bright white, very smooth, slight stipple. Hard non-absorbent surface
// ideal for ink, marker, airbrush. Minimal texture influence.

const illustrationBoard: SubstrateDefinition = {
  id: SUBSTRATE_ILLUSTRATION_BOARD,
  name: 'Illustration Board',
  visual: {
    baseColor: [0.98, 0.97, 0.96] as const,
    heightStrength: 0.10,
    fiberScale: 1.0,
    fiberDirection: null,
    fiberStrength: 0.2,
    warmth: 0.45,
  },
  channel: {
    height: { octaves: 3, frequencyBase: 6.0, persistence: 0.4, lacunarity: 1.9, domainRotation: 0.2, contrast: 0.2, offset: 0.0 },
    absorbency: { octaves: 3, frequencyBase: 5.0, persistence: 0.4, lacunarity: 1.9, domainRotation: 0.3, contrast: 0.2, offset: -0.15 },
    tooth: { octaves: 3, frequencyBase: 6.0, persistence: 0.4, lacunarity: 1.9, domainRotation: 0.2, contrast: 0.2, offset: 0.0 },
    weave: { octaves: 2, frequencyBase: 3.0, persistence: 0.35, lacunarity: 1.8, domainRotation: 0.1, contrast: 0.1, offset: 0.0 },
  },
  tileSize: 1024,
  legacy: false,
}

// =============================================================================
// Exports
// =============================================================================

/**
 * Array of all 7 built-in substrate preset definitions.
 */
export const BUILTIN_SUBSTRATE_PRESETS: readonly SubstrateDefinition[] = [
  smoothDrawing,
  sketchbook,
  hotpressWatercolor,
  coldpressWatercolor,
  roughWatercolor,
  fineCanvas,
  illustrationBoard,
]

/** Export each preset individually for direct reference. */
export const SMOOTH_DRAWING_PRESET = smoothDrawing
export const SKETCHBOOK_PRESET = sketchbook
export const HOTPRESS_WATERCOLOR_PRESET = hotpressWatercolor
export const COLDPRESS_WATERCOLOR_PRESET = coldpressWatercolor
export const ROUGH_WATERCOLOR_PRESET = roughWatercolor
export const FINE_CANVAS_PRESET = fineCanvas
export const ILLUSTRATION_BOARD_PRESET = illustrationBoard
