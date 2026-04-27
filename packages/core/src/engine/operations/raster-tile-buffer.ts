import type { LayerId } from '../../types/ids.js'
import type { DrawingRenderer } from '../../types/renderer.js'
import {
  TILE_SIZE, tilesForRect,
} from '../../history/payloads/paint-raster-tile-delta.js'

/**
 * Shared raster-tile buffer helpers for fill-style operations
 * (`fillAtPoint`, `fillRegion`, future shape rasterisers). Splices
 * persistent layer tiles between the renderer's FBO (y-up) row order
 * and the document (y-down) row order one place, so callers can't
 * accidentally let the two conventions drift.
 *
 * Calling pattern:
 *   1. {@link readLayerToDocumentBuffer} → produces a doc-sized RGBA8
 *      buffer plus a `tileBefore` map keyed `${tileX}:${tileY}`.
 *   2. mutate the buffer (flood, region rewrite, …).
 *   3. for every tile in the dirty rect, call
 *      {@link extractTileFromDocumentBuffer} to get FBO-order bytes
 *      that go to the renderer and the redo history payload.
 *   4. pair each AFTER tile with the matching BEFORE tile from the
 *      `tileBefore` map for the undo payload.
 *
 * The renderer's `readLayerTile` returns each tile in OpenGL **y-up**
 * (FBO) order — row 0 of the tile is the BOTTOM row of the tile in
 * document space. The fill algorithm operates in document (y-down)
 * space, so each tile row is reflected vertically when spliced in.
 * The raw FBO-order bytes are kept in `tileBefore` so the undo payload
 * can write them back through the renderer without a second flip.
 */

export type ReadLayerResult = {
  readonly buffer: Uint8Array
  readonly tileBefore: Map<string, Uint8Array>
}

export const readLayerToDocumentBuffer = (
  renderer: DrawingRenderer,
  layerId: LayerId,
  width: number, height: number,
): ReadLayerResult => {
  const buffer = new Uint8Array(width * height * 4)
  const tileBefore = new Map<string, Uint8Array>()
  const allTiles = tilesForRect(
    { x: 0, y: 0, width, height },
    { width, height },
    TILE_SIZE,
  )
  for (const t of allTiles) {
    const tilePixels = renderer.readLayerTile(layerId, t.tileX, t.tileY, TILE_SIZE)
    tileBefore.set(`${t.tileX}:${t.tileY}`, tilePixels)
    const baseX = t.tileX * TILE_SIZE
    const baseY = t.tileY * TILE_SIZE
    const copyW = Math.min(TILE_SIZE, width - baseX)
    const copyH = Math.min(TILE_SIZE, height - baseY)
    if (copyW <= 0 || copyH <= 0) continue
    for (let r = 0; r < copyH; r++) {
      const fboRow = TILE_SIZE - 1 - r
      const srcStart = fboRow * TILE_SIZE * 4
      const srcEnd = srcStart + copyW * 4
      const dstStart = ((baseY + r) * width + baseX) * 4
      buffer.set(tilePixels.subarray(srcStart, srcEnd), dstStart)
    }
  }
  return { buffer, tileBefore }
}

/**
 * Extract a tile-sized RGBA8 buffer from the doc-sized buffer at the
 * given tile coordinates, converting back to the renderer's FBO (y-up)
 * format. Out-of-doc bytes stay zero — the renderer's tile-write path
 * ignores them.
 */
export const extractTileFromDocumentBuffer = (
  buffer: Uint8Array, width: number, height: number,
  tileX: number, tileY: number,
): Uint8Array => {
  const out = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
  const baseX = tileX * TILE_SIZE
  const baseY = tileY * TILE_SIZE
  const copyW = Math.min(TILE_SIZE, width - baseX)
  const copyH = Math.min(TILE_SIZE, height - baseY)
  if (copyW <= 0 || copyH <= 0) return out
  for (let r = 0; r < copyH; r++) {
    const fboRow = TILE_SIZE - 1 - r
    const srcStart = ((baseY + r) * width + baseX) * 4
    const srcEnd = srcStart + copyW * 4
    const dstStart = fboRow * TILE_SIZE * 4
    out.set(buffer.subarray(srcStart, srcEnd), dstStart)
  }
  return out
}

/** Sum the byteLength of an array of tile-delta entries. */
export const tileDeltaBytesFromTiles = (
  tiles: ReadonlyArray<{ pixels: Uint8Array }>,
): number => tiles.reduce((sum, t) => sum + t.pixels.byteLength, 0)

/**
 * Byte-level equality between two RGBA8 tile buffers. Returns false on
 * length mismatch. Used by fill ops to detect a no-op gradient fill
 * (e.g. user re-applies the same gradient to the same region) and
 * suppress the renderer write + history entry that would otherwise
 * record a visually-identical result.
 */
export const tilePixelsEqual = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}
