import type { StrokeId } from '../../types/ids.js'
import type { LockedStrokeConfig } from '../../types/stroke.js'
import type { EngineResult } from '../../types/result.js'
import type { HistoryPayload } from '../../types/history.js'
import type { DrawingRenderer } from '../../types/renderer.js'
import type { ManagedSession, StrokeSessionManager } from '../../stroke/session.js'
import type { HistoryStore } from '../../history/store.js'
import type { SnapshotStore } from '../../document/snapshot-store.js'
import type { ModuleRegistry } from '../../registry/module-registry.js'
import type { ModuleContext } from '../../types/module.js'
import type { StampCommand } from '../../types/renderer.js'
import type { ProcessedPoint } from '../../stroke/point-history.js'
import type { SurfaceSampler } from '../../types/surface-sampling.js'
import type { SurfaceSamplingParams } from '../../types/surface-sampling.js'

export type MaterialStrokeRouteKind =
  | 'classic-raster'
  | 'paint-source-raster'
  | 'watercolor-wet'
  | 'live-material-acrylic'
  | 'live-material-oil'
  | 'crayon-raster'

export type PipelineStrokeState = {
  readonly strokeId: StrokeId
  readonly session: ManagedSession
  readonly pipelineKind: MaterialStrokeRouteKind
} & Record<string, unknown>

export type PipelineContext = {
  renderer: DrawingRenderer
  modules: ModuleRegistry
  sessions: StrokeSessionManager
  history: HistoryStore
  store: SnapshotStore | null
  buildModuleContext: () => ModuleContext
  surfaceSampler?: SurfaceSampler
  surfaceSamplingParams?: SurfaceSamplingParams
}

export interface MaterialPipeline {
  readonly routeKind: MaterialStrokeRouteKind
  begin(config: LockedStrokeConfig, ctx: PipelineContext): EngineResult<PipelineStrokeState>
  appendInput(
    state: PipelineStrokeState,
    ctx: PipelineContext,
    stamps: readonly StampCommand[],
    processed: readonly ProcessedPoint[],
  ): EngineResult<void>
  finalize(
    state: PipelineStrokeState,
    ctx: PipelineContext,
  ): EngineResult<{
    undoPayload: HistoryPayload
    redoPayload: HistoryPayload
    approxBytes?: number
    noOp?: boolean
    supplementary?: {
      undoPayload: HistoryPayload
      redoPayload: HistoryPayload
      approxBytes?: number
    }
  }>
  cancel(state: PipelineStrokeState, ctx: PipelineContext): void
}
