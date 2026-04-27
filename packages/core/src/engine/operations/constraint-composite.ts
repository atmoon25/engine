import type { LayerId } from '../../types/ids.js'
import type { DrawingRenderer } from '../../types/renderer.js'
import type { ResolvedRasterConstraint } from '../../types/constraint.js'
import type { PaintRasterTileDelta } from '../../types/history.js'
import { isPixelAllowedByConstraint } from '../../constraints/constraint-evaluator.js'
import { TILE_SIZE, type TileCoord } from '../../history/payloads/paint-raster-tile-delta.js'

/**
 * Apply a resolved raster constraint to the post-composite state of a
 * tile set. Engine-level read-modify-write so the WebGL renderer (and
 * any future renderer) does not need to grow a constraint-aware
 * composite shader for the v1 surface.
 *
 * The flow at finalize time:
 *   1. Read BEFORE tiles for the stroke's dirty region (used as undo).
 *   2. Composite the active stroke into the layer as usual.
 *   3. Call this helper. For every pixel the constraint disallows, the
 *      BEFORE byte is copied back into the AFTER buffer and the masked
 *      tile is written back through `writeLayerTile`. Pixels the
 *      constraint allows pass through untouched.
 *
 * Tiles are stored in y-up (FBO) layout — row 0 is the bottom of the
 * doc tile. We translate (tileX, tileY, fboRow, x) → document (x, y) to
 * index the constraint mask, which is doc-y down.
 *
 * Returns the masked AFTER tiles and a tally of clipped pixels (used
 * by callers that want to know whether the constraint actually changed
 * anything beyond the unconstrained composite).
 */
export const applyConstraintToTiles = (
  renderer: DrawingRenderer,
  layerId: LayerId,
  tiles: readonly TileCoord[],
  beforeTiles: PaintRasterTileDelta['tiles'],
  constraint: ResolvedRasterConstraint,
  documentWidth: number,
  documentHeight: number,
  tileSize = TILE_SIZE,
): {
  readonly maskedAfterTiles: ReadonlyArray<{ readonly tileX: number; readonly tileY: number; readonly tileSize: number; readonly pixels: Uint8Array }>;
  readonly clippedPixelCount: number;
  /**
   * Tiles in `tiles` that had no matching entry in `beforeTiles`. The
   * caller asked us to clip post-composite pixels by restoring the
   * BEFORE bytes, but we have no BEFORE for those tiles. We refuse to
   * touch their pixels — clearing to transparent here would silently
   * delete pre-existing artwork — and surface the count so the caller
   * can decide whether this is an invariant break worth aborting on.
   */
  readonly missingBeforeTileCount: number;
} => {
  type Tile = { readonly tileX: number; readonly tileY: number; readonly tileSize: number; readonly pixels: Uint8Array }
  if (constraint.kind !== 'mask') {
    // Defensive — alpha-lock and 'none' should never reach this path.
    const after: Tile[] = tiles.map(t => ({
      tileX: t.tileX,
      tileY: t.tileY,
      tileSize,
      pixels: renderer.readLayerTile(layerId, t.tileX, t.tileY, tileSize),
    }))
    return { maskedAfterTiles: after, clippedPixelCount: 0, missingBeforeTileCount: 0 }
  }

  // Build a lookup from "tileX:tileY" → BEFORE pixel buffer (FBO row order).
  const beforeByCoord = new Map<string, Uint8Array>()
  for (const t of beforeTiles) {
    beforeByCoord.set(`${t.tileX}:${t.tileY}`, t.pixels)
  }

  const maskedAfterTiles: Tile[] = []
  let clipped = 0
  let missingBeforeTileCount = 0

  for (const t of tiles) {
    const after = renderer.readLayerTile(layerId, t.tileX, t.tileY, tileSize)
    const before = beforeByCoord.get(`${t.tileX}:${t.tileY}`)
    if (!before) {
      // No BEFORE captured for this tile. Refuse to mutate. Clearing to
      // transparent would silently delete any pre-existing artwork the
      // caller didn't snapshot. Record the miss and pass the AFTER bytes
      // through unchanged so the redo payload still reflects truth.
      missingBeforeTileCount++
      maskedAfterTiles.push({ tileX: t.tileX, tileY: t.tileY, tileSize, pixels: after })
      continue
    }
    const baseX = t.tileX * tileSize
    const baseY = t.tileY * tileSize
    let mutated = false
    for (let r = 0; r < tileSize; r++) {
      // FBO is y-up: tile row r corresponds to doc row baseY + (tileSize - 1 - r).
      const docY = baseY + (tileSize - 1 - r)
      if (docY < 0 || docY >= documentHeight) continue
      for (let c = 0; c < tileSize; c++) {
        const docX = baseX + c
        if (docX < 0 || docX >= documentWidth) continue
        const pixelIndex = docY * documentWidth + docX
        if (isPixelAllowedByConstraint(constraint, pixelIndex)) continue
        const off = (r * tileSize + c) * 4
        // Restore BEFORE bytes — pixel was disallowed by mask.
        if (after[off] !== before[off] || after[off + 1] !== before[off + 1] ||
            after[off + 2] !== before[off + 2] || after[off + 3] !== before[off + 3]) {
          after[off] = before[off]!
          after[off + 1] = before[off + 1]!
          after[off + 2] = before[off + 2]!
          after[off + 3] = before[off + 3]!
          mutated = true
          clipped++
        }
      }
    }
    if (mutated) {
      renderer.writeLayerTile(layerId, t.tileX, t.tileY, tileSize, after)
    }
    maskedAfterTiles.push({ tileX: t.tileX, tileY: t.tileY, tileSize, pixels: after })
  }

  return { maskedAfterTiles, clippedPixelCount: clipped, missingBeforeTileCount }
}
