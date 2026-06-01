import {
  type BrushDefinition,
  crayonPreset,
  crayonSubstrateReviewPreset,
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
//
// Round is the user-tuned baseline (settings panel → "watercolor round").
// Every other preset starts from the same param block and only overrides
// the knobs that define its identity (size, shape, pigment / water
// balance, spread radius, backrun behaviour). That way they all share
// one "feel" and the family stays internally consistent.

const watercolorBaselineParams = {
  // Water on the brush.
  flow: 0.8,
  wetness: 0.76,
  dilution: 0.17,
  // Pigment.
  pigmentLoad: 0.85,
  pigmentDensity: 1.0,
  depositRate: 0.6,
  pickup: 0.2,
  pigmentStaining: 0.4,
  // Paper.
  paperGrainStrength: 0.12,
  paperTooth: 0.14,
  granulation: 0.19,
  // How it spreads.
  bleed: 0.5,
  capillaryRadius: 1.5,
  backrunStrength: 0.4,
  surfaceTension: 0.55,
  // Bloom & cell shape.
  cellMode: 'natural' as const,
  cellScale: 1.0,
  cellThreshold: 0.5,
  cellSoftness: 0.12,
  // Drying & edges (not in the panel screenshot — keep prior round values).
  edgeDarkening: 0.6,
  dryingRate: 0.3,
  rewetting: 0.5,
  pigmentKS: 'custom-rgb',
}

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
    params: { ...watercolorBaselineParams },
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
      ...watercolorBaselineParams,
      // Flat differentiators: chunkier deposit, tighter capillary, more
      // pickup (the angled edge drags more wet pigment under it).
      pigmentLoad: 0.9,
      pigmentDensity: 1.1,
      dilution: 0.12,
      depositRate: 0.7,
      pickup: 0.3,
      bleed: 0.45,
      capillaryRadius: 1.2,
      paperTooth: 0.18,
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
      ...watercolorBaselineParams,
      // Wash differentiators: water-heavy, low pigment, broad capillary
      // for gradient floods, more backrun for soft pooling.
      flow: 1.0,
      wetness: 0.95,
      dilution: 0.5,
      pigmentLoad: 0.4,
      pigmentDensity: 0.9,
      depositRate: 0.4,
      pickup: 0.15,
      pigmentStaining: 0.3,
      bleed: 0.7,
      capillaryRadius: 2.5,
      backrunStrength: 0.5,
      surfaceTension: 0.45,
      paperGrainStrength: 0.2,
      paperTooth: 0.18,
      granulation: 0.15,
      cellScale: 1.4,
      cellThreshold: 0.55,
      cellSoftness: 0.18,
      dryingRate: 0.15,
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
      ...watercolorBaselineParams,
      // Detail differentiators: dense, decisive, very low spread, sticky.
      flow: 0.55,
      wetness: 0.55,
      dilution: 0.1,
      pigmentLoad: 0.95,
      pigmentDensity: 1.3,
      depositRate: 0.8,
      pickup: 0.15,
      pigmentStaining: 0.65,
      bleed: 0.3,
      capillaryRadius: 0.8,
      backrunStrength: 0.2,
      surfaceTension: 0.65,
      paperGrainStrength: 0.1,
      paperTooth: 0.12,
      granulation: 0.1,
      cellScale: 0.8,
      cellThreshold: 0.45,
      cellSoftness: 0.06,
      dryingRate: 0.45,
    },
  },
}

// Phase 2 — textured wet deposit. The same `texture` block the
// masked-source CPU rasterizer honours now feeds the wet-deposit
// shader as per-pixel mass modulation, so a "watercolor on toothy
// paper" preset is just a watercolor brush with a paper-grain
// texture. The eye sees broken-up, dry-feeling pigment instead of
// a flat soft-circle deposit, but the K-M pigment math is unchanged
// — the brush controls coverage, the PaintSource still owns RGB.
const watercolorGrain: BrushDefinition = {
  id: 'preset-watercolor-grain',
  name: 'Grain',
  family: 'watercolor',
  description: 'Toothy watercolor — brush texture breaks up the wet deposit (Phase 2).',
  stamp: { size: 28, opacity: 1 },
  path: {
    spacing: { base: 0.14, minDistance: 0.5 },
    smoothing: { mode: 'ema', amount: 0.45 },
  },
  shape: { kind: 'soft-circle', hardness: 0.5, aspectRatio: 0.92 },
  texture: {
    kind: 'paper-grain',
    mapping: 'document',
    scale: 1.1,
  },
  dynamics: {
    pressure: { sizeInfluence: 0.4, opacityInfluence: 0.5 },
    jitter: { position: 1.0, size: 0.08, rotation: 0.15 },
  },
  composite: { strokeOpacity: 1 },
  material: {
    family: 'watercolor',
    params: {
      ...watercolorBaselineParams,
      // Slightly drier than Round so the broken-coverage effect reads
      // strongly: less bleed + reduced flow keeps the texture's gaps
      // visible after the diffusion pass.
      flow: 0.65,
      dilution: 0.2,
      depositRate: 0.85,
      bleed: 0.4,
      capillaryRadius: 1.2,
      paperGrainStrength: 0.4,
      paperTooth: 0.25,
    },
  },
}

