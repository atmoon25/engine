import type { LockedStrokeConfig } from '../../types/stroke.js'
import type { EngineResult } from '../../types/result.js'
import { ok } from '../../util/result.js'
import type { HistoryPayload } from '../../types/history.js'
import type { StampCommand } from '../../types/renderer.js'
import {
  StrokeCoverageCache, createStrokeCoverageCacheFromConfig,
} from '../operations/stroke-coverage.js'
import {
  colorCoverageWithPaintSource, commitPaintSourceStrokeTiles,
} from '../operations/paint-source-stroke.js'
import type { MaterialPipeline, PipelineContext, PipelineStrokeState } from './pipeline-types.js'
import {
  createContactAccumulator,
  type ContactAccumulator,
} from '../../stroke/contact-accumulator.js'

export type PaintSourceRasterPipelineState = PipelineStrokeState & {
  cache: StrokeCoverageCache
  contactAccumulator: ContactAccumulator
}

export const createPaintSourceRasterPipeline = (): MaterialPipeline => ({
  routeKind: 'paint-source-raster',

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
    return ok({
      strokeId: config.strokeId,
      session: ctx.sessions.get(config.strokeId)!,
      pipelineKind: 'paint-source-raster',
      cache,
      contactAccumulator,
    } as PaintSourceRasterPipelineState)
  },

  appendInput(state, _ctx, stamps): EngineResult<void> {
    const s = state as PaintSourceRasterPipelineState
    const cfg = state.session.session.config
    const paint = cfg.resolvedPaint
    if (!paint) return ok(undefined)
    const samplingSpace = cfg.resolvedPaintSamplingSpace ?? 'document'
    const documentSize = s.cache.getDocumentSize()
    s.cache.addStamps(stamps)
    s.contactAccumulator.appendStamps(stamps)
    const dirty = s.cache.drainDirty()
    if (dirty.length === 0) return ok(undefined)
    const colored = colorCoverageWithPaintSource({
      cache: s.cache,
      paint,
      samplingSpace,
      documentSize,
      tilesToColor: dirty,
      constraint: cfg.resolvedConstraint,
    })
    if (colored.length === 0) return ok(undefined)
    _ctx.renderer.previewPaintSourceStrokeTiles?.(state.strokeId, colored)
    return ok(undefined)
  },

  finalize(state, ctx): EngineResult<{ undoPayload: HistoryPayload; redoPayload: HistoryPayload; approxBytes?: number }> {
    const s = state as PaintSourceRasterPipelineState
    const layerId = state.session.session.config.targetLayerId
    const cfg = state.session.session.config
    const paint = cfg.resolvedPaint!
    const samplingSpace = cfg.resolvedPaintSamplingSpace ?? 'document'
    const snapshot = ctx.store!.getSnapshot()
    const result = commitPaintSourceStrokeTiles({
      renderer: ctx.renderer,
      layerId,
      cache: s.cache,
      paint,
      samplingSpace,
      documentSize: snapshot.size,
      constraint: cfg.resolvedConstraint,
    })
    return ok({
      undoPayload: result.undoPayload,
      redoPayload: result.redoPayload,
      approxBytes: result.approxBytes,
    })
  },

  cancel(_state, _ctx): void {
    // Cache and contactAccumulator are discarded automatically when the pipeline state is dropped
  },
})
