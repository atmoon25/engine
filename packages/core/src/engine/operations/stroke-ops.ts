import type { StrokeId } from '../../types/ids.js'
import { strokeId } from '../../types/ids.js'
import type { NormalizedInputEvent } from '../../types/input.js'
import type { StrokeInvocation } from '../../types/stroke.js'
import type { EngineResult } from '../../types/result.js'
import { ok, err } from '../../util/result.js'
import { now } from '../../util/clock.js'
import { nextId } from '../../util/id.js'
import { lockStrokeConfig } from '../../brush/lock-config.js'
import type { BrushRegistry } from '../../brush/registry.js'
import type { StrokeSessionManager, ManagedSession } from '../../stroke/session.js'
import type { SnapshotStore } from '../../document/snapshot-store.js'
import type { HistoryStore } from '../../history/store.js'
import type { HistoryPayload } from '../../types/history.js'
import type { DrawingRenderer } from '../../types/renderer.js'
import { findLayer } from '../../document/layer-lookup.js'
import { SURFACE_ID_NONE } from '../../types/surface.js'
import { validateInputEvent } from '../../input/validate.js'
import { flattenMoveSamples } from '../../input/normalize-samples.js'
import { DirtyTracker } from '../../history/dirty-tracker.js'
import { buildTileDelta, tileDeltaBytes, tilesForRect } from '../../history/payloads/paint-raster-tile-delta.js'
import type { PerformanceManager } from '../../performance/index.js'
import type { DiagnosticsManager } from '../../diagnostics/index.js'
import type { StrokeDebugEvent } from '../../types/engine.js'
import type { ProcessedPoint } from '../../stroke/point-history.js'
import type { StampCommand } from '../../types/renderer.js'
import type { FxManager, FxStrokeEvent, FxStrokeEventKind, FxStrokePoint } from '../../fx/index.js'
import type { EngineStateMachine } from '../state-machine.js'
import type { ModuleRegistry } from '../../registry/module-registry.js'
import type { ModuleContext } from '../../types/module.js'
import type { WetSimulationModule } from '../../modules/wet-simulation-module.js'
import type { MaterialsModule } from '../../modules/materials-module.js'
import type { LiveMaterialStrokeRuntime } from '../../materials/live-material-stroke.js'
import type { MaskAssetRegistry } from '../../constraints/mask-asset-registry.js'
import type { RegionMapRegistry } from '../../regions/region-map-registry.js'
import type { PaintImageRegistry } from '../../paint/paint-image-registry.js'
import type { AssetRegistry } from '../../registry/asset-registry.js'
import type { SurfaceRegistry } from '../../surfaces/surface-registry.js'
import type { SurfaceSampler, SurfaceSamplingParams } from '../../types/surface-sampling.js'

import { resolveRasterConstraint } from '../../constraints/constraint-resolver.js'
import { isPointAllowedByConstraint } from '../../constraints/constraint-evaluator.js'
import { applyConstraintToTiles } from './constraint-composite.js'
import type { ResolvedRasterConstraint } from '../../types/constraint.js'
import {
  StrokeCoverageCache, createStrokeCoverageCacheFromConfig,
} from './stroke-coverage.js'
import {
  colorCoverageWithPaintSource, commitPaintSourceStrokeTiles,
} from './paint-source-stroke.js'
import { representativeColorFromResolvedPaint } from './paint-source.js'
import {
  stampsToWetSplats, paintSourceRequiresPerStampSampling,
  type WatercolorPaintSourceState,
  type WatercolorStampPathState,
} from './watercolor-deposit.js'
import { resolveWatercolorParams } from '../../materials/watercolor-params.js'
import { WATERCOLOR_PAPER_NONE } from '../../types/wet-sim.js'
import type { WatercolorMaterialDelta, AcrylicOilMaterialDelta } from '../../types/material-state-delta.js'
import { materialStatePayloadBytes } from '../../materials/material-tile-state.js'
import { WATERCOLOR_CAPABILITIES } from '../../types/material-capabilities.js'
import { checkMaterialCapabilities } from './material-capability-check.js'
import {
  decideMaterialStrokeRoute, isLiveMaterialRoute,
} from './live-material-router.js'
import { PipelineRegistry } from '../pipelines/pipeline-registry.js'
import type {
  MaterialPipeline,
  PipelineStrokeState,
  PipelineContext,
} from '../pipelines/pipeline-types.js'
import {
  createClassicRasterPipeline,
  createPaintSourceRasterPipeline,
  createWatercolorWetPipeline,
  createLiveMaterialPipeline,
  createCrayonRasterPipeline,
} from '../pipelines/index.js'

/**
 * FX hooks (bubble spawner, etc.) read a single representative color
 * from each stroke event. Erase strokes carry no paint, so we publish
 * opaque-black; otherwise we sample the resolved PaintSource.
 */
const FX_ERASE_COLOR = { r: 0, g: 0, b: 0, a: 1 } as const

export type StrokeOpsContext = {
  store: SnapshotStore | null
  brushes: BrushRegistry
  sessions: StrokeSessionManager
  history: HistoryStore
  renderer: DrawingRenderer
  performance: PerformanceManager
  fx: FxManager
  diagnostics: DiagnosticsManager
  maskAssets: MaskAssetRegistry
  regionMaps: RegionMapRegistry
  paintImages: PaintImageRegistry
  assets: AssetRegistry
  /**
   * Phase 3 — engine-side set of paperIds the host has registered
   * via {@link DrawingEngine.registerPaperTexture}. The watercolor
   * stroke gate consults this to decide whether the layer is
   * actually requesting paper texture (vs. holding a stale id with
   * no asset behind it). Empty by default — strokes pay nothing for
   * the lookup when no host has registered any paper.
   */
  paperTextures: ReadonlySet<string>
  /**
   * Plan 2 — engine-side surface registry. The watercolor stroke
   * gate also checks this so surfaces registered via
   * {@link DrawingEngine.registerSurface} count as valid paper ids.
   */
  surfaces: SurfaceRegistry
  surfaceSampler: SurfaceSampler
  emitChanged: () => void
  emitFinalized: (id: StrokeId) => void
  emitDebug: (payload: StrokeDebugEvent) => void
  scheduleRender: () => void
  stateMachine: EngineStateMachine
  modules: ModuleRegistry
  buildModuleContext: () => ModuleContext
}

const toFxPoints = (points: readonly ProcessedPoint[]): readonly FxStrokePoint[] =>
  points.map(p => ({ x: p.x, y: p.y, pressure: p.pressure, timestamp: p.timestamp }))

const emitFxEvent = (
  ctx: StrokeOpsContext,
  kind: FxStrokeEventKind,
  managed: ManagedSession,
  points: readonly ProcessedPoint[],
  timestamp: number,
): void => {
  if (ctx.fx.list().length === 0) return
  const cfg = managed.session.config
  const event: FxStrokeEvent = {
    kind,
    strokeId: managed.session.id,
    brushId: cfg.brush.id,
    color: cfg.resolvedPaint
      ? representativeColorFromResolvedPaint(cfg.resolvedPaint)
      : FX_ERASE_COLOR,
    points: toFxPoints(points),
    timestamp,
  }
  ctx.fx.emitStrokeEvent(event)
}

