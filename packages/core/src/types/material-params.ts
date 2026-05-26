import type { MaterialFamily } from './layer.js'
import type { PigmentPresetId } from './wet-sim.js'

// =============================================================================
// Resolved param bags (discriminated unions)
// =============================================================================

export type ResolvedMaterialParamsBase = {
  readonly family: MaterialFamily
}

export type ResolvedWatercolorParams = ResolvedMaterialParamsBase & {
  readonly family: 'watercolor'
  readonly flow: number
  readonly wetness: number
  readonly pigmentLoad: number
  readonly pigmentDensity: number
  readonly dilution: number
  readonly bleed: number
  readonly edgeDarkening: number
  readonly dryingRate: number
  readonly backrunStrength: number
  readonly rewetting: number
  readonly pickup: number
  readonly depositRate: number
  readonly paperGrainStrength: number
  readonly pigmentStaining: number
  readonly pigmentKS: PigmentPresetId
  readonly capillaryRadius: number
  readonly rimIntensity: number
  readonly rimWidth: number
  readonly paperTooth: number
  readonly surfaceTension: number
  readonly granulation: number
  readonly cellMode: 'natural' | 'geometric'
  readonly cellThreshold: number
  readonly cellSoftness: number
  readonly cellScale: number
  readonly cellDepth: number
  readonly absorbency: number
  // Backward-compat paper fields (aliases)
  readonly paperId: string
  readonly paperScale: number
  // Unified surface fields
  readonly surfaceId: string
  readonly surfaceScale: number
  readonly surfaceStrength: number
  readonly surfaceRotation: number
  readonly initialWetness: number
}

export type ResolvedAcrylicParams = ResolvedMaterialParamsBase & {
  readonly family: 'acrylic'
  readonly pigmentLoad: number
  readonly flow: number
  readonly load: number
  readonly body: number
  readonly wetness: number
  readonly workability: number
  readonly tackiness: number
  readonly dryness: number
  readonly pickup: number
  readonly smear: number
  readonly blend: number
  readonly setSpeed: number
  readonly surfaceTooth: number
  readonly blender: boolean
  readonly surfaceState: string
  // Unified surface fields
  readonly surfaceId: string
  readonly surfaceScale: number
  readonly surfaceStrength: number
  readonly surfaceRotation: number
}

export type ResolvedOilParams = ResolvedMaterialParamsBase & {
  readonly family: 'oil'
  readonly pigmentLoad: number
  readonly flow: number
  readonly load: number
  readonly body: number
  readonly wetness: number
  readonly workability: number
  readonly tackiness: number
  readonly dryness: number
  readonly pickup: number
  readonly smear: number
  readonly blend: number
  readonly setSpeed: number
  readonly surfaceTooth: number
  readonly blender: boolean
  readonly surfaceState: string
  // Unified surface fields
  readonly surfaceId: string
  readonly surfaceScale: number
  readonly surfaceStrength: number
  readonly surfaceRotation: number
}

export type ResolvedSmudgeParams = ResolvedMaterialParamsBase & {
  readonly family: 'smudge'
  readonly pigmentLoad: number
}

export type ResolvedMaterialParams =
  | ResolvedWatercolorParams
  | ResolvedAcrylicParams
  | ResolvedOilParams
  | ResolvedSmudgeParams

// =============================================================================
// Input param bags (brush + layer)
// =============================================================================

export type MaterialBrushParams<F extends MaterialFamily = MaterialFamily> = {
  readonly family?: F
}

export type WatercolorBrushParams = MaterialBrushParams<'watercolor'> & {
  readonly flow?: number
  readonly wetness?: number
  readonly pigmentLoad?: number
  readonly dilution?: number
  readonly bleed?: number
  readonly edgeDarkening?: number
  readonly dryingRate?: number
  readonly backrunStrength?: number
  readonly rewetting?: number
  readonly pickup?: number
  readonly depositRate?: number
  readonly pigmentStaining?: number
  readonly pigmentKS?: PigmentPresetId
  readonly capillaryRadius?: number
  readonly rimIntensity?: number
  readonly rimWidth?: number
  readonly surfaceTension?: number
  readonly cellMode?: 'natural' | 'geometric'
  readonly cellThreshold?: number
  readonly cellSoftness?: number
  readonly cellScale?: number
  readonly cellDepth?: number
}

export type AcrylicBrushParams = MaterialBrushParams<'acrylic'> & {
  readonly flow?: number
  readonly load?: number
  readonly body?: number
  readonly wetness?: number
  readonly workability?: number
  readonly tackiness?: number
  readonly dryness?: number
  readonly pickup?: number
  readonly smear?: number
  readonly blend?: number
  readonly setSpeed?: number
  readonly surfaceTooth?: number
  readonly blender?: boolean
  readonly surfaceState?: string
}

export type OilBrushParams = MaterialBrushParams<'oil'> & {
  readonly flow?: number
  readonly load?: number
  readonly body?: number
  readonly wetness?: number
  readonly workability?: number
  readonly tackiness?: number
  readonly dryness?: number
  readonly pickup?: number
  readonly smear?: number
  readonly blend?: number
  readonly setSpeed?: number
  readonly surfaceTooth?: number
  readonly blender?: boolean
  readonly surfaceState?: string
}

export type SmudgeBrushParams = MaterialBrushParams<'smudge'> & {
  readonly pigmentLoad?: number
}

// =============================================================================
// Layer-level material params
// =============================================================================

export type WatercolorLayerParams = {
  readonly family?: 'watercolor'
  // Layer-exclusive — existing paper fields (aliases for surface)
  readonly absorbency?: number
  readonly paperId?: string
  readonly paperScale?: number
  // Layer-exclusive — unified surface fields
  readonly surfaceId?: string
  readonly surfaceScale?: number
  readonly surfaceStrength?: number
  readonly initialWetness?: number
  // Brush-overridable defaults at layer scope
  readonly pigmentDensity?: number
  readonly paperGrainStrength?: number
  readonly paperTooth?: number
  readonly granulation?: number
}

export type AcrylicLayerParams = {
  readonly family?: 'acrylic'
  // Layer-exclusive
  readonly surfaceId?: string
  readonly surfaceScale?: number
  readonly surfaceStrength?: number
  readonly load?: number
  readonly body?: number
  readonly setSpeed?: number
  readonly surfaceTooth?: number
}

export type OilLayerParams = {
  readonly family?: 'oil'
  // Layer-exclusive
  readonly surfaceId?: string
  readonly surfaceScale?: number
  readonly surfaceStrength?: number
  readonly load?: number
  readonly body?: number
  readonly setSpeed?: number
  readonly surfaceTooth?: number
}

export type SmudgeLayerParams = {
  readonly family?: 'smudge'
}

export type MaterialLayerParams =
  | WatercolorLayerParams
  | AcrylicLayerParams
  | OilLayerParams
  | SmudgeLayerParams

// =============================================================================
// Type-level helpers
// =============================================================================

export type ResolvedParamsFor<F extends MaterialFamily> =
  F extends 'watercolor' ? ResolvedWatercolorParams
  : F extends 'acrylic' ? ResolvedAcrylicParams
  : F extends 'oil' ? ResolvedOilParams
  : F extends 'smudge' ? ResolvedSmudgeParams
  : never
