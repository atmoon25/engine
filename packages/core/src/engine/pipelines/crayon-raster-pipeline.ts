import type { LockedStrokeConfig } from '../../types/stroke.js'
import type { EngineResult } from '../../types/result.js'
import { ok } from '../../util/result.js'
import type { HistoryPayload } from '../../types/history.js'
import type { StampCommand } from '../../types/renderer.js'
import {
  StrokeCoverageCache, createStrokeCoverageCacheFromConfig,
} from '../operations/stroke-coverage.js'
import {
  colorCoverageWithPaintSource,
} from '../operations/paint-source-stroke.js'
import type { MaterialPipeline, PipelineContext, PipelineStrokeState } from './pipeline-types.js'
import {
  createContactAccumulator,
  type ContactAccumulator,
} from '../../stroke/contact-accumulator.js'
import { crayonDeposit } from '../../materials/crayon-deposit.js'
import { resolveSurfaceLayerParams } from '../../materials/surface-params.js'
import type { SurfaceSamplingParams } from '../../types/surface-sampling.js'
import type { SurfaceSampler } from '../../types/surface-sampling.js'
import { SURFACE_ID_NONE } from '../../types/surface.js'
import type { ColoredStrokeTile } from '../operations/paint-source-stroke.js'
import { isPixelAllowedByConstraint } from '../../constraints/constraint-evaluator.js'
import { buildTileDelta, tileDeltaBytes, tilesForRect } from '../../history/payloads/paint-raster-tile-delta.js'
import { DirtyTracker } from '../../history/dirty-tracker.js'

export type CrayonRasterPipelineState = PipelineStrokeState & {
  cache: StrokeCoverageCache
  contactAccumulator: ContactAccumulator
  surfaceSampler: SurfaceSampler | null
  surfaceParams: SurfaceSamplingParams
  /** Modulated tile pixels keyed by `${tileX}:${tileY}`, stored so
   *  finalize writes the same substrate-modulated result preview showed. */
  modulatedTiles: Map<string, ColoredStrokeTile>
  dirty: DirtyTracker
}

/**
 * Apply crayon substrate modulation to an array of colored tiles.
 * Exported for testability — called by the pipeline's appendInput.
 * Mutates the tile pixel arrays in place.
 */
export function modulateCrayonTiles(
  tiles: readonly ColoredStrokeTile[],
  sampler: SurfaceSampler,
  params: SurfaceSamplingParams,
  stampsMeta: readonly import('../operations/stroke-coverage.js').StrokeStampMetadata[],
  coverage: import('../operations/stroke-coverage.js').StrokeCoverageCache,
  documentSize: import('../../types/primitives.js').Size,
): void {
  const tileSize = tiles.length > 0 ? tiles[0]!.tileSize : 128

  for (const tile of tiles) {
    const tileX = tile.tileX
    const tileY = tile.tileY
    const tileOriginX = tileX * tileSize
    const tileOriginY = tileY * tileSize
    const cov = coverage.getTile(tileX, tileY)

    for (let r = 0; r < tileSize; r++) {
      const docY = tileOriginY + (tileSize - 1 - r)
      if (docY < 0 || docY >= documentSize.height) continue
      for (let lx = 0; lx < tileSize; lx++) {
        const localIdx = r * tileSize + lx
        const docX = tileOriginX + lx
        if (docX < 0 || docX >= documentSize.width) continue

        const coverageAlpha = cov ? (cov.alpha[localIdx] ?? 0) / 255 : 0
        if (coverageAlpha <= 0) continue

        const nearestStamp = stampsMeta.length > 0
          ? stampsMeta.reduce((best, st) => {
              const dx = docX + 0.5 - st.position.x
              const dy = docY + 0.5 - st.position.y
              const d2 = dx * dx + dy * dy
              return d2 < best.d2 ? { st, d2 } : best
            }, { st: stampsMeta[0]!, d2: Number.POSITIVE_INFINITY })
          : null
        const pressure = nearestStamp?.st.opacity ?? 0.5
        const passCount = Math.max(1, nearestStamp ? Math.round(nearestStamp.st.opacity * 2) : 1)

        const sample = sampler.sample({ x: docX + 0.5, y: docY + 0.5 }, params)
        const result = crayonDeposit({ coverageAlpha, pressure, surface: sample, passCount })

        const pixel4 = localIdx * 4
        const existingA = tile.pixels[pixel4 + 3]! / 255
        if (existingA > 0) {
          const newA = result.depositAlpha * (existingA / coverageAlpha)
          const clamped = Math.max(0, Math.min(1, newA))
          tile.pixels[pixel4] = Math.round(tile.pixels[pixel4]! * (clamped / existingA))
          tile.pixels[pixel4 + 1] = Math.round(tile.pixels[pixel4 + 1]! * (clamped / existingA))
          tile.pixels[pixel4 + 2] = Math.round(tile.pixels[pixel4 + 2]! * (clamped / existingA))
          tile.pixels[pixel4 + 3] = Math.round(clamped * 255)
        }
      }
    }
  }
}

