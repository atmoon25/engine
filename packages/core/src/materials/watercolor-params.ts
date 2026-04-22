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
  edgeDarkening: 0.6,
  granulation: 0.3,
  dryingRate: 0.3,
  backrunStrength: 0.4,
  rewetting: 0.5,
  pickup: 0.2,
  depositRate: 0.6,
  paperGrainStrength: 0.5,
  paperTooth: 0.4,
  pigmentStaining: 0.4,
  pigmentKS: 'generic',
  capillaryRadius: 1.5,
  surfaceTension: 0.7,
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
 * single resolved bag. Brush wins over layer for every per-brush field;
 * layer-exclusive fields (paper identity/scale, absorbency, initialWetness)
 * are never overridden by the brush.
 */
export const resolveWatercolorParams = (
  brushParams: WatercolorParams | Readonly<Record<string, unknown>> | undefined,
  layerParams: WatercolorLayerParams | Readonly<Record<string, unknown>> | undefined,
): ResolvedWatercolorParams => {
  const b: Readonly<Record<string, unknown>> = isRecord(brushParams) ? brushParams : {}
  const l: Readonly<Record<string, unknown>> = isRecord(layerParams) ? layerParams : {}

  const numKeys: ReadonlyArray<keyof ResolvedWatercolorParams> = [
    'flow', 'wetness', 'pigmentLoad', 'pigmentDensity', 'dilution', 'bleed',
    'edgeDarkening', 'granulation', 'dryingRate', 'backrunStrength', 'rewetting',
    'pickup', 'depositRate', 'paperGrainStrength', 'paperTooth', 'pigmentStaining',
    'capillaryRadius', 'surfaceTension', 'cellThreshold', 'cellSoftness',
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
