import {
  type BrushDefinition,
  eraserPreset,
  markerPreset,
  pencilPreset,
} from '@drawtopia/engine-core'

/**
 * UI brush families. Each family groups brush presets that share a feel
 * (Sketch is dry-media, Acrylic is opaque paint, Watercolor is transparent
 * pigment). The family switcher in the toolbar swaps the visible preset
 * buttons; the eraser is shared across families and lives outside this list.
 */
export type BrushFamily = {
  readonly id: string
  readonly label: string
  readonly description: string
  readonly presets: readonly BrushDefinition[]
}

const acrylicRound: BrushDefinition = {
  id: 'preset-acrylic-round',
  name: 'Round',
  family: 'acrylic',
  description: 'Smooth round brush with full opacity, ideal for confident shapes.',
  stamp: { size: 24, opacity: 1 },
  path: {
    spacing: { base: 0.06, minDistance: 0.5 },
    smoothing: { mode: 'ema', amount: 0.45 },
  },
  shape: { kind: 'soft-circle', hardness: 0.85 },
  dynamics: {
    pressure: { sizeInfluence: 0.45, opacityInfluence: 0.1 },
  },
  composite: { strokeOpacity: 1 },
  material: { family: 'acrylic' },
}

const acrylicFlat: BrushDefinition = {
  id: 'preset-acrylic-flat',
  name: 'Flat',
  family: 'acrylic',
  description: 'Textured flat brush with grain and a scattered, painterly edge.',
  stamp: { size: 30, opacity: 0.95 },
  path: {
    spacing: { base: 0.18, minDistance: 1 },
    smoothing: { mode: 'ema', amount: 0.35 },
  },
  shape: { kind: 'soft-circle', hardness: 0.55, aspectRatio: 0.4 },
  texture: {
    kind: 'grain',
    mapping: 'rolling',
    scale: 1.2,
  },
  dynamics: {
    pressure: { sizeInfluence: 0.4, opacityInfluence: 0.25 },
    jitter: { position: 0.5, size: 0.1, rotation: 0.2 },
    curves: [
      {
        source: 'speed',
        target: 'scatter',
        points: [
          { input: 0, output: 0 },
          { input: 0.5, output: 0.15 },
          { input: 1.5, output: 0.4 },
        ],
        combine: 'add',
      },
    ],
  },
  composite: { strokeOpacity: 1 },
  material: { family: 'acrylic' },
}

// Fresco-parity watercolor presets. material.params drive the wet-paint
// simulation (K-M pigment deposition, and in later phases diffusion/drying).
// Each preset tunes both the stamp shape (visible edge feel) and the wet
// params (physical behaviour when those stamps are deposited into pigmentA).

const watercolorRound: BrushDefinition = {
  id: 'preset-watercolor-round',
  name: 'Round',
  family: 'watercolor',
  description: 'Balanced round watercolor brush — the default wet-paint feel.',
  stamp: { size: 28, opacity: 1 },
  path: {
    spacing: { base: 0.12, minDistance: 0.5 },
    smoothing: { mode: 'ema', amount: 0.5 },
  },
  shape: { kind: 'soft-circle', hardness: 0.45, aspectRatio: 0.92 },
  dynamics: {
    pressure: { sizeInfluence: 0.4, opacityInfluence: 0.5 },
    jitter: { position: 1.2, size: 0.08, rotation: 0.15 },
  },
  composite: { strokeOpacity: 1 },
  material: {
    family: 'watercolor',
    params: {
      flow: 0.7, wetness: 0.8, pigmentLoad: 0.6, pigmentDensity: 1.0,
      dilution: 0.3, bleed: 0.5, edgeDarkening: 0.6,
      dryingRate: 0.3, backrunStrength: 0.4, rewetting: 0.5,
      pickup: 0.2, depositRate: 0.6,
      paperGrainStrength: 0.5, pigmentStaining: 0.4,
      pigmentKS: 'custom-rgb',
      capillaryRadius: 1.5,
      // Phase 3 shape knobs. paperTooth injects asymmetry (channelised
      // capillary flow along paper grain); surfaceTension keeps the
      // resulting front coherent rather than fingered; granulation adds
      // light interior speckle in paper troughs as the stroke dries.
      paperTooth: 0.45,
      surfaceTension: 0.55,
      granulation: 0.25,
    },
  },
}

const watercolorFlat: BrushDefinition = {
  id: 'preset-watercolor-flat',
  name: 'Flat',
  family: 'watercolor',
  description: 'Broad flat brush — angled edge, picks up and deposits readily.',
  stamp: { size: 34, opacity: 1 },
  path: {
    spacing: { base: 0.18, minDistance: 0.8 },
    smoothing: { mode: 'ema', amount: 0.4 },
  },
  shape: { kind: 'soft-circle', hardness: 0.55, aspectRatio: 0.3 },
  dynamics: {
    pressure: { sizeInfluence: 0.35, opacityInfluence: 0.35 },
    jitter: { position: 1.0, size: 0.06, rotation: 0.08 },
  },
  composite: { strokeOpacity: 1 },
  material: {
    family: 'watercolor',
    params: {
      flow: 0.8, wetness: 0.7, pigmentLoad: 0.7, pigmentDensity: 1.1,
      dilution: 0.25, bleed: 0.45, edgeDarkening: 0.7,
      dryingRate: 0.3, backrunStrength: 0.3, rewetting: 0.4,
      pickup: 0.4, depositRate: 0.7,
      paperGrainStrength: 0.6, pigmentStaining: 0.45,
      pigmentKS: 'custom-rgb',
      capillaryRadius: 1.2,
    },
  },
}

