/**
 * Stateful per-stroke contact accumulator.
 *
 * Tracks cumulative path distance, tangent, and a sparse coverage map
 * as stamps are appended. Delegates per-pixel evaluation to the
 * stateless {@link evalContactAlpha}.
 *
 * This is an engine-level orchestration wrapper around the evaluator.
 * Consumers that only need per-stamp contact data can call
 * {@link evalContactAlpha} directly.
 */

import type { BrushDefinition, BrushTextureMapping } from '../types/brush.js'
import type { DocumentPoint, Size } from '../types/primitives.js'
import type { StampCommand } from '../types/renderer.js'
import type { ResolvedBrushCoverage } from '../engine/operations/brush-coverage-assets.js'
import { evalContactAlpha, type CoverageSample } from './contact-evaluator.js'

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

export type ContactStampMeta = {
  readonly stamp: StampCommand
  readonly stampIndex: number
  readonly cumulativeDistance: number
  readonly tangent: { dx: number; dy: number }
}

/**
 * Single contact tile. `alpha[i]` is the accumulated brush coverage at
 * the doc pixel `(tileX * tileSize + (i % tileSize),
 * tileY * tileSize + (tileSize - 1 - Math.floor(i / tileSize)))`,
 * scaled to [0, 255]. 0 means untouched; 255 means fully covered.
 *
 * Layout note: row 0 of the buffer is the **bottom** row of the doc
 * tile (y-up / FBO order). This matches the engine-wide tile byte
 * convention used by `readLayerTile` / `writeLayerTile`.
 */
export type ContactTile = {
  readonly tileX: number
  readonly tileY: number
  readonly tileSize: number
  readonly alpha: Uint8Array
}

export interface ContactAccumulator {
  /** Append a stamp, updating path state and coverage tiles. */
  appendStamp(stamp: StampCommand, stampIndex: number): void
  /** Append multiple stamps. Returns ordered metadata for every stamp. */
  appendStamps(stamps: readonly StampCommand[]): ContactStampMeta[]
  /** Evaluate the {@link CoverageSample} for the most recently appended
   *  stamp at the given document pixel. Returns zeroed sample if no stamp
   *  has been appended yet. */
  evalAt(documentPixel: DocumentPoint): CoverageSample
  /** Cumulative stroke distance at the latest stamp (document pixels). */
  getCumulativeDistance(): number
  /** Unit tangent at the latest stamp. Falls back to (1, 0) for the first. */
  getTangent(): { dx: number; dy: number }
  /** Ordered metadata for every stamp appended so far. */
  getStampMetadata(): readonly ContactStampMeta[]
  /** Axis-aligned bounding rect of all touched pixels since construction
   *  or the last `clear()`, or `null` if untouched. */
  getDirtyRect(): { minX: number; minY: number; maxX: number; maxY: number } | null
  /** Batch the accumulated sparse coverage into tile-grid-aligned
   *  {@link ContactTile}s. Only tiles that contain at least one touched
   *  pixel are returned. */
  getContactTiles(tileSize: number): Map<string, ContactTile>
  /** Reset all state. */
  clear(): void
}

type StampState = {
  stamp: StampCommand
  stampIndex: number
  cumulativeDistance: number
  tangent: { dx: number; dy: number }
}

const tileKey = (tileX: number, tileY: number): string => `${tileX}:${tileY}`

/**
 * Create a per-stroke contact accumulator.
 *
 * `textureMapping` is the effective texture mapping after lock-time
 * validation — `rolling` is rejected at this level (a runtime guard throws
 * for safety). `paintSamplingSpace` drives the
 * {@link CoverageSample.paintSourceUv} computation.
 *
 * `documentSize` clamps raster bounds so the accumulator never writes
 * outside the document.
 */
