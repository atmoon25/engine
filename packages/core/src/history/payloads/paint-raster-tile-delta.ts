import type { LayerId } from '../../types/ids.js'
import type { HistoryPayload, PaintRasterTileDelta } from '../../types/history.js'
import type { Rect, Size } from '../../types/primitives.js'
import type { DrawingRenderer } from '../../types/renderer.js'
import type { EngineResult } from '../../types/result.js'
import { ok, err } from '../../util/result.js'

export const TILE_SIZE = 128

export type TileCoord = { tileX: number; tileY: number }

export const tilesForRect = (rect: Rect, docSize: Size, tileSize = TILE_SIZE): readonly TileCoord[] => {
  const tiles: TileCoord[] = []
  const minX = Math.max(0, Math.floor(rect.x / tileSize))
  const minY = Math.max(0, Math.floor(rect.y / tileSize))
  const maxX = Math.min(Math.floor((docSize.width - 1) / tileSize),
                        Math.floor((rect.x + Math.max(0, rect.width)) / tileSize))
  const maxY = Math.min(Math.floor((docSize.height - 1) / tileSize),
                        Math.floor((rect.y + Math.max(0, rect.height)) / tileSize))
  for (let ty = minY; ty <= maxY; ty++) {
    for (let tx = minX; tx <= maxX; tx++) {
      tiles.push({ tileX: tx, tileY: ty })
    }
  }
  return tiles
}

export const buildTileDelta = (
  renderer: DrawingRenderer,
  layerId: LayerId,
  tiles: readonly TileCoord[],
  tileSize = TILE_SIZE,
): HistoryPayload => {
  const captured = tiles.map(t => ({
    tileX: t.tileX,
    tileY: t.tileY,
    tileSize,
    pixels: renderer.readLayerTile(layerId, t.tileX, t.tileY, tileSize),
  }))
  const delta: PaintRasterTileDelta = { layerId, tiles: captured }
  return { kind: 'paint_raster_tile_delta', data: delta }
}

export const applyTileDelta = (
  renderer: DrawingRenderer,
  payload: HistoryPayload,
): EngineResult<void> => {
  if (payload.kind !== 'paint_raster_tile_delta') {
    return err('invalid_argument', 'payload kind mismatch')
  }
  const data = payload.data
  for (const t of data.tiles) {
    renderer.writeLayerTile(data.layerId, t.tileX, t.tileY, t.tileSize, t.pixels)
  }
  return ok(undefined)
}

export const tileDeltaBytes = (payload: HistoryPayload): number => {
  if (payload.kind !== 'paint_raster_tile_delta') return 0
  let total = 0
  for (const t of payload.data.tiles) total += t.pixels.byteLength
  return total
}
