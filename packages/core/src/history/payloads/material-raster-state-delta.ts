import type { DrawingRenderer } from '../../types/renderer.js'
import type { HistoryPayload } from '../../types/history.js'
import type { EngineResult } from '../../types/result.js'
import { err, ok } from '../../util/result.js'
import type { ModuleRegistry } from '../../registry/module-registry.js'
import type { MaterialsModule } from '../../modules/materials-module.js'
import {
  materialStatePayloadBytes,
  type MaterialRasterTilePayload,
} from '../../materials/material-tile-state.js'

export const buildMaterialRasterStateDelta = (
  data: MaterialRasterTilePayload,
): HistoryPayload => ({
  kind: 'material_raster_state_delta',
  data,
})

export const applyMaterialRasterStateDelta = (
  renderer: DrawingRenderer,
  modules: ModuleRegistry,
  payload: HistoryPayload,
): EngineResult<void> => {
  if (payload.kind !== 'material_raster_state_delta') {
    return err('invalid_argument', 'payload kind mismatch')
  }
  const data = payload.data as MaterialRasterTilePayload
  const materials = modules.get('official.materials') as MaterialsModule | null
  if (!materials || typeof materials.applyMaterialRasterStateDelta !== 'function') {
    return err('unsupported_feature',
      'material_raster_state_delta requires the official materials module')
  }
  const applied = materials.applyMaterialRasterStateDelta(data)
  if (!applied.ok) return applied
  for (const tile of data.visibleTiles) {
    renderer.writeLayerTile(data.layerId, tile.tileX, tile.tileY, tile.tileSize, tile.pixels)
  }
  return ok(undefined)
}

export const materialRasterStateDeltaBytes = (payload: HistoryPayload): number => {
  if (payload.kind !== 'material_raster_state_delta') return 0
  return materialStatePayloadBytes(payload.data as MaterialRasterTilePayload)
}