const toDebug = (
  strokeId: StrokeId,
  processedPoints: readonly ProcessedPoint[],
  stamps: readonly StampCommand[],
): StrokeDebugEvent => ({
  strokeId,
  processedPoints: processedPoints.map(p => ({ x: p.x, y: p.y, pressure: p.pressure })),
  stamps: stamps.map(s => ({ x: s.position.x, y: s.position.y, size: s.size })),
})

const dirtyByStroke = new WeakMap<ManagedSession, DirtyTracker>()
const lastEventByStroke = new WeakMap<ManagedSession, NormalizedInputEvent>()
const wetStrokes = new WeakSet<ManagedSession>()
const paintSourceStrokes = new WeakMap<ManagedSession, StrokeCoverageCache>()
/**
 * Per-stroke PaintSource state for the wet pipeline. Populated only
 * when the resolved PaintSource is non-solid AND the brush+layer
 * pair routes into the wet pipeline; the watercolor deposit code
 * uses it to track stroke-space sampling coordinates as new stamp
 * batches arrive.
 */
const wetPaintSourceState = new WeakMap<ManagedSession, WatercolorPaintSourceState>()
/**
 * Per-stroke path state for the wet pipeline. Tracks
 * `cumulativeStrokeDistance` and the previous stamp position so each
 * `WetSplatCommand` carries the same continuous stroke-axis metadata
 * the masked-source CPU rasterizer's `StrokeStampMetadata` does.
 * Populated for every wet stroke (independent of paint kind) because
 * the renderer's brush-texture `'per-stroke'` mapping reads from
 * those fields.
 */
const wetStampPathState = new WeakMap<ManagedSession, WatercolorStampPathState>()
const liveMaterialStrokes = new WeakMap<ManagedSession, LiveMaterialStrokeRuntime>()

const pipelineRegistry = new PipelineRegistry()
pipelineRegistry.register('classic-raster', createClassicRasterPipeline())
pipelineRegistry.register('paint-source-raster', createPaintSourceRasterPipeline())
pipelineRegistry.register('watercolor-wet', createWatercolorWetPipeline())
pipelineRegistry.register('live-material-acrylic', createLiveMaterialPipeline('acrylic'))
pipelineRegistry.register('live-material-oil', createLiveMaterialPipeline('oil'))
pipelineRegistry.register('crayon-raster', createCrayonRasterPipeline())

const pipelineStrokeStates = new WeakMap<ManagedSession, PipelineStrokeState>()

const buildPipelineContext = (
  ctx: StrokeOpsContext,
  targetLayerId?: import('../../types/ids.js').LayerId,
): PipelineContext => {
  // Phase 7: Read the stroke's target layer material params for surface fields.
  // Uses the explicit targetLayerId (from the stroke config) when available —
  // this is the canonical source because strokes always target a specific layer.
  // Falls back to snapshot.activeLayerId for callers that don't carry a stroke
  // context (e.g. non-pipeline paths that still build a context).
  // TODO(phase-8): If all callers acquire targetLayerId (e.g. from the stroke
  // session or renderer state), remove the activeLayerId fallback entirely.
  let surfaceSamplingParams: SurfaceSamplingParams | undefined
  if (ctx.store) {
    const snapshot = ctx.store.getSnapshot()
    const layerId = targetLayerId ?? snapshot.activeLayerId
    if (layerId) {
      const layer = findLayer(snapshot, layerId)
      if (layer && layer.kind === 'material_raster' && layer.materialParams) {
        const mp = layer.materialParams as Readonly<Record<string, unknown>>
        if (typeof mp.surfaceId === 'string' && mp.surfaceId !== SURFACE_ID_NONE) {
          surfaceSamplingParams = {
            surfaceId: mp.surfaceId,
            surfaceScale: typeof mp.surfaceScale === 'number' ? mp.surfaceScale : 1,
            surfaceStrength: typeof mp.surfaceStrength === 'number' ? mp.surfaceStrength : 1,
            surfaceRotation: typeof mp.surfaceRotation === 'number' ? mp.surfaceRotation : 0,
          }
        }
      }
    }
  }

  return {
    renderer: ctx.renderer,
    modules: ctx.modules,
    sessions: ctx.sessions,
    history: ctx.history,
    store: ctx.store,
    buildModuleContext: ctx.buildModuleContext,
    surfaceSampler: ctx.surfaceSampler,
    ...(surfaceSamplingParams !== undefined ? { surfaceSamplingParams } : {}),
  }
}

const isPaintSourceStroke = (managed: ManagedSession): boolean =>
  paintSourceStrokes.has(managed)

const isLiveMaterialStroke = (managed: ManagedSession): boolean =>
  liveMaterialStrokes.has(managed)

const getWetSimModule = (ctx: StrokeOpsContext): WetSimulationModule | null => {
  const m = ctx.modules.get('official.wet-simulation') as WetSimulationModule | null
  return m
}

const getMaterialsModule = (ctx: StrokeOpsContext): MaterialsModule | null => {
  const m = ctx.modules.get('official.materials') as MaterialsModule | null
  return m
}

/**
 * Determine whether a stroke should go through the wet-paint pipeline. Both
 * the brush's material family AND the target layer's material family must be
 * `watercolor`. If either isn't, the stroke falls back to classic stamps —
 * this lets dry brushes (pencil, marker) coexist on a watercolor layer, and
 * watercolor brushes coexist on a plain paint_raster (they'll look muted
 * without the K-M pipeline, but still draw).
 */
const isWetStroke = (ctx: StrokeOpsContext, managed: ManagedSession): boolean => {
  const cfg = managed.session.config
  // Low-tier devices bypass the wet-sim pipeline entirely. The float
  // textures (pigmentA/B, wetMap, velocityA/B) are ~40 B/pixel per wet
  // layer, and running capillary/advect/diffuse/evaporate per tick costs
  // several draw passes every frame while wet — both too much for phones
  // and integrated GPUs that the perf manager already classifies as low.
  // Watercolor brushes still draw; they just go through the classic stamp
  // path, which looks less authentic but keeps the canvas responsive.
  if (cfg.performanceTier === 'low') return false
  if (cfg.brush.material?.family !== 'watercolor') return false
  if (!ctx.store) return false
  const snapshot = ctx.store.getSnapshot()
  const layer = findLayer(snapshot, cfg.targetLayerId)
  if (!layer) return false
  if (layer.kind !== 'material_raster') return false
  return layer.materialFamily === 'watercolor'
}