export function createContactAccumulator(
  documentSize: Size,
  brush: BrushDefinition,
  resolvedCoverage: ResolvedBrushCoverage | undefined,
  textureMapping: 'document' | 'per-stroke' | 'per-stamp' | undefined,
  paintSamplingSpace: 'document' | 'stroke' | 'stamp' | undefined,
): ContactAccumulator {
  const strokeOpacity = clamp01(brush.composite?.strokeOpacity ?? 1)
  const paintSpace = paintSamplingSpace ?? 'document'

  if ((textureMapping as string) === 'rolling') {
    throw new Error('createContactAccumulator: rolling texture mapping is not supported')
  }

  // Store the validated mapping so we don't re-read from brush each pixel.
  const storedTextureMapping: BrushTextureMapping | undefined = textureMapping ?? brush.texture?.mapping

  let cumulativeDistance = 0
  let lastPosition: { x: number; y: number } | null = null
  let latestStampState: StampState | null = null

  // Sparse pixel coverage: key = "${x}:${y}", value = alpha [0,255].
  const coveragePixels = new Map<string, number>()

  // Ordered stamp metadata.
  const stampMetadata: ContactStampMeta[] = []

  let dirtyMinX = Infinity
  let dirtyMinY = Infinity
  let dirtyMaxX = -Infinity
  let dirtyMaxY = -Infinity

  const updateDirty = (x: number, y: number): void => {
    if (x < dirtyMinX) dirtyMinX = x
    if (y < dirtyMinY) dirtyMinY = y
    if (x > dirtyMaxX) dirtyMaxX = x
    if (y > dirtyMaxY) dirtyMaxY = y
  }

  const appendSingle = (stamp: StampCommand, stampIndex: number): ContactStampMeta => {
    // Update path state.
    let tdx = 1
    let tdy = 0
    if (lastPosition) {
      const px = stamp.position.x - lastPosition.x
      const py = stamp.position.y - lastPosition.y
      const len = Math.hypot(px, py)
      if (len > 1e-6) {
        tdx = px / len
        tdy = py / len
        cumulativeDistance += len
      }
    }

    const meta: ContactStampMeta = {
      stamp,
      stampIndex,
      cumulativeDistance,
      tangent: { dx: tdx, dy: tdy },
    }

    latestStampState = {
      stamp,
      stampIndex,
      cumulativeDistance,
      tangent: { dx: tdx, dy: tdy },
    }
    lastPosition = { x: stamp.position.x, y: stamp.position.y }
    stampMetadata.push(meta)

    // Rasterize stamp into sparse coverage map.
    const radius = Math.max(0.5, stamp.size * 0.5)
    if (radius <= 0) return meta

    const aspect = stamp.aspect <= 0 ? 1 : stamp.aspect
    const halfX = radius
    const halfY = radius / Math.max(1e-6, aspect)
    const cos = Math.cos(stamp.rotation)
    const sin = Math.sin(stamp.rotation)

    const boundX = Math.abs(halfX * cos) + Math.abs(halfY * sin)
    const boundY = Math.abs(halfX * sin) + Math.abs(halfY * cos)

    const minX = Math.max(0, Math.floor(stamp.position.x - boundX))
    const maxX = Math.min(documentSize.width - 1, Math.ceil(stamp.position.x + boundX))
    const minY = Math.max(0, Math.floor(stamp.position.y - boundY))
    const maxY = Math.min(documentSize.height - 1, Math.ceil(stamp.position.y + boundY))

    if (minX > maxX || minY > maxY) return meta

    const stampOpacity = clamp01(stamp.opacity) * strokeOpacity
    if (stampOpacity <= 0) return meta

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        // Evaluate at pixel centre, store at integer coordinates.
        const sample = evalContactAlpha(
          brush,
          resolvedCoverage,
          stamp,
          { x: x + 0.5, y: y + 0.5 },
          stampIndex,
          cumulativeDistance,
          { dx: tdx, dy: tdy },
          paintSpace,
          storedTextureMapping,
        )
        if (sample.totalAlpha <= 0) continue

        const alpha = sample.totalAlpha * stampOpacity * 255
        if (alpha <= 0) continue

        const key = `${x}:${y}`
        const prev = coveragePixels.get(key) ?? 0
        const next = alpha > prev ? Math.round(alpha) : prev
        if (next !== prev) {
          coveragePixels.set(key, next)
          updateDirty(x, y)
        }
      }
    }

    return meta
  }

  return {
    appendStamp(stamp: StampCommand, stampIndex: number): void {
      void appendSingle(stamp, stampIndex)
    },

    appendStamps(stamps: readonly StampCommand[]): ContactStampMeta[] {
      const out: ContactStampMeta[] = []
      for (let i = 0; i < stamps.length; i++) {
        const stamp = stamps[i]
        if (!stamp) continue
        out.push(appendSingle(stamp, i))
      }
      return out
    },

    evalAt(documentPixel: DocumentPoint): CoverageSample {
      if (!latestStampState) {
        return {
          geometricAlpha: 0,
          shapeAlpha: 1,
          textureAlpha: 1,
          totalAlpha: 0,
          textureMappingCoord: { u: 0, v: 0 },
          paintSourceUv: { u: 0, v: 0 },
        }
      }
      return evalContactAlpha(
        brush,
        resolvedCoverage,
        latestStampState.stamp,
        documentPixel,
        latestStampState.stampIndex,
        latestStampState.cumulativeDistance,
        latestStampState.tangent,
        paintSpace,
        storedTextureMapping,
      )
    },

    getCumulativeDistance(): number {
      return cumulativeDistance
    },

    getTangent(): { dx: number; dy: number } {
      if (!latestStampState) return { dx: 1, dy: 0 }
      return latestStampState.tangent
    },

    getStampMetadata(): readonly ContactStampMeta[] {
      return stampMetadata
    },

    getDirtyRect(): { minX: number; minY: number; maxX: number; maxY: number } | null {
      if (!Number.isFinite(dirtyMinX)) return null
      return {
        minX: dirtyMinX,
        minY: dirtyMinY,
        maxX: dirtyMaxX,
        maxY: dirtyMaxY,
      }
    },

    getContactTiles(tileSize: number): Map<string, ContactTile> {
      if (coveragePixels.size === 0 || tileSize <= 0) {
        return new Map()
      }
      const tiles = new Map<string, {
        tileX: number
        tileY: number
        tileSize: number
        alpha: Uint8Array
      }>()

      for (const [key, alpha] of coveragePixels) {
        const colon = key.indexOf(':')
        const x = Number(key.substring(0, colon))
        const y = Number(key.substring(colon + 1))
        const tx = Math.floor(x / tileSize)
        const ty = Math.floor(y / tileSize)
        const tKey = tileKey(tx, ty)
        let tile = tiles.get(tKey)
        if (!tile) {
          tile = {
            tileX: tx,
            tileY: ty,
            tileSize,
            alpha: new Uint8Array(tileSize * tileSize),
          }
          tiles.set(tKey, tile)
        }
        const localX = x - tx * tileSize
        const localY = y - ty * tileSize
        const localIdx = (tileSize - 1 - localY) * tileSize + localX
        tile.alpha[localIdx] = alpha
      }

      // Freeze each tile so it matches the ContactTile readonly contract.
      const out = new Map<string, ContactTile>()
      for (const [k, tile] of tiles) {
        out.set(k, {
          tileX: tile.tileX,
          tileY: tile.tileY,
          tileSize: tile.tileSize,
          alpha: tile.alpha,
        })
      }
      return out
    },

    clear(): void {
      cumulativeDistance = 0
      lastPosition = null
      latestStampState = null
      coveragePixels.clear()
      stampMetadata.length = 0
      dirtyMinX = Infinity
      dirtyMinY = Infinity
      dirtyMaxX = -Infinity
      dirtyMaxY = -Infinity
    },
  }
}