// Phase 2B — per-pixel PaintSource pigment. Stamp-local sampling
// lets a single dab carry multiple pigment zones (two-tone, tri-
// color, edge-highlight). The brush definition is otherwise
// identical to Round; the difference shows up only when the
// caller passes a non-solid PaintSource with
// `paintSamplingSpace: 'stamp'`. Slightly higher pigmentLoad and
// lower bleed so the per-pixel pigment variation reads through the
// diffusion pass instead of bleeding into a single average colour.
const watercolorTwoTone: BrushDefinition = {
  id: 'preset-watercolor-two-tone',
  name: 'Two-Tone',
  family: 'watercolor',
  description: 'Stamp-local pigment sampling — two-tone, tri-color, or rainbow within one dab (Phase 2B).',
  stamp: { size: 30, opacity: 1 },
  path: {
    spacing: { base: 0.18, minDistance: 0.6 },
    smoothing: { mode: 'ema', amount: 0.45 },
  },
  shape: { kind: 'soft-circle', hardness: 0.55, aspectRatio: 0.95 },
  dynamics: {
    pressure: { sizeInfluence: 0.4, opacityInfluence: 0.45 },
    jitter: { position: 0.8, size: 0.05, rotation: 0.1 },
  },
  composite: { strokeOpacity: 1 },
  material: {
    family: 'watercolor',
    params: {
      ...watercolorBaselineParams,
      // Tighter spread, higher pigment density so the per-pixel
      // pigment zones don't smear into a single hue after the
      // diffusion pass.
      pigmentLoad: 1.0,
      pigmentDensity: 1.2,
      depositRate: 0.85,
      bleed: 0.3,
      capillaryRadius: 0.9,
      backrunStrength: 0.25,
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
      ...watercolorBaselineParams,
      // Bloom differentiators: very wet substrate, max backrun, slow dry,
      // wide capillary so pushed-back water actually travels far enough
      // to produce visible cauliflowers (matches the prior wet-reference
      // 'soft bloom' tuning).
      flow: 0.95,
      wetness: 0.95,
      dilution: 0.3,
      pigmentLoad: 0.65,
      pigmentDensity: 1.0,
      depositRate: 0.55,
      pickup: 0.25,
      pigmentStaining: 0.35,
      bleed: 0.8,
      capillaryRadius: 2.5,
      backrunStrength: 1.0,
      surfaceTension: 0.5,
      paperTooth: 0.2,
      granulation: 0.15,
      cellScale: 1.3,
      cellThreshold: 0.45,
      cellSoftness: 0.18,
      dryingRate: 0.1,
    },
  },
}