const drawStampsOrSplats = (
  ctx: StrokeOpsContext,
  managed: ManagedSession,
  stamps: readonly StampCommand[],
  processedPoints: readonly ProcessedPoint[] = [],
): void => {
  if (stamps.length === 0) return
  const id = managed.session.id
  // Pipeline path (primary for wired routes)
  const pipelineState = pipelineStrokeStates.get(managed)
  if (pipelineState) {
    const pipeline = pipelineRegistry.get(pipelineState.pipelineKind)
    if (pipeline) {
      const pipelineCtx = buildPipelineContext(ctx, managed.session.config.targetLayerId)
      pipeline.appendInput(pipelineState, pipelineCtx, stamps, processedPoints)
      return
    }
  }
  // Old paths (fallback for watercolor and live-material)
  if (liveMaterialStrokes.has(managed)) {
    dispatchLiveMaterialStamps(ctx, managed, stamps)
    return
  }
  if (paintSourceStrokes.has(managed)) {
    // PaintSource strokes go through the coverage + colored-tile path,
    // not the renderer's per-stamp drawStamps. Coverage tiles are the
    // single source of truth for both preview and finalize, so the
    // user sees the same colored pixels mid-stroke and at pen-up.
    dispatchPaintSourceStamps(ctx, managed, stamps)
    return
  }
  if (!wetStrokes.has(managed)) {
    ctx.renderer.drawStamps(id, stamps)
    return
  }
  const wet = getWetSimModule(ctx)
  const state = wet?.getStrokeState(id)
  if (!wet || !state) {
    // Fallback if the module didn't register state for this stroke.
    ctx.renderer.drawStamps(id, stamps)
    return
  }
  const layerId = managed.session.config.targetLayerId
  // Watercolor consumes PaintSource as the initial pigment deposit:
  // for non-solid paint we sample per stamp position so gradient /
  // rainbow / pattern PaintSources actually reach the wet pipeline as
  // varying K instead of being collapsed to a single representative
  // color. Solid PaintSource still fast-paths through the per-stroke
  // K/S derived from the brush's pigment preset.
  const paintSourceState = wetPaintSourceState.get(managed)
  const stampPathState = wetStampPathState.get(managed)
  const splats = stampsToWetSplats({
    stamps,
    resolvedParams: state.resolvedParams,
    strokeKS: state.ks,
    ...(paintSourceState ? { paintSourceState } : {}),
    ...(stampPathState ? { stampPathState } : {}),
  })
  ctx.renderer.depositWetSplat?.(layerId, splats, state.resolvedParams)
}

const dispatchLiveMaterialStamps = (
  ctx: StrokeOpsContext,
  managed: ManagedSession,
  stamps: readonly StampCommand[],
): void => {
  const runtime = liveMaterialStrokes.get(managed)
  if (!runtime) return
  const materials = getMaterialsModule(ctx)
  if (!materials) return
  const tiles = materials.appendLiveMaterialStamps(runtime, stamps)
  if (tiles.length === 0) return
  ctx.renderer.previewPaintSourceStrokeTiles?.(managed.session.id, tiles)
}

const dispatchPaintSourceStamps = (
  ctx: StrokeOpsContext,
  managed: ManagedSession,
  stamps: readonly StampCommand[],
): void => {
  const cache = paintSourceStrokes.get(managed)
  if (!cache) return
  const cfg = managed.session.config
  const paint = cfg.resolvedPaint
  if (!paint) return
  const samplingSpace = cfg.resolvedPaintSamplingSpace ?? 'document'
  const documentSize = cache.getDocumentSize()
  // Add stamps to the sparse coverage cache. `addStamps` records the
  // tiles whose alpha bytes changed; the dirty set drained below
  // covers any tile a previous batch already touched but the renderer
  // still needs an updated colored push for (e.g. paint-with-time
  // sampling that depends on stamp metadata gathered later).
  // The paint-aware cache colors each pixel inline at rasterization
  // time using the stamp that won that pixel's coverage. Once a
  // pixel's color is written, only a strictly higher coverage byte
  // can change it — later stamps that don't increase a pixel's
  // coverage NEVER touch its RGBA. That is what gives stroke- and
  // stamp-sampling preview tiles byte-stability under multi-batch
  // appends: an old preview tile cannot recolor when new stamps
  // land in the same tile.
  cache.addStamps(stamps)
  const dirty = cache.drainDirty()
  if (dirty.length === 0) return
  // colorCoverageWithPaintSource short-circuits on paint-aware
  // caches and returns the stored RGBA bytes directly — no
  // re-sample, no nearest-stamp lookup. Same bytes the finalize
  // path will commit.
  const colored = colorCoverageWithPaintSource({
    cache, paint, samplingSpace, documentSize,
    tilesToColor: dirty,
    constraint: cfg.resolvedConstraint,
  })
  if (colored.length === 0) return
  ctx.renderer.previewPaintSourceStrokeTiles?.(managed.session.id, colored)
}

const nowMs = (): number => {
  const g = globalThis as unknown as { performance?: { now(): number } }
  return g.performance?.now?.() ?? Date.now()
}

const recordFirstStampLatency = (ctx: StrokeOpsContext, inputTimestampMs: number): void => {
  if (!ctx.diagnostics.isEnabled()) return
  const latency = nowMs() - inputTimestampMs
  if (latency >= 0 && latency < 1000) ctx.diagnostics.recordStrokeLatency(latency)
}


/**
 * Check a single watercolor capability.
 * When the renderer exposes the Plan-6 extension API, delegates to
 * {@link checkMaterialCapabilities} (which also validates tier
 * availability). Otherwise falls back to the legacy flat
 * {@link RendererCapabilities} flag so existing renderers keep
 * working without migrating.
 *
 * The legacy error message is preserved exactly for test
 * compatibility.
 */
function checkWatercolorCapability(
  ctx: StrokeOpsContext,
  key: import('../../types/material-capabilities.js').MaterialCapabilityKey,
  legacyFlag: keyof import('../../types/renderer.js').RendererCapabilities,
  message: string,
): EngineResult<void> {
  const renderer = ctx.renderer
  if (renderer.getMaterialExtension && renderer.materialCapabilities) {
    const r = checkMaterialCapabilities(
      'watercolor',
      new Map([[key, true]]),
      ctx.performance.getTier(),
      renderer,
    )
    if (!r.ok) {
      // Preserve exact legacy error message for test compatibility.
      return err('unsupported_feature', message)
    }
    return ok(undefined)
  }
  const caps = renderer.getCapabilities?.() ?? {}
  if (!caps[legacyFlag]) {
    return err('unsupported_feature', message)
  }
  return ok(undefined)
}

