import type { LockedStrokeConfig } from '../../types/stroke.js'
import type { EngineResult } from '../../types/result.js'
import { ok } from '../../util/result.js'
import type { HistoryPayload } from '../../types/history.js'
import { DirtyTracker } from '../../history/dirty-tracker.js'
import { buildTileDelta, tileDeltaBytes, tilesForRect } from '../../history/payloads/paint-raster-tile-delta.js'
import { applyConstraintToTiles } from '../operations/constraint-composite.js'
import type { MaterialPipeline, PipelineContext, PipelineStrokeState } from './pipeline-types.js'

export type ClassicRasterPipelineState = PipelineStrokeState & {
  dirty: DirtyTracker
}

export const createClassicRasterPipeline = (): MaterialPipeline => ({
  routeKind: 'classic-raster',

  begin(_config, _ctx): EngineResult<PipelineStrokeState> {
    return ok({
      strokeId: _config.strokeId,
      session: _ctx.sessions.get(_config.strokeId)!,
      pipelineKind: 'classic-raster',
      dirty: new DirtyTracker(),
    } as ClassicRasterPipelineState)
  },

  appendInput(state, ctx, stamps): EngineResult<void> {
    const s = state as ClassicRasterPipelineState
    ctx.renderer.drawStamps(state.strokeId, stamps)
    for (const stamp of stamps) {
      s.dirty.add(stamp.position.x, stamp.position.y, stamp.size / 2 + 2)
    }
    return ok(undefined)
  },

  finalize(state, ctx): EngineResult<{ undoPayload: HistoryPayload; redoPayload: HistoryPayload; approxBytes?: number }> {
    const s = state as ClassicRasterPipelineState
    const layerId = state.session.session.config.targetLayerId
    const id = state.strokeId
    const resolvedConstraint = state.session.session.config.resolvedConstraint
    const hasMaskConstraint = resolvedConstraint.kind === 'mask'
    const snapshot = ctx.store!.getSnapshot()

    if (s.dirty.hasAny()) {
      const bounds = s.dirty.bounds()!
      const tiles = tilesForRect(bounds, snapshot.size)
      const undoPayload = buildTileDelta(ctx.renderer, layerId, tiles)
      ctx.renderer.compositeActiveStrokeIntoLayer(id, layerId)
      if (hasMaskConstraint) {
        const undoData = (undoPayload.kind === 'paint_raster_tile_delta')
          ? undoPayload.data.tiles
          : []
        applyConstraintToTiles(
          ctx.renderer, layerId, tiles, undoData,
          resolvedConstraint,
          snapshot.size.width, snapshot.size.height,
        )
      }
      const redoPayload = buildTileDelta(ctx.renderer, layerId, tiles)
      const approxBytes = tileDeltaBytes(undoPayload) + tileDeltaBytes(redoPayload)
      return ok({ undoPayload, redoPayload, approxBytes })
    }

    ctx.renderer.compositeActiveStrokeIntoLayer(id, layerId)
    const undoPayload = buildTileDelta(ctx.renderer, layerId, [])
    const redoPayload = buildTileDelta(ctx.renderer, layerId, [])
    return ok({ undoPayload, redoPayload, approxBytes: 0 })
  },

  cancel(_state, _ctx): void {
    // Nothing to clean up beyond discarding the active stroke (handled by dispatcher)
  },
})
