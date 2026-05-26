import type { LockedStrokeConfig } from '../../types/stroke.js'
import type { EngineResult } from '../../types/result.js'
import { ok, err } from '../../util/result.js'
import type { HistoryPayload } from '../../types/history.js'
import type { MaterialsModule } from '../../modules/materials-module.js'
import type { AcrylicOilMaterialDelta } from '../../types/material-state-delta.js'
import type { LiveMaterialStrokeRuntime } from '../../materials/live-material-stroke.js'
import type { MaterialPipeline, PipelineContext, PipelineStrokeState } from './pipeline-types.js'

export type LiveMaterialPipelineState = PipelineStrokeState & {
  runtime: LiveMaterialStrokeRuntime
}

const getMaterialsModule = (ctx: PipelineContext): MaterialsModule | null => {
  const m = ctx.modules.get('official.materials') as MaterialsModule | null
  return m
}

export const createLiveMaterialPipeline = (
  family: 'acrylic' | 'oil',
): MaterialPipeline => ({
  routeKind: family === 'acrylic' ? 'live-material-acrylic' : 'live-material-oil',

  begin(config, ctx): EngineResult<PipelineStrokeState> {
    const materials = getMaterialsModule(ctx)
    const managed = ctx.sessions.get(config.strokeId)
    if (!materials || !managed) {
      return err('unsupported_feature',
        `${family} material stroke could not allocate runtime`)
    }
    const snapshot = ctx.store!.getSnapshot()
    const runtime = materials.createLiveMaterialStrokeRuntime(managed.session, snapshot.size)
    if (!runtime) {
      return err('unsupported_feature',
        `${family} material stroke could not allocate runtime`)
    }
    return ok({
      strokeId: config.strokeId,
      session: managed,
      pipelineKind: family === 'acrylic' ? 'live-material-acrylic' : 'live-material-oil',
      runtime,
    } as LiveMaterialPipelineState)
  },

  appendInput(state, ctx, stamps): EngineResult<void> {
    const s = state as LiveMaterialPipelineState
    const materials = getMaterialsModule(ctx)
    if (!materials) return ok(undefined)
    const tiles = materials.appendLiveMaterialStamps(s.runtime, stamps)
    if (tiles.length === 0) return ok(undefined)
    ctx.renderer.previewPaintSourceStrokeTiles?.(state.strokeId, tiles)
    return ok(undefined)
  },

  finalize(state, ctx): EngineResult<{ undoPayload: HistoryPayload; redoPayload: HistoryPayload; approxBytes?: number; noOp?: boolean; supplementary?: { undoPayload: HistoryPayload; redoPayload: HistoryPayload; approxBytes?: number } }> {
    const s = state as LiveMaterialPipelineState
    const materials = getMaterialsModule(ctx)
    if (!materials) {
      return err('unsupported_feature', 'live material finalize requires official materials module')
    }
    const layerId = state.session.session.config.targetLayerId
    const result = materials.commitLiveMaterialStroke(s.runtime, ctx.renderer)
    // Capture material state AFTER commit for the supplementary delta.
    const layerState = materials.getLayerState(layerId)
    const materialDelta: AcrylicOilMaterialDelta = {
      kind: s.pipelineKind === 'live-material-acrylic' ? 'acrylic' : 'oil',
      layerId,
      pigmentLoad: layerState?.pigmentLoad ?? 0,
      clockMs: layerState?.clockMs ?? 0,
      tiles: layerState?.tileCoords().map(c => layerState.snapshotTile(c.tileX, c.tileY)) ?? [],
    }
    const suppBytes = materialDelta.tiles.reduce((sum, t) => {
      if (t.empty) return sum
      const ch = t.channels ?? {}
      return sum + Object.values(ch).reduce((s, arr) => s + (arr?.length ?? 0) * 4, 0)
    }, 0)
    const supplementary = {
      undoPayload: { kind: 'material_state_delta', data: { family: materialDelta.kind, payload: materialDelta } } as HistoryPayload,
      redoPayload: { kind: 'material_state_delta', data: { family: materialDelta.kind, payload: materialDelta } } as HistoryPayload,
      approxBytes: suppBytes,
    }
    return ok({
      undoPayload: result.undoPayload,
      redoPayload: result.redoPayload,
      approxBytes: result.approxBytes,
      noOp: result.noOp,
      supplementary,
    })
  },

  cancel(_state, _ctx): void {
    // Runtime is discarded when pipeline state is dropped
  },
})