export const beginStrokeOp = (
  ctx: StrokeOpsContext,
  invocation: StrokeInvocation,
  beginEvent: NormalizedInputEvent,
): EngineResult<{ strokeId: StrokeId }> => {
  const allowed = ctx.stateMachine.assertOpAllowed('beginStroke')
  if (!allowed.ok) return allowed
  if (!ctx.store) return err('invalid_state', 'no document open')
  const snapshot = ctx.store.getSnapshot()
  const layer = findLayer(snapshot, invocation.layerId)
  if (!layer) return err('missing_target', `layer ${invocation.layerId} not found`)
  if (layer.locked) return err('blocked', `layer ${invocation.layerId} is locked`)
  if (layer.kind !== 'paint_raster' && layer.kind !== 'material_raster') {
    return err('invalid_state', `layer kind '${layer.kind}' cannot accept paint strokes`)
  }
  const brush = ctx.brushes.get(invocation.brushId)
  if (!brush) return err('missing_target', `brush ${invocation.brushId} not registered`)
  const validatedBegin = validateInputEvent(null, beginEvent)
  if (!validatedBegin.ok) return validatedBegin
  if (validatedBegin.value.kind !== 'begin') return err('invalid_argument', 'beginEvent must be a begin event')
  // Resolve raster constraint up-front. The resolved mask is copy-owned
  // by the stroke from this point on; later host mutation of the source
  // can't reach in-flight pixels. Unconstrained strokes get the cheap
  // 'none' constant and take the existing fast composite path.
  const resolvedConstraint = resolveRasterConstraint({
    ...(invocation.constraint !== undefined ? { constraint: invocation.constraint } : {}),
    documentWidth: snapshot.size.width,
    documentHeight: snapshot.size.height,
    targetLayerId: invocation.layerId,
    maskRegistry: ctx.maskAssets,
    regionMapRegistry: ctx.regionMaps,
  })
  if (!resolvedConstraint.ok) return resolvedConstraint
  // Block strokes that start outside the constraint. We do not create a
  // session, do not record history, do not allocate active-stroke
  // resources — there is nothing to leave behind.
  if (resolvedConstraint.value.kind === 'mask') {
    const allowed = isPointAllowedByConstraint(
      resolvedConstraint.value,
      validatedBegin.value.sample.x,
      validatedBegin.value.sample.y,
      snapshot.size.width,
      snapshot.size.height,
    )
    if (!allowed) {
      return err('blocked',
        'stroke start point is outside the supplied raster constraint')
    }
    // Wet/watercolor pipeline check. The wet sim writes pigment into
    // float textures the engine doesn't tile-RMW at finalize, so the
    // engine's mask backstop can't reach it. We refuse the stroke
    // unless the renderer advertises that its wet pipeline applies
    // the mask itself (e.g. masking pigment mass at deposit time).
    // This is the brush+layer combination isWetStroke() will pick at
    // session-begin time; checking here without a session lets us
    // reject before any GPU resources are allocated.
    const wouldBeWet =
      ctx.performance.getTier() !== 'low' &&
      brush.material?.family === 'watercolor' &&
      layer.kind === 'material_raster' &&
      layer.materialFamily === 'watercolor'
    if (wouldBeWet) {
      const capCheck = checkWatercolorCapability(
        ctx,
        WATERCOLOR_CAPABILITIES.CONSTRAINED_STROKES,
        'supportsConstrainedWetStrokes',
        'this renderer does not advertise constrained wet-stroke support; ' +
        'either drop the constraint, switch to a non-watercolor brush, or ' +
        'paint on a non-watercolor layer',
      )
      if (!capCheck.ok) return capCheck
    }
  }
  // Watercolor brush + non-solid PaintSource only makes sense on a
  // watercolor material layer — that's where the wet pipeline runs
  // and consumes PaintSource as the initial pigment deposit (Phase 1).
  // On any other layer, the wet pipeline wouldn't run and non-solid
  // paint would silently fall back to single-color stamps via
  // `drawStamps`. Reject the mismatch explicitly rather than allow
  // that silent collapse — the host can either pick a non-watercolor
  // brush or paint on a watercolor layer.
  if (
    brush.material?.family === 'watercolor' &&
    invocation.paint && invocation.paint.kind !== 'solid' &&
    !(layer.kind === 'material_raster' && layer.materialFamily === 'watercolor')
  ) {
    return err('unsupported_feature',
      'watercolor brush with non-solid PaintSource requires a watercolor ' +
      "material layer (the wet pipeline only runs when both brush and layer " +
      "declare watercolor). On a non-watercolor layer, non-solid PaintSource " +
      'would silently collapse to a single-color stamp — pick a non-watercolor ' +
      'brush or a watercolor layer.')
  }
  // Phase 2 — watercolor brush texture / custom-tip deposit. Brushes
  // that carry a coverage-affecting feature (procedural / custom
  // texture, or a custom-shape mask) require the renderer's wet-
  // deposit pass to multiply that alpha into deposit mass per pixel
  // across the footprint. Without that capability, the renderer
  // would silently fall back to a flat soft-circle and the user
  // would see a watercolor stroke that doesn't reflect the brush's
  // declared coverage shape — reject explicitly. The wet-sim path
  // is only entered when both brush and layer are watercolor and the
  // tier isn't 'low', so we mirror those conditions here to avoid
  // false-positive rejections for brushes that wouldn't have hit the
  // wet pipeline anyway.
  if (
    brush.material?.family === 'watercolor' &&
    layer.kind === 'material_raster' &&
    layer.materialFamily === 'watercolor' &&
    ctx.performance.getTier() !== 'low'
  ) {
    // Mirror the lock-time tier gating that strips `brush.texture`
    // when `features.allowTextures` is false (low tier OR degraded
    // mode at any tier). The stripped texture cannot reach the wet-
    // deposit shader, so a missing capability is irrelevant for
    // those strokes — fall through without rejecting. Custom-shape
    // masks are NOT stripped by tier gating, so they always need the
    // capability when set.
    const features = ctx.performance.getFeatures()
    const tex = brush.texture?.kind
    const textureWillSurvive = (tex !== undefined && tex !== 'none') && features.allowTextures
    const hasCustomShape = brush.shape.kind === 'custom'
    const hasTextureCoverage = textureWillSurvive || hasCustomShape
    if (hasTextureCoverage) {
      const capCheck = checkWatercolorCapability(
        ctx,
        WATERCOLOR_CAPABILITIES.TEXTURED_SPLAT_DEPOSIT,
        'supportsTexturedWetSplatDeposit',
        'this renderer does not advertise textured wet-splat deposit ' +
        '(supportsTexturedWetSplatDeposit). The watercolor stroke uses ' +
        (hasCustomShape
          ? "a custom-tip shape mask"
          : `brush texture '${tex}'`) +
        ' which the wet pipeline cannot honor without per-pixel coverage ' +
        'modulation in the deposit shader. Drop the texture / custom ' +
        'tip, switch to a non-watercolor brush, or use a renderer that ' +
        'supports textured wet deposit.',
      )
      if (!capCheck.ok) return capCheck
    }
    // Phase 2B — per-pixel PaintSource pigment across a stamp
    // footprint. `paintSamplingSpace: 'stamp'` with non-solid
    // PaintSource only makes sense if the renderer can sample the
    // PaintSource per fragment; otherwise the stamp-local sample
    // collapses to a constant K (the wet-deposit shader's per-stamp
    // K from `kmColor`), which is the silent fallback the spec
    // explicitly forbids. Solid PaintSource is spatially constant —
    // sampling space is moot — so it always accepts.
    const requestedSpace = invocation.paintSamplingSpace ?? 'document'
    const paintIsNonSolid = invocation.paint && invocation.paint.kind !== 'solid'
    if (requestedSpace === 'stamp' && paintIsNonSolid) {
      const capCheck = checkWatercolorCapability(
        ctx,
        WATERCOLOR_CAPABILITIES.PER_PIXEL_PAINT_SOURCE,
        'supportsPerPixelWetPaintSourceDeposit',
        'this renderer does not advertise per-pixel wet PaintSource ' +
        'deposit (supportsPerPixelWetPaintSourceDeposit). Watercolor ' +
        "with non-solid PaintSource and paintSamplingSpace 'stamp' " +
        'requires the wet-deposit shader to sample the PaintSource at ' +
        'every pixel inside each stamp footprint — otherwise the ' +
        'sample would collapse to a constant K across the footprint. ' +
        "Use 'document' or 'stroke' sampling, switch to solid paint, " +
        'or use a renderer that supports per-pixel wet PaintSource ' +
        'deposit.',
      )
      if (!capCheck.ok) return capCheck
    }
    // Phase 3 — paper / surface texture capability gate. Resolve the
    // watercolor params with the merged (brush ∘ layer ∘ defaults)
    // bag the wet-sim module would see to determine whether the
    // stroke would actually request a real paper texture: a non-
    // sentinel `paperId` whose asset is registered with the engine
    // AND at least one paper-driven brush knob non-zero. Paper
    // height drives three independent shader paths in the wet
    // pipeline:
    //
    //   - `paperGrainStrength` × paperHeight in `wet-deposit-frag`
    //     (per-pixel deposit mass modulation),
    //   - `paperTooth` contrast-stretches paperHeight in
    //     `wet-capillary-frag` (channelisation of capillary flow),
    //   - `granulation` reads paperHeight at the wet front in
    //     `wet-edge-deposit-frag` (sedimentation in paper troughs).
    //
    // ANY of those being non-zero on a registered paper means the
    // renderer is expected to honour the paper texture; missing
    // capability would silently drop a paper-dependent visible
    // effect, which the spec forbids. All three short-circuit
    // gates AND the sentinel / unregistered-id paths preserve the
    // Phase 1/2/2B baseline on capability-less renderers.
    const layerMaterialParams = (layer.kind === 'material_raster')
      ? layer.materialParams
      : undefined
    const resolvedWet = resolveWatercolorParams(
      brush.material?.params, layerMaterialParams,
    )
    const paperRegistered = resolvedWet.paperId !== WATERCOLOR_PAPER_NONE
      && (ctx.paperTextures.has(resolvedWet.paperId) || ctx.surfaces.has(resolvedWet.paperId))
    const paperKnobActive = resolvedWet.paperGrainStrength > 0
      || resolvedWet.paperTooth > 0
      || resolvedWet.granulation > 0
    const wantsPaper = paperRegistered && paperKnobActive
    if (wantsPaper) {
      const capCheck = checkWatercolorCapability(
        ctx,
        WATERCOLOR_CAPABILITIES.PAPER_TEXTURE,
        'supportsWatercolorPaperTexture',
        'this renderer does not advertise watercolor paper-texture ' +
        '(supportsWatercolorPaperTexture). The watercolor layer ' +
        `requested paper '${resolvedWet.paperId}' with at least one ` +
        'paper-driven knob non-zero ' +
        `(paperGrainStrength=${resolvedWet.paperGrainStrength}, ` +
        `paperTooth=${resolvedWet.paperTooth}, ` +
        `granulation=${resolvedWet.granulation}), which the wet-sim ` +
        'path cannot honor without document-fixed paper sampling in ' +
        'the wet-deposit / capillary / edge-deposit / km-composite ' +
        "shaders. Drop the paper (set `paperId: 'none'` or zero out " +
        '`paperGrainStrength` / `paperTooth` / `granulation`), switch ' +
        'to a non-watercolor brush, or use a renderer that supports ' +
        'watercolor paper texture.',
      )
      if (!capCheck.ok) return capCheck
    }
  }
  const id = strokeId(nextId('stroke'))
  const startedAt = now()
  const locked = lockStrokeConfig({
    brush, invocation, strokeId: id, startedAt,
    performanceTier: ctx.performance.getTier(),
    features: ctx.performance.getFeatures(),
    resolvedConstraint: resolvedConstraint.value,
    paintContext: { paintImages: ctx.paintImages },
    assetRegistry: ctx.assets,
  })
  if (!locked.ok) return locked
  const route = decideMaterialStrokeRoute({
    brush: locked.value.brush,
    layer,
    toolMode: locked.value.resolvedToolMode,
    performanceTier: ctx.performance.getTier(),
    lockedConfig: locked.value,
  })
  if (route.kind === 'unsupported-material') {
    return err('unsupported_feature', route.reason)
  }
  if (isLiveMaterialRoute(route) && !getMaterialsModule(ctx)) {
    return err('unsupported_feature',
      `${route.kind} requires the official materials module; refusing classic RGBA fallback`)
  }
  const managed = ctx.sessions.begin({
    strokeId: id,
    pointerId: validatedBegin.value.sample.pointerId,
    config: locked.value,
    startedAt,
  })
  // Both stroke paths still call `beginActiveStroke` so the renderer
  // can size up its active surface, register the resolved constraint
  // mask, and (for the optimized stamp path) prepare to receive
  // drawStamps. Strokes routed through the masked-source CPU path
  // (non-solid PaintSource, custom tip masks, brush textures) also
  // allocate a sparse coverage cache; the renderer's
  // `previewPaintSourceStrokeTiles` takes over from `drawStamps` for
  // the duration of this stroke. Solid PaintSource strokes on
  // renderer-friendly brushes stay on the optimized stamp path —
  // PaintSource is the canonical input model, but the engine derives
  // a single stamp color and fast-paths through the GPU shader.
  ctx.renderer.beginActiveStroke(id, locked.value)
  // Only allocate the masked-source CPU coverage cache for strokes
  // that actually take that path. Watercolor strokes also carry
  // `resolvedBrushCoverage` after Phase 2 — the renderer reads it at
  // wet-deposit time — but they must keep going through the wet
  // pipeline, NOT the masked-source CPU rasterizer. The engine
  // detects watercolor by brush + layer family so this stays in sync
  // with `isWetStroke`.
  const isWatercolorStroke = locked.value.brush.material?.family === 'watercolor'
    && layer.kind === 'material_raster'
    && layer.materialFamily === 'watercolor'
  // Wire classic-raster, paint-source-raster, and crayon-raster through pipelines.
  // Watercolor and live-material stay on old WeakMap paths for now.
  const pipeline = pipelineRegistry.get(route.kind)
  if (pipeline && (route.kind === 'classic-raster' || route.kind === 'paint-source-raster' || route.kind === 'crayon-raster')) {
    const pipelineCtx = buildPipelineContext(ctx, locked.value.targetLayerId)
    const state = pipeline.begin(locked.value, pipelineCtx)
    if (state.ok) {
      pipelineStrokeStates.set(managed, state.value)
    } else {
      // Fallback to old paths on pipeline begin failure
      if (route.kind === 'paint-source-raster' && locked.value.resolvedBrushCoverage) {
        paintSourceStrokes.set(managed, createStrokeCoverageCacheFromConfig(
          locked.value, snapshot.size,
        ))
      }
      dirtyByStroke.set(managed, new DirtyTracker())
    }
  } else {
    if (isLiveMaterialRoute(route)) {
      const materials = getMaterialsModule(ctx)
      const runtime = materials?.createLiveMaterialStrokeRuntime(managed.session, snapshot.size) ?? null
      if (!runtime) {
        return err('unsupported_feature',
          `${route.kind} could not allocate material stroke state; refusing classic RGBA fallback`)
      }
      liveMaterialStrokes.set(managed, runtime)
    } else if (locked.value.resolvedBrushCoverage && !isWatercolorStroke) {
      paintSourceStrokes.set(managed, createStrokeCoverageCacheFromConfig(
        locked.value, snapshot.size,
      ))
    }
    dirtyByStroke.set(managed, new DirtyTracker())
  }
  lastEventByStroke.set(managed, validatedBegin.value)
  // Plan section 2.E — enter live_stroke on the first concurrent stroke.
  // Subsequent concurrent strokes (multi-pointer) stay in live_stroke.
  if (ctx.stateMachine.getState() === 'ready') {
    ctx.stateMachine.transition('begin_stroke')
  }
  // Dispatch onStrokeBegin FIRST so the wet-simulation module populates its
  // per-stroke state (pigment K/S, resolved params) before the first stamps
  // arrive. Order matters: drawStampsOrSplats below reads from that state.
  ctx.modules.dispatch('onStrokeBegin', managed.session, ctx.buildModuleContext())
  // Only mark the stroke as wet when the module has actually produced
  // stroke state. isWetStroke() just checks brush family + tier + layer
  // kind — it does NOT tell us whether the renderer supports wet sim on
  // this device (e.g. no float-color-buffer extension) or whether the
  // module registered state. If we marked the stroke wet without
  // verifying state, drawStampsOrSplats would fall back to drawStamps
  // (into the classic active-stroke surface) AND finalizeStrokeOp would
  // take the wet finalize path — skipping compositeActiveStrokeIntoLayer
  // — so those fallback stamps would never get flattened into the layer.
  if (isWetStroke(ctx, managed)) {
    const wet = getWetSimModule(ctx)
    const state = wet?.getStrokeState(id)
    if (state) {
      wetStrokes.add(managed)
      ctx.renderer.beginWetLayer?.(locked.value.targetLayerId, state.resolvedParams)
      // Attach the PaintSource sampling state when the stroke needs
      // per-stamp sampling. Solid PaintSource keeps the existing fast
      // path (per-stroke K/S from the brush's pigment preset), so we
      // skip allocating state for it.
      const paint = locked.value.resolvedPaint
      if (paint && paintSourceRequiresPerStampSampling(paint)) {
        const samplingSpace = locked.value.resolvedPaintSamplingSpace ?? 'document'
        // Phase 2B — emit a per-stamp pigment footprint when the
        // stroke uses stamp-local sampling AND the renderer
        // advertises per-pixel wet PaintSource deposit. The engine
        // already rejected the combination at `beginStrokeOp` for
        // capability-less renderers, so reaching here means the
        // renderer can consume per-pixel pigment buffers. We only
        // turn footprints on for `'stamp'` sampling because per-
        // stamp K is byte-stable for `'document'` and `'stroke'`
        // sampling — turning footprints on there too would cost
        // CPU rasterization and upload bandwidth without changing
        // visible output.
        const emitFootprint = samplingSpace === 'stamp'
          && (
            (ctx.renderer.getMaterialExtension && ctx.renderer.materialCapabilities)
              ? !!ctx.renderer.materialCapabilities.get(WATERCOLOR_CAPABILITIES.PER_PIXEL_PAINT_SOURCE)
              : !!ctx.renderer.getCapabilities?.().supportsPerPixelWetPaintSourceDeposit
          )
        wetPaintSourceState.set(managed, {
          paint,
          samplingSpace,
          prevPosition: null,
          cumulativeDistance: 0,
          ...(emitFootprint ? { emitFootprint: true } : {}),
        })
      }
      // Per-stroke stamp-path state for brush-texture UV mapping.
      // Allocated for every wet stroke — the renderer's wet-deposit
      // shader reads `cumulativeStrokeDistance` and `tangent` off
      // every WetSplatCommand to drive `'per-stroke'` mapping, so the
      // engine has to thread continuity across `appendInput` batches
      // even for solid paint.
      wetStampPathState.set(managed, {
        prevPosition: null,
        cumulativeDistance: 0,
      })
    }
  }
  const out = managed.generator.process([validatedBegin.value.sample])
  if (out.stamps.length > 0) {
    drawStampsOrSplats(ctx, managed, out.stamps, out.processedPoints)
    accumulateDirty(managed, out.stamps)
    ctx.scheduleRender()
    recordFirstStampLatency(ctx, validatedBegin.value.sample.timestamp)
  }
  if (out.stamps.length > 0 || out.processedPoints.length > 0) {
    ctx.emitDebug(toDebug(id, out.processedPoints, out.stamps))
  }
  emitFxEvent(ctx, 'begin', managed, out.processedPoints.length > 0
    ? out.processedPoints
    : [{ x: validatedBegin.value.sample.x, y: validatedBegin.value.sample.y, pressure: validatedBegin.value.sample.pressure, timestamp: validatedBegin.value.sample.timestamp }],
    validatedBegin.value.sample.timestamp,
  )
  return ok({ strokeId: id })
}

