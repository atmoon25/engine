import type { LockedStrokeConfig } from '../../types/stroke.js'
import type { EngineResult } from '../../types/result.js'
import { ok } from '../../util/result.js'
import type { HistoryPayload } from '../../types/history.js'
import { buildTileDelta } from '../../history/payloads/paint-raster-tile-delta.js'
import type { WatercolorMaterialDelta } from '../../types/material-state-delta.js'
import type { WetSimulationModule } from '../../modules/wet-simulation-module.js'
import type { MaterialPipeline, PipelineContext, PipelineStrokeState } from './pipeline-types.js'
import {
  stampsToWetSplats, paintSourceRequiresPerStampSampling,
  type WatercolorPaintSourceState,
  type WatercolorStampPathState,
} from '../operations/watercolor-deposit.js'
import { WATERCOLOR_CAPABILITIES } from '../../types/material-capabilities.js'

export type WatercolorWetPipelineState = PipelineStrokeState & {
  layerId: import('../../types/ids.js').LayerId
  wetParams: import('../../types/wet-sim.js').ResolvedWatercolorParams
  paintSourceState?: WatercolorPaintSourceState
  stampPathState: WatercolorStampPathState
  emitFootprint: boolean
}

const getWetSimModule = (ctx: PipelineContext): WetSimulationModule | null => {
  const m = ctx.modules.get('official.wet-simulation') as WetSimulationModule | null
  return m
}

export const createWatercolorWetPipeline = (): MaterialPipeline => ({
  routeKind: 'watercolor-wet',

  begin(config, ctx): EngineResult<PipelineStrokeState> {
    const wet = getWetSimModule(ctx)
    const state = wet?.getStrokeState(config.strokeId)
    if (!state) {
      return ok({
        strokeId: config.strokeId,
        session: ctx.sessions.get(config.strokeId)!,
        pipelineKind: 'watercolor-wet',
        layerId: config.targetLayerId,
        wetParams: ({} as import('../../types/wet-sim.js').ResolvedWatercolorParams),
        stampPathState: { prevPosition: null, cumulativeDistance: 0 },
        emitFootprint: false,
      } as WatercolorWetPipelineState)
    }
    ctx.renderer.beginWetLayer?.(config.targetLayerId, state.resolvedParams)

    const paint = config.resolvedPaint
    let paintSourceState: WatercolorPaintSourceState | undefined
    if (paint && paintSourceRequiresPerStampSampling(paint)) {
      const samplingSpace = config.resolvedPaintSamplingSpace ?? 'document'
      const emitFootprint = samplingSpace === 'stamp'
        && !!(ctx.renderer.materialCapabilities?.get(WATERCOLOR_CAPABILITIES.PER_PIXEL_PAINT_SOURCE))
      paintSourceState = {
        paint,
        samplingSpace,
        prevPosition: null,
        cumulativeDistance: 0,
        ...(emitFootprint ? { emitFootprint: true } : {}),
      }
    }

    return ok({
      strokeId: config.strokeId,
      session: ctx.sessions.get(config.strokeId)!,
      pipelineKind: 'watercolor-wet',
      layerId: config.targetLayerId,
      wetParams: state.resolvedParams,
      paintSourceState,
      stampPathState: { prevPosition: null, cumulativeDistance: 0 },
      emitFootprint: !!paintSourceState?.emitFootprint,
    } as WatercolorWetPipelineState)
  },

  appendInput(state, ctx, stamps): EngineResult<void> {
    const s = state as WatercolorWetPipelineState
    const wet = getWetSimModule(ctx)
    const strokeState = wet?.getStrokeState(state.strokeId)
    if (!strokeState) {
      ctx.renderer.drawStamps(state.strokeId, stamps)
      return ok(undefined)
    }
    const splats = stampsToWetSplats({
      stamps,
      resolvedParams: strokeState.resolvedParams,
      strokeKS: strokeState.ks,
      ...(s.paintSourceState ? { paintSourceState: s.paintSourceState } : {}),
      ...(s.stampPathState ? { stampPathState: s.stampPathState } : {}),
    })
    ctx.renderer.depositWetSplat?.(s.layerId, splats, strokeState.resolvedParams)
    return ok(undefined)
  },

  finalize(state, ctx): EngineResult<{ undoPayload: HistoryPayload; redoPayload: HistoryPayload; approxBytes?: number; supplementary?: { undoPayload: HistoryPayload; redoPayload: HistoryPayload; approxBytes?: number } }> {
    const s = state as WatercolorWetPipelineState
    ctx.renderer.endWetLayer?.(s.layerId)
    const undoPayload = buildTileDelta(ctx.renderer, s.layerId, [])
    const redoPayload = buildTileDelta(ctx.renderer, s.layerId, [])
    // Supplementary material-state delta for future undo keyframes.
    // GPU texture readback is not yet exposed, so tiles are empty;
    // wetnessMax and resolvedParams carry the CPU-side state.
    const wet = getWetSimModule(ctx)
    const layerState = wet?.getLayerState(s.layerId)
    const wetDelta: WatercolorMaterialDelta = {
      kind: 'watercolor',
      layerId: s.layerId,
      rect: { x: 0, y: 0, width: 0, height: 0 },
      tiles: [],
      wetnessMax: layerState?.wetnessMax ?? 0,
      resolvedParams: layerState?.resolvedParams ?? s.wetParams,
    }
    const supplementary = {
      undoPayload: { kind: 'material_state_delta', data: { family: 'watercolor', payload: wetDelta } } as HistoryPayload,
      redoPayload: { kind: 'material_state_delta', data: { family: 'watercolor', payload: wetDelta } } as HistoryPayload,
      approxBytes: 0,
    }
    return ok({ undoPayload, redoPayload, approxBytes: 0, supplementary })
  },

  cancel(state, ctx): void {
    const s = state as WatercolorWetPipelineState
    ctx.renderer.discardWetLayer?.(s.layerId)
    ctx.renderer.endWetLayer?.(s.layerId)
  },
})
