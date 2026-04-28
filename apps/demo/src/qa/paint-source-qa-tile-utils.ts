/**
 * Convenience iterators over the QA mock renderer's tile grid.
 *
 * Scenarios commonly need three operations:
 *   - "scan every tile that covers the document and accumulate a
 *      counter over non-transparent pixels"
 *   - "read all tiles into a Map for byte-equality comparison"
 *   - "find the first preview tile for a stroke, no matter where the
 *      brush landed"
 *
 * Centralising the tile-walking logic here keeps the per-scenario
 * code focused on the assertion intent instead of grid arithmetic.
 */

import type { PaintSourceQAMockRenderer, QAPreviewTile } from './paint-source-mock-renderer.js'

export type LayerTileVisitor = (
  tileX: number,
  tileY: number,
  tile: Uint8Array,
) => void

export const forEachLayerTile = (
  renderer: PaintSourceQAMockRenderer,
  layerId: string,
  docWidth: number,
  docHeight: number,
  tileSize: number,
  visit: LayerTileVisitor,
): void => {
  const tilesX = Math.ceil(docWidth / tileSize)
  const tilesY = Math.ceil(docHeight / tileSize)
  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      visit(tx, ty, renderer.readLayerTile(layerId, tx, ty, tileSize))
    }
  }
}

export const totalNonTransparentPixels = (
  renderer: PaintSourceQAMockRenderer,
  layerId: string,
  docWidth: number,
  docHeight: number,
  tileSize: number,
): number => {
  let total = 0
  forEachLayerTile(renderer, layerId, docWidth, docHeight, tileSize, (_tx, _ty, tile) => {
    for (let i = 0; i < tileSize * tileSize; i++) {
      if ((tile[i * 4 + 3] ?? 0) > 0) total++
    }
  })
  return total
}

/**
 * Pick the first non-empty preview tile recorded for `strokeId`. The
 * harness uses this to grab a representative snapshot of the
 * mid-stroke render for parity / fringe assertions without relying
 * on the tile grid coordinates of any particular brush footprint.
 */
export const firstPreviewTile = (
  renderer: PaintSourceQAMockRenderer,
  strokeId: string,
): QAPreviewTile | null => {
  const tiles = renderer.getPreviewTiles(strokeId)
  for (const t of tiles) {
    for (let i = 0; i < t.pixels.length; i += 4) {
      if ((t.pixels[i + 3] ?? 0) > 0) return t
    }
  }
  return tiles[0] ?? null
}

/**
 * Read back the same coordinates as a preview tile from the layer's
 * committed bytes so callers can compare them pixel-for-pixel.
 */
export const readMatchingLayerTile = (
  renderer: PaintSourceQAMockRenderer,
  layerId: string,
  preview: QAPreviewTile,
): Uint8Array =>
  renderer.readLayerTile(layerId, preview.tileX, preview.tileY, preview.tileSize)

/**
 * Snapshot every layer tile into a Map keyed by `tx:ty`. Useful for
 * undo/redo round-trip assertions where we want byte-equality across
 * the entire layer state.
 */
export const snapshotAllTiles = (
  renderer: PaintSourceQAMockRenderer,
  layerId: string,
  docWidth: number,
  docHeight: number,
  tileSize: number,
): Map<string, Uint8Array> => {
  const out = new Map<string, Uint8Array>()
  forEachLayerTile(renderer, layerId, docWidth, docHeight, tileSize, (tx, ty, tile) => {
    out.set(`${tx}:${ty}`, new Uint8Array(tile))
  })
  return out
}

export const tileMapsEqual = (
  a: Map<string, Uint8Array>,
  b: Map<string, Uint8Array>,
): boolean => {
  if (a.size !== b.size) return false
  for (const [key, va] of a) {
    const vb = b.get(key)
    if (!vb || vb.length !== va.length) return false
    for (let i = 0; i < va.length; i++) {
      if ((va[i] ?? 0) !== (vb[i] ?? 0)) return false
    }
  }
  return true
}
