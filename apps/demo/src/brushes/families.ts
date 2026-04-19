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

const watercolorSoft: BrushDefinition = {
  id: 'preset-watercolor-soft',
  name: 'Soft',
  family: 'watercolor',
  description: 'High-flow soft brush — pigment pools where strokes overlap.',
  stamp: { size: 28, opacity: 0.55 },
  path: {
    spacing: { base: 0.18, minDistance: 0.75 },
    smoothing: { mode: 'ema', amount: 0.55 },
  },
  shape: { kind: 'soft-circle', hardness: 0.22 },
  dynamics: {
    pressure: { sizeInfluence: 0.4, opacityInfluence: 0.55 },
    speed: {
      slowThreshold: 0.05,
      fastThreshold: 1.2,
      minSizeFactor: 1.0,
      maxSizeFactor: 0.85,
      minOpacityFactor: 1.0,
      maxOpacityFactor: 0.7,
    },
  },
  composite: { strokeOpacity: 0.55 },
  material: { family: 'watercolor' },
}

const watercolorWash: BrushDefinition = {
  id: 'preset-watercolor-wash',
  name: 'Wash',
  family: 'watercolor',
  description: 'Wide, low-opacity wash for backgrounds and pigment gradients.',
  stamp: { size: 60, opacity: 0.3 },
  path: {
    spacing: { base: 0.4, minDistance: 1.5 },
    smoothing: { mode: 'ema', amount: 0.65 },
  },
  shape: { kind: 'soft-circle', hardness: 0.1 },
  dynamics: {
    pressure: { sizeInfluence: 0.25, opacityInfluence: 0.6 },
  },
  composite: { strokeOpacity: 0.35 },
  material: { family: 'watercolor' },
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
    description: 'Transparent pigments that build up through layered passes.',
    presets: [watercolorSoft, watercolorWash],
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