// Phase 4 polish presets — each preset emphasises ONE watercolor
// material behaviour so the visual difference is immediately legible
// in the demo and in the deterministic QA scenarios. The intent is
// "flavour cards", not a UI explosion: every Phase 4 preset starts
// from `watercolorBaselineParams` and overrides only the knobs that
// define its character.
//
// Soft Wash · slow-settling, low-pigment, smooth bleed. Demonstrates
// the dilution → drying coupling added in Phase 4: high dilution
// halves the evaporate decay so the wash takes ~10s to settle
// instead of ~5s, giving wet-on-wet strokes time to mingle without
// developing a hard rim.
const watercolorSoftWash: BrushDefinition = {
  id: 'preset-watercolor-soft-wash',
  name: 'Soft Wash',
  family: 'watercolor',
  description: 'High-dilution wash that settles slowly and bleeds gently — Phase 4 dilution-driven drying.',
  stamp: { size: 60, opacity: 1 },
  path: {
    spacing: { base: 0.32, minDistance: 1.4 },
    smoothing: { mode: 'ema', amount: 0.6 },
  },
  shape: { kind: 'soft-circle', hardness: 0.15, aspectRatio: 0.92 },
  dynamics: {
    pressure: { sizeInfluence: 0.3, opacityInfluence: 0.55 },
    jitter: { position: 1.6, size: 0.08, rotation: 0.18 },
  },
  composite: { strokeOpacity: 1 },
  material: {
    family: 'watercolor',
    params: {
      ...watercolorBaselineParams,
      flow: 0.85,
      wetness: 0.9,
      // High dilution → drying scales by 0.55× via the Phase 4
      // evaporate coupling, so the wash visibly takes longer to dry
      // and bleeds further before locking in.
      dilution: 0.6,
      pigmentLoad: 0.45,
      pigmentDensity: 0.85,
      depositRate: 0.45,
      pickup: 0.18,
      bleed: 0.65,
      capillaryRadius: 2.0,
      backrunStrength: 0.3,
      surfaceTension: 0.55,
      // Smooth-paper friendly: low tooth + low granulation so the
      // wash reads as a clean gradient even on rough paper.
      paperGrainStrength: 0.1,
      paperTooth: 0.08,
      granulation: 0.08,
      // Subtle, broad rim — water-heavy washes still feather a soft
      // boundary as they recede.
      edgeDarkening: 0.45,
      rimWidth: 0.28,
      dryingRate: 0.18,
    },
  },
}

// Granulating Wash · the rough-paper showcase. Demonstrates Phase 3
// granulation accumulating into paper troughs as the front recedes,
// driven by paperTooth + granulation + a moderately wet substrate.
// Pair with `paperId: 'rough-300'` at the layer for the full effect.
const watercolorGranulatingWash: BrushDefinition = {
  id: 'preset-watercolor-granulating-wash',
  name: 'Granulating Wash',
  family: 'watercolor',
  description: 'Heavy granulation that settles into paper valleys — pair with rough paper at the layer.',
  stamp: { size: 46, opacity: 1 },
  path: {
    spacing: { base: 0.24, minDistance: 1.1 },
    smoothing: { mode: 'ema', amount: 0.55 },
  },
  shape: { kind: 'soft-circle', hardness: 0.25, aspectRatio: 0.9 },
  dynamics: {
    pressure: { sizeInfluence: 0.35, opacityInfluence: 0.5 },
    jitter: { position: 1.8, size: 0.1, rotation: 0.22 },
  },
  composite: { strokeOpacity: 1 },
  material: {
    family: 'watercolor',
    params: {
      ...watercolorBaselineParams,
      flow: 0.85,
      wetness: 0.85,
      dilution: 0.35,
      pigmentLoad: 0.7,
      pigmentDensity: 1.05,
      depositRate: 0.55,
      pickup: 0.2,
      bleed: 0.55,
      capillaryRadius: 1.8,
      backrunStrength: 0.4,
      surfaceTension: 0.4,
      // Granulation emphasis: heavy paper-trough sedimentation +
      // strong tooth so the capillary front fingers along grain,
      // visibly pooling pigment into valleys.
      paperGrainStrength: 0.4,
      paperTooth: 0.5,
      granulation: 0.7,
      edgeDarkening: 0.55,
      rimWidth: 0.2,
      dryingRate: 0.22,
    },
  },
}

