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
import { crayonDeposit } from '../../materials/crayon-deposit.js'
import { resolveSurfaceLayerParams } from '../../materials/surface-params.js'
import type { SurfaceSamplingParams } from '../../types/surface-sampling.js'
import type { SurfaceSampler } from '../../types/surface-sampling.js'
import { SURFACE_ID_NONE } from '../../types/surface.js'

export type CrayonRasterPipelineState = PipelineStrokeState & {
  cache: StrokeCoverageCache
  contactAccumulator: ContactAccumulator
  surfaceSampler: SurfaceSampler | null
  surfaceParams: SurfaceSamplingParams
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
    return ok({
      strokeId: config.strokeId,
      session: ctx.sessions.get(config.strokeId)!,
      pipelineKind: 'crayon-raster',
      cache,
      contactAccumulator,
      surfaceSampler: ctx.surfaceSampler ?? null,
      surfaceParams: resolveSurfaceLayerParams(),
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

    // Apply crayon substrate modulation if sampler is available
    if (s.surfaceSampler && s.surfaceParams.surfaceId !== SURFACE_ID_NONE) {
      const sampler = s.surfaceSampler
      const params = s.surfaceParams
      const cacheSize = s.cache.getTileSize()
      const stampsMeta = s.cache.getStampMetadata()
      const tileSize = cacheSize

      for (const tile of colored) {
        const tileX = tile.tileX
        const tileY = tile.tileY
        const tileOriginX = tileX * tileSize
        const tileOriginY = tileY * tileSize
        const coverage = s.cache.getTile(tileX, tileY)

        for (let r = 0; r < tileSize; r++) {
          const docY = tileOriginY + (tileSize - 1 - r)
          if (docY < 0 || docY >= documentSize.height) continue
          for (let lx = 0; lx < tileSize; lx++) {
            const localIdx = r * tileSize + lx
            const docX = tileOriginX + lx
            if (docX < 0 || docX >= documentSize.width) continue

            const coverageAlpha = coverage ? (coverage.alpha[localIdx] ?? 0) / 255 : 0
            if (coverageAlpha <= 0) continue

            // Estimate pressure and pass count from nearest stamp metadata.
            // StrokeStampMetadata carries opacity as a pressure proxy —
            // higher stamp opacity implies higher applied pressure.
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

            // Scale pixel alpha by ratio of depositAlpha to coverageAlpha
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

    ctx.renderer.previewPaintSourceStrokeTiles?.(state.strokeId, colored)
    return ok(undefined)
  },

  finalize(state, ctx): EngineResult<{ undoPayload: HistoryPayload; redoPayload: HistoryPayload; approxBytes?: number }> {
    const s = state as CrayonRasterPipelineState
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
    // Cache and contactAccumulator are discarded when pipeline state is dropped
  },
})