export const createCrayonRasterPipeline = (): MaterialPipeline => ({
  routeKind: 'crayon-raster',

  begin(config, ctx): EngineResult<PipelineStrokeState> {
    const snapshot = ctx.store!.getSnapshot()
    const cache = createStrokeCoverageCacheFromConfig(config, snapshot.size)
    const contactAccumulator = createContactAccumulator(
      snapshot.size,
      config.brush,
      config.resolvedBrushCoverage,
      config.brush.texture?.mapping as 'document' | 'per-stroke' | 'per-stamp' | undefined,
      config.resolvedPaintSamplingSpace ?? 'document',
    )
    // Phase 6 accepts surfaceSamplingParams through PipelineContext for tests
    // and future wiring of document/layer substrate params. Normal demo strokes
    // do not yet supply active substrate selection — this pipeline intentionally
    // falls back to SURFACE_ID_NONE (visually equivalent fallback to
    // paint-source-raster behavior) until the substrate bridge lands.
    const surfaceParams = ctx.surfaceSamplingParams ?? resolveSurfaceLayerParams()
    return ok({
      strokeId: config.strokeId,
      session: ctx.sessions.get(config.strokeId)!,
      pipelineKind: 'crayon-raster',
      cache,
      contactAccumulator,
      surfaceSampler: ctx.surfaceSampler ?? null,
      surfaceParams,
      modulatedTiles: new Map(),
      dirty: new DirtyTracker(),
    } as CrayonRasterPipelineState)
  },

  appendInput(state, ctx, stamps): EngineResult<void> {
    const s = state as CrayonRasterPipelineState
    const cfg = state.session.session.config
    const paint = cfg.resolvedPaint
    if (!paint) return ok(undefined)
    const samplingSpace = cfg.resolvedPaintSamplingSpace ?? 'document'
    const documentSize = s.cache.getDocumentSize()
    s.cache.addStamps(stamps)
    s.contactAccumulator.appendStamps(stamps)
    const dirty = s.cache.drainDirty()
    if (dirty.length === 0) return ok(undefined)

    // Generate colored tiles (same as paint-source-raster)
    const colored = colorCoverageWithPaintSource({
      cache: s.cache,
      paint,
      samplingSpace,
      documentSize,
      tilesToColor: dirty,
      constraint: cfg.resolvedConstraint,
    })
    if (colored.length === 0) return ok(undefined)

    const tileSize = s.cache.getTileSize()

    // Apply crayon substrate modulation if sampler is available.
    // Clone tiles first — colorCoverageWithPaintSource may return
    // pixel buffers owned by the paint-aware cache. Mutating them
    // in place would corrupt later colorCoverageWithPaintSource calls
    // that encounter the same dirty tile again mid-stroke.
    if (s.surfaceSampler && s.surfaceParams.surfaceId !== SURFACE_ID_NONE) {
      const crayonTiles = colored.map(tile => ({
        tileX: tile.tileX,
        tileY: tile.tileY,
        tileSize: tile.tileSize,
        pixels: new Uint8Array(tile.pixels),
      }))
      modulateCrayonTiles(
        crayonTiles,
        s.surfaceSampler,
        s.surfaceParams,
        s.cache.getStampMetadata(),
        s.cache,
        documentSize,
      )
      for (const tile of crayonTiles) {
        s.modulatedTiles.set(`${tile.tileX}:${tile.tileY}`, tile)
        s.dirty.add(tile.tileX * tileSize, tile.tileY * tileSize, tileSize)
      }
    } else {
      // No substrate modulation — store tiles as-is for preview/final parity.
      // Still clone to avoid cache-mutation risk.
      for (const tile of colored) {
        const safe = {
          tileX: tile.tileX,
          tileY: tile.tileY,
          tileSize: tile.tileSize,
          pixels: new Uint8Array(tile.pixels),
        }
        s.modulatedTiles.set(`${safe.tileX}:${safe.tileY}`, safe)
        s.dirty.add(safe.tileX * tileSize, safe.tileY * tileSize, tileSize)
      }
    }

    // Send modulated tiles for preview
    const previewTiles = Array.from(s.modulatedTiles.values())
    ctx.renderer.previewPaintSourceStrokeTiles?.(state.strokeId, previewTiles)
    return ok(undefined)
  },

  finalize(state, ctx): EngineResult<{ undoPayload: HistoryPayload; redoPayload: HistoryPayload; approxBytes?: number }> {
    const s = state as CrayonRasterPipelineState
    const layerId = state.session.session.config.targetLayerId
    const cfg = state.session.session.config
    const snapshot = ctx.store!.getSnapshot()

    if (s.dirty.hasAny()) {
      const bounds = s.dirty.bounds()!
      const tiles = tilesForRect(bounds, snapshot.size)
      const undoPayload = buildTileDelta(ctx.renderer, layerId, tiles)
      // Write modulated tiles to layer with premultiplied source-over
      // compositing, matching what commitPaintSourceStrokeTiles does.
      const constraint = cfg.resolvedConstraint
      const documentSize = snapshot.size
      for (const ct of Array.from(s.modulatedTiles.values())) {
        const before = ctx.renderer.readLayerTile(layerId, ct.tileX, ct.tileY, ct.tileSize)
        const after = new Uint8Array(before.length)
        after.set(before)
        const tileSize = ct.tileSize
        for (let r = 0; r < tileSize; r++) {
          const docY = ct.tileY * tileSize + (tileSize - 1 - r)
          if (docY < 0 || docY >= documentSize.height) continue
          for (let lx = 0; lx < tileSize; lx++) {
            const docX = ct.tileX * tileSize + lx
            if (docX < 0 || docX >= documentSize.width) continue
            const idx = (r * tileSize + lx) * 4
            const sa = ct.pixels[idx + 3] ?? 0
            if (sa === 0) continue
            if (constraint.kind === 'mask') {
              if (!isPixelAllowedByConstraint(constraint,
                docY * constraint.width + docX)) continue
            }
            const sr = ct.pixels[idx]     ?? 0
            const sg = ct.pixels[idx + 1] ?? 0
            const sb = ct.pixels[idx + 2] ?? 0
            const dr = after[idx]     ?? 0
            const dg = after[idx + 1] ?? 0
            const db = after[idx + 2] ?? 0
            const da = after[idx + 3] ?? 0
            const inv = (255 - sa) / 255
            const outR = sr + dr * inv
            const outG = sg + dg * inv
            const outB = sb + db * inv
            const outA = sa + da * inv
            after[idx]     = outR < 0 ? 0 : outR > 255 ? 255 : Math.round(outR)
            after[idx + 1] = outG < 0 ? 0 : outG > 255 ? 255 : Math.round(outG)
            after[idx + 2] = outB < 0 ? 0 : outB > 255 ? 255 : Math.round(outB)
            after[idx + 3] = outA < 0 ? 0 : outA > 255 ? 255 : Math.round(outA)
          }
        }
        ctx.renderer.writeLayerTile(layerId, ct.tileX, ct.tileY, ct.tileSize, after)
      }
      const redoPayload = buildTileDelta(ctx.renderer, layerId, tiles)
      const approxBytes = tileDeltaBytes(undoPayload) + tileDeltaBytes(redoPayload)
      return ok({ undoPayload, redoPayload, approxBytes })
    }

    // Empty stroke — record empty undo/redo
    const undoPayload = buildTileDelta(ctx.renderer, layerId, [])
    const redoPayload = buildTileDelta(ctx.renderer, layerId, [])
    return ok({ undoPayload, redoPayload, approxBytes: 0 })
  },

  cancel(_state, _ctx): void {
    // Cache and contactAccumulator are discarded when pipeline state is dropped
  },
})