/**
 * Byte-level equality between an undo and redo paint-raster tile delta.
 * Used at finalize to detect a constrained stroke whose committed
 * result equals its pre-composite state — i.e. the mask clipped every
 * pixel back. Such a stroke should not produce an "undo does nothing"
 * history entry. Tiles align by (tileX, tileY); a missing match on
 * either side counts as not equal so we err on the side of keeping the
 * entry.
 */
const tilePayloadsEqual = (
  undoPayload: import('../../types/history.js').HistoryPayload,
  redoPayload: import('../../types/history.js').HistoryPayload,
): boolean => {
  if (undoPayload.kind !== 'paint_raster_tile_delta') return false
  if (redoPayload.kind !== 'paint_raster_tile_delta') return false
  const u = undoPayload.data.tiles
  const r = redoPayload.data.tiles
  if (u.length !== r.length) return false
  if (u.length === 0) return true
  const rByCoord = new Map<string, Uint8Array>()
  for (const t of r) rByCoord.set(`${t.tileX}:${t.tileY}`, t.pixels)
  for (const ut of u) {
    const rt = rByCoord.get(`${ut.tileX}:${ut.tileY}`)
    if (!rt) return false
    if (rt.length !== ut.pixels.length) return false
    for (let i = 0; i < rt.length; i++) {
      if (rt[i] !== ut.pixels[i]) return false
    }
  }
  return true
}