// Dry Brush · low-flow, broken-coverage, paper-grain-forward. Pairs
// the brush's `texture: paper-grain` with high paperGrainStrength
// + low dilution so the deposit reads as a toothy scrape, not a
// flooded wash. Phase 4 doesn't change the dry-brush mechanics
// directly; this preset is here so the granulation / soft-wash
// neighbours have a "this is what NOT-wet looks like" comparison.
const watercolorDryBrush: BrushDefinition = {
  id: 'preset-watercolor-dry-brush',
  name: 'Dry Brush',
  family: 'watercolor',
  description: 'Low-flow paper-grain scrape — broken coverage that reveals paper texture through the deposit.',
  stamp: { size: 24, opacity: 1 },
  path: {
    spacing: { base: 0.16, minDistance: 0.6 },
    smoothing: { mode: 'ema', amount: 0.4 },
  },
  shape: { kind: 'soft-circle', hardness: 0.55, aspectRatio: 0.9 },
  texture: {
    kind: 'paper-grain',
    mapping: 'document',
    scale: 1.3,
  },
  dynamics: {
    pressure: { sizeInfluence: 0.5, opacityInfluence: 0.5 },
    jitter: { position: 0.9, size: 0.07, rotation: 0.12 },
  },
  composite: { strokeOpacity: 1 },
  material: {
    family: 'watercolor',
    params: {
      ...watercolorBaselineParams,
      // Dry brush: little water, lots of pigment, paper-grain forward.
      flow: 0.4,
      wetness: 0.45,
      dilution: 0.05,
      pigmentLoad: 0.95,
      pigmentDensity: 1.2,
      depositRate: 0.85,
      pickup: 0.1,
      pigmentStaining: 0.55,
      bleed: 0.25,
      capillaryRadius: 0.9,
      backrunStrength: 0.15,
      surfaceTension: 0.65,
      // Paper-forward: paperGrainStrength multiplies into deposit mass,
      // so high tooth-like contrast breaks the silhouette into a scrape.
      paperGrainStrength: 0.55,
      paperTooth: 0.35,
      granulation: 0.2,
      edgeDarkening: 0.5,
      rimWidth: 0.15,
      dryingRate: 0.4,
    },
  },
}

// Edge Bloom · pigment-pooling specialist. High edgeDarkening +
// narrow rimWidth so the receding front leaves a noticeably
// richer, narrower band than the Bloom (cauliflower) preset, which
// prioritises backrun spread instead. Demonstrates the
// front-coupled deposit pass introduced in Phase 3 and tuned in
// Phase 4 alongside the dilution → drying coupling: a slower
// drying window means the rim has more time to develop.
const watercolorEdgeBloom: BrushDefinition = {
  id: 'preset-watercolor-edge-bloom',
  name: 'Edge Bloom',
  family: 'watercolor',
  description: 'Pigment pools at the receding edge — rich, narrow rim without a hard outline.',
  stamp: { size: 36, opacity: 1 },
  path: {
    spacing: { base: 0.2, minDistance: 0.9 },
    smoothing: { mode: 'ema', amount: 0.5 },
  },
  shape: { kind: 'soft-circle', hardness: 0.35, aspectRatio: 0.92 },
  dynamics: {
    pressure: { sizeInfluence: 0.4, opacityInfluence: 0.45 },
    jitter: { position: 1.4, size: 0.08, rotation: 0.18 },
  },
  composite: { strokeOpacity: 1 },
  material: {
    family: 'watercolor',
    params: {
      ...watercolorBaselineParams,
      flow: 0.85,
      wetness: 0.85,
      // Mid-dilution + low drying = a long enough wet window for
      // the front to recede slowly, giving the rim deposit pass
      // multiple ticks to accumulate at the silhouette.
      dilution: 0.4,
      pigmentLoad: 0.8,
      pigmentDensity: 1.05,
      depositRate: 0.6,
      bleed: 0.55,
      capillaryRadius: 1.6,
      backrunStrength: 0.5,
      surfaceTension: 0.55,
      paperGrainStrength: 0.18,
      paperTooth: 0.18,
      granulation: 0.18,
      // Phase 4 tune: edgeDarkening up, rimWidth narrow so the rim
      // is a crisp boundary (think Curtis-style hard edge), and
      // rimIntensity bumped so the per-tick mass cap leaves visible
      // pigment behind even after drying.
      edgeDarkening: 0.95,
      rimIntensity: 1.3,
      rimWidth: 0.12,
      dryingRate: 0.18,
    },
  },
}

export const brushFamilies: readonly BrushFamily[] = [
  {
    id: 'sketch',
    label: 'Sketch',
    description: 'Dry-media sketching brushes with grainy edges.',
    presets: [crayonPreset, crayonSubstrateReviewPreset, pencilPreset, markerPreset],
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
    presets: [
      watercolorRound,
      watercolorFlat,
      watercolorWash,
      watercolorDetail,
      watercolorGrain,
      watercolorTwoTone,
      watercolorBloom,
      // Phase 4 polish presets — see the per-preset comments above.
      watercolorSoftWash,
      watercolorGranulatingWash,
      watercolorDryBrush,
      watercolorEdgeBloom,
    ],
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
