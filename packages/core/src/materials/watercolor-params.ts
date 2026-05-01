import type {
  ResolvedWatercolorParams, WatercolorLayerParams, WatercolorParams,
} from '../types/wet-sim.js'

/**
 * Family defaults. Tuned for a Fresco-flavored "round wet" starting point — a
 * forgiving, mid-range preset that every brush variant can push in either
 * direction.
 */
export const WATERCOLOR_DEFAULTS: ResolvedWatercolorParams = {
  flow: 0.7,
  wetness: 0.8,
  pigmentLoad: 0.6,
  pigmentDensity: 1.0,
  dilution: 0.3,
  bleed: 0.5,
  // edgeDarkening tuned to 0.1 once the Phase 3 front-deposition pass
  // actually started running (the prior init bug had been masking it).
  // With the dedicated deposit accumulating mass at the rim every
  // tick, anything above ~0.15 reads as a heavy outline rather than
  // the subtle Curtis-style boundary the polish plan was after.
  // Presets that want a more pronounced rim can override per-brush
  // via `material.params`.
  edgeDarkening: 0.1,
  dryingRate: 0.3,
  // backrunStrength nudged down from 0.4 to 0.35 because the Phase 4
  // outward water-spread term now shares the per-tick transport
  // budget. Net perceived bloom at 1.0 is unchanged; the centre-
  // pooling that common presets drifted into is relieved.
  backrunStrength: 0.35,
  // rewetting was 0.5; layering colours over a baked stroke barely shifted
  // the visible colour because the deposit-time K mix (effectiveK pulled
  // toward the substrate's back-solved K) compounded with the K-M
  // compositor's substrate term and the bake-over Porter-Duff pass. K-space
  // mixing is biased toward whichever K is larger — for dark substrates
  // subK can hit ~500 (or up to MAX_K=64 after the cap), so even a small
  // rewetting weight overwhelms the new stamp's K. 0.15 keeps a subtle
  // wet-brush lifting feel without preventing colour layering on dry layers.
  rewetting: 0.15,
  pickup: 0.2,
  depositRate: 0.6,
  paperGrainStrength: 0.5,
  pigmentStaining: 0.4,
  pigmentKS: 'generic',
  capillaryRadius: 1.5,
  // Front-deposition rim ceiling. 1.0 == the shader's baseline
  // 10%-per-peak-tick cap; raise above 1.0 for power users who want a
  // stronger rim, lower for a subtler one.
  rimIntensity: 1.0,
  // Front-deposition gradient band width. Was hardcoded inside the
  // renderer's tickWetSimulation; promoted to a brush-level param so
  // presets can tune the rim's crispness vs softness directly.
  rimWidth: 0.18,
  // Default 0 → capillary pass samples paper height as-is, matching the
  // pre-Phase 3 behaviour exactly. Presets opt in to channelize flow.
  paperTooth: 0,
  // Default 0 → wet front has no curvature-driven damping, matching the
  // pre-Phase 3 behaviour exactly. Presets that opt into paperTooth
  // typically also raise surfaceTension to keep the channelisation from
  // running away into incoherent fingers.
  surfaceTension: 0,
  // Default 0 → no per-brush granulation deposit (the pigment-preset
  // granulation character via pigmentKS is unaffected). Raise to add
  // sedimenting speckle in paper troughs as wetness recedes.
  granulation: 0,
  cellMode: 'natural',
  cellThreshold: 0.5,
  cellSoftness: 0.12,
  cellScale: 1.0,
  cellDepth: 1.0,
  absorbency: 0.5,
  paperId: 'cold-press-140',
  paperScale: 1.0,
  initialWetness: 0,
}

// Phase 3 shipped: paperTooth, surfaceTension, granulation are all wired
// into the wet-sim shaders. See WATERCOLOR_DEFAULTS above for defaults
// and the `WatercolorParams` doc comments for what each knob does.
// `PigmentPreset.granulation` (per-pigment K/S-table property) remains a
// separate, untouched property — `granulation` here is the per-brush user
// knob layered on top of that baseline character.

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === 'object' && v !== null

const pickNumber = (bag: Readonly<Record<string, unknown>>, key: string): number | undefined => {
  const v = bag[key]
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

const pickString = (bag: Readonly<Record<string, unknown>>, key: string): string | undefined => {
  const v = bag[key]
  return typeof v === 'string' && v.length > 0 ? v : undefined
}

/**
 * Merge family defaults, layer-scope params, and brush-scope params into a
 * single resolved bag. Brush wins over layer for per-stroke fields. Sheet /
 * compositor fields are layer-exclusive so changing brushes cannot recolor,
 * remask, or otherwise reinterpret existing watercolor pigment on the canvas.
 */
export const resolveWatercolorParams = (
  brushParams: WatercolorParams | Readonly<Record<string, unknown>> | undefined,
  layerParams: WatercolorLayerParams | Readonly<Record<string, unknown>> | undefined,
): ResolvedWatercolorParams => {
  const b: Readonly<Record<string, unknown>> = isRecord(brushParams) ? brushParams : {}
  const l: Readonly<Record<string, unknown>> = isRecord(layerParams) ? layerParams : {}

  const numKeys: ReadonlyArray<keyof ResolvedWatercolorParams> = [
    'flow', 'wetness', 'pigmentLoad', 'dilution', 'bleed',
    'edgeDarkening', 'dryingRate', 'backrunStrength', 'rewetting',
    'pickup', 'depositRate', 'pigmentStaining',
    'capillaryRadius', 'rimIntensity', 'rimWidth',
    'surfaceTension', 'cellThreshold', 'cellSoftness',
    'cellScale', 'cellDepth',
  ]

  const out: Record<string, unknown> = { ...WATERCOLOR_DEFAULTS }

  // Layer-level exclusives first, then brush overrides for per-brush fields.
  const absorbency = pickNumber(l, 'absorbency')
  if (absorbency !== undefined) out.absorbency = absorbency
  const paperId = pickString(l, 'paperId')
  if (paperId !== undefined) out.paperId = paperId
  const paperScale = pickNumber(l, 'paperScale')
  if (paperScale !== undefined) out.paperScale = paperScale
  const initialWetness = pickNumber(l, 'initialWetness')
  if (initialWetness !== undefined) out.initialWetness = initialWetness
  const paperGrainStrength = pickNumber(l, 'paperGrainStrength')
  if (paperGrainStrength !== undefined) out.paperGrainStrength = paperGrainStrength
  const paperTooth = pickNumber(l, 'paperTooth')
  if (paperTooth !== undefined) out.paperTooth = paperTooth
  const granulation = pickNumber(l, 'granulation')
  if (granulation !== undefined) out.granulation = granulation
  const pigmentDensity = pickNumber(l, 'pigmentDensity')
  if (pigmentDensity !== undefined) out.pigmentDensity = pigmentDensity

  for (const k of numKeys) {
    const v = pickNumber(b, k) ?? pickNumber(l, k)
    if (v !== undefined) out[k] = v
  }
  const ks = pickString(b, 'pigmentKS') ?? pickString(l, 'pigmentKS')
  if (ks !== undefined) out.pigmentKS = ks
  const cellMode = pickString(b, 'cellMode') ?? pickString(l, 'cellMode')
  if (cellMode === 'natural' || cellMode === 'geometric') out.cellMode = cellMode

  return out as unknown as ResolvedWatercolorParams
}