const watercolorWash: BrushDefinition = {
  id: 'preset-watercolor-wash',
  name: 'Wash',
  family: 'watercolor',
  description: 'Wide flooding wash — low pigment, high water for gradients.',
  stamp: { size: 72, opacity: 1 },
  path: {
    spacing: { base: 0.35, minDistance: 1.5 },
    smoothing: { mode: 'ema', amount: 0.65 },
  },
  shape: { kind: 'soft-circle', hardness: 0.1, aspectRatio: 0.88 },
  dynamics: {
    pressure: { sizeInfluence: 0.25, opacityInfluence: 0.6 },
    jitter: { position: 2.5, size: 0.1, rotation: 0.2 },
  },
  composite: { strokeOpacity: 1 },
  material: {
    family: 'watercolor',
    params: {
      flow: 1.0, wetness: 1.0, pigmentLoad: 0.35, pigmentDensity: 0.9,
      dilution: 0.6, bleed: 0.75, edgeDarkening: 0.45,
      dryingRate: 0.15, backrunStrength: 0.55, rewetting: 0.65,
      pickup: 0.15, depositRate: 0.4,
      paperGrainStrength: 0.7, pigmentStaining: 0.3,
      pigmentKS: 'custom-rgb',
      capillaryRadius: 2.5,
    },
  },
}

const watercolorDetail: BrushDefinition = {
  id: 'preset-watercolor-detail',
  name: 'Detail',
  family: 'watercolor',
  description: 'Fine round — low dilution, high pigment density for accents.',
  stamp: { size: 10, opacity: 1 },
  path: {
    spacing: { base: 0.08, minDistance: 0.3 },
    smoothing: { mode: 'ema', amount: 0.35 },
  },
  shape: { kind: 'soft-circle', hardness: 0.75, aspectRatio: 0.95 },
  dynamics: {
    pressure: { sizeInfluence: 0.55, opacityInfluence: 0.45 },
    jitter: { position: 0.35, size: 0.05, rotation: 0.1 },
  },
  composite: { strokeOpacity: 1 },
  material: {
    family: 'watercolor',
    params: {
      flow: 0.4, wetness: 0.55, pigmentLoad: 0.85, pigmentDensity: 1.4,
      dilution: 0.15, bleed: 0.25, edgeDarkening: 0.8,
      dryingRate: 0.45, backrunStrength: 0.2, rewetting: 0.35,
      pickup: 0.15, depositRate: 0.85,
      paperGrainStrength: 0.35, pigmentStaining: 0.7,
      pigmentKS: 'custom-rgb',
      capillaryRadius: 0.8,
    },
  },
}

const watercolorBloom: BrushDefinition = {
  id: 'preset-watercolor-bloom',
  name: 'Bloom',
  family: 'watercolor',
  description: 'High-backrun brush tuned for cauliflowers and dramatic bleeds.',
  stamp: { size: 42, opacity: 1 },
  path: {
    spacing: { base: 0.22, minDistance: 1 },
    smoothing: { mode: 'ema', amount: 0.5 },
  },
  shape: { kind: 'soft-circle', hardness: 0.3, aspectRatio: 0.85 },
  dynamics: {
    pressure: { sizeInfluence: 0.35, opacityInfluence: 0.4 },
    jitter: { position: 2.0, size: 0.12, rotation: 0.25 },
  },
  composite: { strokeOpacity: 1 },
  material: {
    family: 'watercolor',
    params: {
      // Tuned to match the Wet-Reference 'soft bloom' swatch character:
      // backrun at maximum so the capillary pass dominates, and a larger
      // diffusion kernel (2.5 vs the default 1.5) so pushed-back water
      // travels far enough to produce visible cauliflowers rather than a
      // tight halo around the stroke.
      flow: 0.95, wetness: 0.95, pigmentLoad: 0.55, pigmentDensity: 1.0,
      dilution: 0.45, bleed: 0.85, edgeDarkening: 0.5,
      dryingRate: 0.1, backrunStrength: 1.0, rewetting: 0.7,
      pickup: 0.25, depositRate: 0.5,
      paperGrainStrength: 0.5, pigmentStaining: 0.35,
      pigmentKS: 'custom-rgb',
      capillaryRadius: 2.5,
    },
  },
}

export const brushFamilies: readonly BrushFamily[] = [
  {
    id: 'sketch',
    label: 'Sketch',
    description: 'Dry-media sketching brushes with grainy edges.',
    presets: [pencilPreset, markerPreset],
  },
  {
    id: 'acrylic',
    label: 'Acrylic',
    description: 'Opaque paint brushes that sit on top of prior strokes.',
    presets: [acrylicRound, acrylicFlat],
  },
  {
    id: 'watercolor',
    label: 'Watercolor',
    description: 'Kubelka–Munk pigment simulation — color mixes the way real paint mixes.',
    presets: [watercolorRound, watercolorFlat, watercolorWash, watercolorDetail, watercolorBloom],
  },
]

/** All paint brush presets across all families. The eraser is registered separately. */
export const allFamilyPresets: readonly BrushDefinition[] =
  brushFamilies.flatMap(f => f.presets)

/** Combined preset list: every family's presets plus the eraser. */
export const allDemoPresets: readonly BrushDefinition[] = [
  ...allFamilyPresets,
  eraserPreset,
]

/** Default brush — the first preset of the first family (Pencil). */
export const defaultDemoBrushId: string = brushFamilies[0]!.presets[0]!.id

export const findFamilyForBrush = (brushId: string): BrushFamily | null => {
  for (const f of brushFamilies) {
    if (f.presets.some(p => p.id === brushId)) return f
  }
  return null
}
