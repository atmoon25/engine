import type { LayerId } from './ids.js'
import type { MaterialTileSnapshot } from '../materials/material-tile-state.js'
import type { Rect } from './primitives.js'

/**
 * Watercolor: GPU texture snapshot delta.
 * The renderer owns the textures; this delta tells it what to save/restore.
 * RLE-encoded float16 data is compact and GPU-friendly.
 */
export type WatercolorMaterialDelta = {
  readonly kind: 'watercolor'
  readonly layerId: LayerId
  readonly rect: Rect
  readonly tiles: readonly {
    readonly tx: number
    readonly ty: number
    readonly wetMapRle: Uint8Array   // RLE float16: RG channels (wetness, water)
    readonly pigmentARle: Uint8Array  // RLE float16: R channel (pigment mass)
    readonly velocityRle: Uint8Array  // RLE float16: RG channels (flow velocity)
  }[]
  readonly wetnessMax: number
  readonly resolvedParams: Record<string, unknown>  // snapshot of ResolvedWatercolorParams
}

/**
 * Acrylic/Oil/Smudge: sparse CPU tile delta.
 * Carries only changed tiles as MaterialTileSnapshot arrays.
 */
export type AcrylicOilMaterialDelta = {
  readonly kind: 'acrylic' | 'oil' | 'smudge'
  readonly layerId: LayerId
  readonly pigmentLoad: number
  readonly clockMs: number
  readonly tiles: readonly MaterialTileSnapshot[]
}

/**
 * Discriminated union: the history store routes by `family`.
 */
export type MaterialStateDelta =
  | { readonly family: 'watercolor'; readonly payload: WatercolorMaterialDelta }
  | { readonly family: 'acrylic' | 'oil' | 'smudge'; readonly payload: AcrylicOilMaterialDelta }