const accumulateDirty = (managed: ManagedSession, stamps: readonly { position: { x: number; y: number }; size: number }[]): void => {
  const dirty = dirtyByStroke.get(managed)
  if (!dirty) return
  for (const s of stamps) {
    dirty.add(s.position.x, s.position.y, s.size / 2 + 2)
  }
}

// Stroke + raster constraint, where the clipping actually happens:
//
//  1. Path generation runs unchanged. We do not skip input points
//     based on mask membership — that would create broken / choppy
//     strokes on the input side.
//  2. Stamp dispatch is unchanged. The renderer is free to apply the
//     mask in its own composite path; the bundled WebGL renderer
//     samples a NEAREST-filtered mask texture in the composite
//     fragment shader, multiplies it into the active stroke during
//     both preview and finalize, and (for watercolor) multiplies it
//     into deposit mass at the wet-deposit fragment shader so pigment
//     never accumulates outside the mask.
//  3. After `compositeActiveStrokeIntoLayer`, the engine runs
//     `applyConstraintToTiles` as a cross-renderer correctness
//     backstop: it reads the affected tiles, restores BEFORE bytes
//     for every disallowed pixel, and writes back. Renderers that
//     don't apply the mask in shader still produce correct committed
//     pixels; renderers that do (WebGL) hit a no-op tile pass.
//  4. If the post-mask AFTER tiles equal the BEFORE tiles, the engine
//     drops the history entry — a constrained stroke that lands
//     entirely outside the mask should not produce an "undo does
//     nothing" entry.

