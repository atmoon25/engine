import type { HistoryEntryId, LayerId, TransactionId } from './ids.js'
import type { MaterialRasterTilePayload } from '../materials/material-tile-state.js'
import type { MaterialStateDelta } from './material-state-delta.js'

export type HistoryPayloadKind =
  | 'paint_raster_tile_delta'
  | 'material_raster_state_delta'
  | 'material_state_delta'
  | 'live_fx_state_delta'
  | 'structural_delta'

export type PaintRasterTileDelta = {
  readonly layerId: LayerId
  readonly tiles: ReadonlyArray<{
    readonly tileX: number
    readonly tileY: number
    readonly tileSize: number
    readonly pixels: Uint8Array
  }>
}

/**
 * A layer's position in the document is either at the top-level stack
 * (`parentGroupId === null`) or inside a group. Structural deltas capture both
 * sides so add/remove/reorder/move operations round-trip the full placement.
 */
export type LayerPlacement = {
  readonly parentGroupId: LayerId | null
  readonly index: number
}

export type StructuralDelta =
  | { readonly op: 'add_layer'; readonly layerId: LayerId; readonly layerJSON: unknown; readonly index: number; readonly parentGroupId?: LayerId | null }
  | { readonly op: 'remove_layer'; readonly layerId: LayerId; readonly layerJSON: unknown; readonly index: number; readonly parentGroupId?: LayerId | null }
  | { readonly op: 'reorder_layer'; readonly layerId: LayerId; readonly fromIndex: number; readonly toIndex: number }
  | { readonly op: 'move_layer'; readonly layerId: LayerId; readonly from: LayerPlacement; readonly to: LayerPlacement }
  | { readonly op: 'set_visible'; readonly layerId: LayerId; readonly previous: boolean; readonly next: boolean }
  | { readonly op: 'set_locked'; readonly layerId: LayerId; readonly previous: boolean; readonly next: boolean }
  | { readonly op: 'set_opacity'; readonly layerId: LayerId; readonly previous: number; readonly next: number }
  | { readonly op: 'set_blend'; readonly layerId: LayerId; readonly previous: string; readonly next: string }
  | { readonly op: 'set_name'; readonly layerId: LayerId; readonly previous: string; readonly next: string }
  | { readonly op: 'set_material_params'; readonly layerId: LayerId; readonly previous: unknown; readonly next: unknown }

export type HistoryPayload =
  | { readonly kind: 'paint_raster_tile_delta'; readonly data: PaintRasterTileDelta }
  | { readonly kind: 'material_raster_state_delta'; readonly data: MaterialRasterTilePayload }
  | { readonly kind: 'material_state_delta'; readonly data: MaterialStateDelta }
  | { readonly kind: 'live_fx_state_delta'; readonly data: unknown }
  | { readonly kind: 'structural_delta'; readonly data: StructuralDelta }

export type HistoryEntry = {
  readonly id: HistoryEntryId
  readonly kind: string
  readonly timestamp: number
  readonly affectedLayerIds: readonly LayerId[]
  readonly metadata?: Readonly<Record<string, unknown>>
  readonly undoPayload: HistoryPayload
  readonly redoPayload: HistoryPayload
  readonly approxBytes: number
  readonly transactionId?: TransactionId
}

export type HistoryBudget = {
  readonly maxBytes: number
  readonly maxEntries?: number
}