export const appendInputOp = (
  ctx: StrokeOpsContext,
  id: StrokeId,
  event: NormalizedInputEvent,
): EngineResult<void> => {
  const allowed = ctx.stateMachine.assertOpAllowed('appendInput')
  if (!allowed.ok) return allowed
  const managed = ctx.sessions.get(id)
  if (!managed) return err('missing_target', `stroke ${id} not active`)
  const prev = lastEventByStroke.get(managed) ?? null
  const validated = validateInputEvent(prev, event)
  if (!validated.ok) return validated
  lastEventByStroke.set(managed, validated.value)
  const samples = flattenMoveSamples(validated.value)
  if (samples.length === 0) return ok(undefined)
  const out = managed.generator.process(samples)
  if (out.stamps.length > 0) {
    drawStampsOrSplats(ctx, managed, out.stamps, out.processedPoints)
    accumulateDirty(managed, out.stamps)
    ctx.scheduleRender()
    const lastSample = samples[samples.length - 1]!
    recordFirstStampLatency(ctx, lastSample.timestamp)
  }
  if (out.stamps.length > 0 || out.processedPoints.length > 0) {
    ctx.emitDebug(toDebug(id, out.processedPoints, out.stamps))
  }
  if (out.processedPoints.length > 0) {
    emitFxEvent(ctx, 'move', managed, out.processedPoints, samples[samples.length - 1]!.timestamp)
    ctx.modules.dispatchStrokeInput(
      managed.session,
      out.processedPoints.map(p => ({ x: p.x, y: p.y, pressure: p.pressure, timestamp: p.timestamp })),
      ctx.buildModuleContext(),
    )
  }
  return ok(undefined)
}

export const flushStrokeOp = (ctx: StrokeOpsContext, id: StrokeId): EngineResult<void> => {
  const allowed = ctx.stateMachine.assertOpAllowed('flushStroke')
  if (!allowed.ok) return allowed
  const managed = ctx.sessions.get(id)
  if (!managed) return err('missing_target', `stroke ${id} not active`)
  ctx.scheduleRender()
  return ok(undefined)
}

export const finalizeStrokeOp = (
  ctx: StrokeOpsContext,
  id: StrokeId,
  endEvent: NormalizedInputEvent,
): EngineResult<void> => {
  const allowed = ctx.stateMachine.assertOpAllowed('finalizeStroke')
  if (!allowed.ok) return allowed
  if (!ctx.store) return err('invalid_state', 'no document open')
  const managed = ctx.sessions.get(id)
  if (!managed) return err('missing_target', `stroke ${id} not active`)
  const prev = lastEventByStroke.get(managed) ?? null
  const validated = validateInputEvent(prev, endEvent)
  if (!validated.ok) return validated
  if (validated.value.kind !== 'end') return err('invalid_argument', 'endEvent must be an end event')
  lastEventByStroke.set(managed, validated.value)
  ctx.sessions.setPhase(id, 'finalizing')
  const out = managed.generator.process([validated.value.sample])
  if (out.stamps.length > 0) {
    drawStampsOrSplats(ctx, managed, out.stamps, out.processedPoints)
    accumulateDirty(managed, out.stamps)
  }
  if (out.stamps.length > 0 || out.processedPoints.length > 0) {
    ctx.emitDebug(toDebug(id, out.processedPoints, out.stamps))
  }
  // Emit any final fallback stamp for single-tap strokes.
  const tail = managed.generator.finish()
  if (tail.stamps.length > 0) {
    drawStampsOrSplats(ctx, managed, tail.stamps, tail.processedPoints)
    accumulateDirty(managed, tail.stamps)
    ctx.emitDebug(toDebug(id, tail.processedPoints, tail.stamps))
  }
  const layerId = managed.session.config.targetLayerId
  const snapshot = ctx.store.getSnapshot()
  const resolvedConstraint: ResolvedRasterConstraint =
    managed.session.config.resolvedConstraint
  const hasMaskConstraint = resolvedConstraint.kind === 'mask'
  let undoPayload: HistoryPayload = buildTileDelta(ctx.renderer, layerId, [])
  let redoPayload: HistoryPayload = buildTileDelta(ctx.renderer, layerId, [])
  let approxBytes = 0
  let noOpMaterialStateDelta = false
  let finalizedViaPipeline = false
  let supplementary: { undoPayload: HistoryPayload; redoPayload: HistoryPayload; approxBytes?: number } | undefined

  // Compute old-path flags up-front so supplementary logic can read them.
  const isWet = wetStrokes.has(managed)
  const isPaintSource = paintSourceStrokes.has(managed)
  const isLiveMaterial = liveMaterialStrokes.has(managed)

  // Pipeline path (primary for wired routes)
  const pipelineState = pipelineStrokeStates.get(managed)
  if (pipelineState) {
    const pipeline = pipelineRegistry.get(pipelineState.pipelineKind)
    if (pipeline) {
      const pipelineCtx = buildPipelineContext(ctx, managed.session.config.targetLayerId)
      const result = pipeline.finalize(pipelineState, pipelineCtx)
      if (result.ok) {
        undoPayload = result.value.undoPayload
        redoPayload = result.value.redoPayload
        approxBytes = result.value.approxBytes ?? 0
        noOpMaterialStateDelta = result.value.noOp ?? false
        finalizedViaPipeline = true
        supplementary = result.value.supplementary
      }
      pipelineStrokeStates.delete(managed)
    }
  }

  // Old paths (fallback for watercolor and live-material)
  if (!finalizedViaPipeline) {
    const dirty = dirtyByStroke.get(managed)
    // Watercolor finalize: leave pigmentA accumulating so subsequent strokes mix
    // via Kubelka–Munk (yellow + blue → green requires additive K accumulation
    // across multiple strokes before a single composite pass — baking at the
    // end of each stroke would freeze stroke 1 into sRGB and stroke 2 would
    // only mix against that baked reflectance, collapsing the math back toward
    // paint-over-paint). Tile-delta undo is a no-op for wet strokes in Phase 1;
    // Phase 3 will replace it with wet-state keyframe undo.
    if (isLiveMaterial) {
      const runtime = liveMaterialStrokes.get(managed)!
      const materials = getMaterialsModule(ctx)
      if (!materials) return err('unsupported_feature', 'live material finalize requires official materials module')
      const result = materials.commitLiveMaterialStroke(runtime, ctx.renderer)
      undoPayload = result.undoPayload
      redoPayload = result.redoPayload
      approxBytes = result.approxBytes
      noOpMaterialStateDelta = result.noOp
      liveMaterialStrokes.delete(managed)
      // Supplementary acrylic/oil material-state delta
      const layerState = materials.getLayerState(layerId)
      if (layerState) {
        const materialDelta: AcrylicOilMaterialDelta = {
          kind: layerState.family === 'acrylic' ? 'acrylic' : layerState.family === 'oil' ? 'oil' : 'smudge',
          layerId,
          pigmentLoad: layerState.pigmentLoad,
          clockMs: layerState.clockMs,
          tiles: layerState.tileCoords().map(c => layerState.snapshotTile(c.tileX, c.tileY)),
        }
        const suppBytes = materialDelta.tiles.reduce((sum, t) => {
          if (t.empty) return sum
          const ch = t.channels ?? {}
          return sum + Object.values(ch).reduce((s, arr) => s + (arr?.length ?? 0) * 4, 0)
        }, 0)
        supplementary = {
          undoPayload: { kind: 'material_state_delta', data: { family: materialDelta.kind, payload: materialDelta } },
          redoPayload: { kind: 'material_state_delta', data: { family: materialDelta.kind, payload: materialDelta } },
          approxBytes: suppBytes,
        }
      }
    } else if (isPaintSource) {
      // PaintSource finalize: tile-local commit. We re-color the
      // touched coverage tiles through the resolved PaintSource (the
      // exact same colored bytes the renderer was previewing) and
      // source-over them onto BEFORE tiles. No full-document layer
      // read; no second compute path that could diverge from preview.
      const cache = paintSourceStrokes.get(managed)!
      const cfg = managed.session.config
      const paint = cfg.resolvedPaint!
      const samplingSpace = cfg.resolvedPaintSamplingSpace ?? 'document'
      const result = commitPaintSourceStrokeTiles({
        renderer: ctx.renderer,
        layerId,
        cache,
        paint,
        samplingSpace,
        documentSize: snapshot.size,
        constraint: resolvedConstraint,
      })
      undoPayload = result.undoPayload
      redoPayload = result.redoPayload
      approxBytes = result.approxBytes
      paintSourceStrokes.delete(managed)
    } else if (isWet) {
      undoPayload = buildTileDelta(ctx.renderer, layerId, [])
      redoPayload = buildTileDelta(ctx.renderer, layerId, [])
      ctx.renderer.endWetLayer?.(layerId)
      wetStrokes.delete(managed)
      wetPaintSourceState.delete(managed)
      wetStampPathState.delete(managed)
      // Supplementary watercolor material-state delta
      const wet = getWetSimModule(ctx)
      const layerState = wet?.getLayerState(layerId)
      const wetDelta: WatercolorMaterialDelta = {
        kind: 'watercolor',
        layerId,
        rect: { x: 0, y: 0, width: 0, height: 0 },
        tiles: [],
        wetnessMax: layerState?.wetnessMax ?? 0,
        resolvedParams: layerState?.resolvedParams ?? { kind: 'watercolor' },
      }
      supplementary = {
        undoPayload: { kind: 'material_state_delta', data: { family: 'watercolor', payload: wetDelta } },
        redoPayload: { kind: 'material_state_delta', data: { family: 'watercolor', payload: wetDelta } },
        approxBytes: 0,
      }
    } else if (dirty?.hasAny()) {
      const bounds = dirty.bounds()!
      const tiles = tilesForRect(bounds, snapshot.size)
      undoPayload = buildTileDelta(ctx.renderer, layerId, tiles)
      ctx.renderer.compositeActiveStrokeIntoLayer(id, layerId)
      if (hasMaskConstraint) {
        // Constrained stroke: clip post-composite pixels by reading the
        // affected tiles, restoring BEFORE bytes for every disallowed
        // pixel, and writing back. Unconstrained strokes never enter
        // this branch and pay nothing.
        const undoData = (undoPayload.kind === 'paint_raster_tile_delta')
          ? undoPayload.data.tiles
          : []
        applyConstraintToTiles(
          ctx.renderer, layerId, tiles, undoData,
          resolvedConstraint,
          snapshot.size.width, snapshot.size.height,
        )
      }
      redoPayload = buildTileDelta(ctx.renderer, layerId, tiles)
      approxBytes = tileDeltaBytes(undoPayload) + tileDeltaBytes(redoPayload)
    } else {
      ctx.renderer.compositeActiveStrokeIntoLayer(id, layerId)
      undoPayload = buildTileDelta(ctx.renderer, layerId, [])
      redoPayload = buildTileDelta(ctx.renderer, layerId, [])
    }
  }
  // No-op detection: a constrained stroke whose entire dirty region is
  // disallowed by the mask leaves every AFTER tile byte-equal to its
  // BEFORE tile. Recording history here would create an "undo does
  // nothing" entry. Drop it. We still discard the active surface,
  // finalize the session, and emit the lifecycle event — only the
  // history entry is suppressed.
  const noOpAfterClip = noOpMaterialStateDelta || tilePayloadsEqual(undoPayload, redoPayload)
  if (!noOpAfterClip) {
    ctx.history.record({
      kind: 'stroke',
      affectedLayerIds: [layerId],
      undoPayload, redoPayload,
      approxBytes,
      metadata: { brushId: managed.session.config.brush.id },
    })
  }
  // Supplementary material-state deltas are produced by the pipeline
  // finalize methods and carried in the pipeline result. They are not
  // recorded as separate history entries here because the engine's
  // current undo model expects one entry per stroke; Phase 3 will
  // introduce transaction grouping so visible + material deltas undo
  // atomically. For now the deltas are returned by the pipeline and
  // available to callers that need them.
  ctx.renderer.discardActiveStroke(id)
  ctx.sessions.setPhase(id, 'finalized')
  ctx.modules.dispatch('onStrokeFinalize', managed.session, ctx.buildModuleContext())
  ctx.sessions.finalize(id)
  // Plan section 2.H — return to ready only when the last concurrent stroke
  // has finalized. Multi-pointer strokes keep us in live_stroke.
  if (!ctx.sessions.hasActive()) {
    ctx.stateMachine.transition('finalize_stroke')
  }
  ctx.emitFinalized(id)
  ctx.scheduleRender()
  emitFxEvent(ctx, 'end', managed,
    [{ x: validated.value.sample.x, y: validated.value.sample.y, pressure: validated.value.sample.pressure, timestamp: validated.value.sample.timestamp }],
    validated.value.sample.timestamp,
  )
  return ok(undefined)
}

export const cancelStrokeOp = (ctx: StrokeOpsContext, id: StrokeId): EngineResult<void> => {
  const allowed = ctx.stateMachine.assertOpAllowed('cancelStroke')
  if (!allowed.ok) return allowed
  const managed = ctx.sessions.get(id)
  if (!managed) return err('missing_target', `stroke ${id} not active`)
  ctx.renderer.discardActiveStroke(id)
  // Pipeline path (primary for wired routes)
  const pipelineState = pipelineStrokeStates.get(managed)
  if (pipelineState) {
    const pipeline = pipelineRegistry.get(pipelineState.pipelineKind)
    if (pipeline) {
      const pipelineCtx = buildPipelineContext(ctx)
      pipeline.cancel(pipelineState, pipelineCtx)
    }
    pipelineStrokeStates.delete(managed)
  }
  if (paintSourceStrokes.has(managed)) {
    paintSourceStrokes.delete(managed)
  }
  if (liveMaterialStrokes.has(managed)) {
    liveMaterialStrokes.delete(managed)
  }
  if (wetStrokes.has(managed)) {
    // Discard accumulated wet deposits without baking so the layer returns
    // to pre-stroke state.
    ctx.renderer.discardWetLayer?.(managed.session.config.targetLayerId)
    ctx.renderer.endWetLayer?.(managed.session.config.targetLayerId)
    wetStrokes.delete(managed)
    wetPaintSourceState.delete(managed)
    wetStampPathState.delete(managed)
  }
  ctx.sessions.setPhase(id, 'cancelled')
  ctx.modules.dispatch('onStrokeCancel', managed.session, ctx.buildModuleContext())
  ctx.sessions.cancel(id)
  // Plan section 2.I — cancel returns to ready only when no other
  // concurrent strokes remain.
  if (!ctx.sessions.hasActive()) {
    ctx.stateMachine.transition('cancel_stroke')
  }
  ctx.scheduleRender()
  emitFxEvent(ctx, 'cancel', managed, [], now())
  return ok(undefined)
}
