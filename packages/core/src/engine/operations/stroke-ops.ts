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
import type { DrawingRenderer } from '../../types/renderer.js'
import { findLayer } from '../../document/layer-lookup.js'
import { validateInputEvent } from '../../input/validate.js'
import { flattenMoveSamples } from '../../input/normalize-samples.js'
import { DirtyTracker } from '../../history/dirty-tracker.js'
import { buildTileDelta, tileDeltaBytes, tilesForRect } from '../../history/payloads/paint-raster-tile-delta.js'
import type { PerformanceManager } from '../../performance/index.js'
import type { DiagnosticsManager } from '../../diagnostics/index.js'
import type { StrokeDebugEvent } from '../../types/engine.js'
import type { ProcessedPoint } from '../../stroke/point-history.js'
import type { StampCommand } from '../../types/renderer.js'
import type { WetSplatCommand } from '../../types/wet-sim.js'
import type { FxManager, FxStrokeEvent, FxStrokeEventKind, FxStrokePoint } from '../../fx/index.js'
import type { EngineStateMachine } from '../state-machine.js'
import type { ModuleRegistry } from '../../registry/module-registry.js'
import type { ModuleContext } from '../../types/module.js'
import type { WetSimulationModule } from '../../modules/wet-simulation-module.js'
import type { MaskAssetRegistry } from '../../constraints/mask-asset-registry.js'
import { resolveRasterConstraint } from '../../constraints/constraint-resolver.js'
import { isPointAllowedByConstraint } from '../../constraints/constraint-evaluator.js'
import { applyConstraintToTiles } from './constraint-composite.js'
import type { ResolvedRasterConstraint } from '../../types/constraint.js'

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
    color: cfg.resolvedColor,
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

const getWetSimModule = (ctx: StrokeOpsContext): WetSimulationModule | null => {
  const m = ctx.modules.get('official.wet-simulation') as WetSimulationModule | null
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

const stampsToWetSplats = (
  stamps: readonly StampCommand[],
  strokeState: NonNullable<ReturnType<WetSimulationModule['getStrokeState']>>,
): readonly WetSplatCommand[] => {
  // K-M reflectance depends on the ratio K/S, not on K and S separately.
  // The deposit shader stores only one value per channel and assumes S=1
  // (single-constant K-M); to honour calibrated pigment presets that
  // declare distinct S triplets, we pre-divide K by S here so the
  // shader's S=1 math reproduces the same R_inf the preset's K,S would
  // give. Without this scaling, low-S presets (ultramarine, phthalo)
  // came out muted because their effective K was much smaller than the
  // preset intended.
  const K = strokeState.ks.K
  const S = strokeState.ks.S
  const rp = strokeState.resolvedParams
  // Dilution models water-to-pigment ratio on the brush. At 0 the pigment
  // is at full strength; at 1 it's effectively clear water — K → 0 so
  // the deposit has no absorption and the substrate shows through.
  // Linear scale on K; the shader already assumes S=1 (see ratio-
  // scaling below) so modifying K alone captures the visible effect.
  const dilutionScale = 1 - Math.max(0, Math.min(1, rp.dilution ?? 0))
  // K/S ratio — see the preset-K/S comment elsewhere. Multiply by
  // dilutionScale here so every downstream path (deposit, K-M) sees
  // the same thinned K.
  const Keff = {
    r: (K.r / Math.max(S.r, 1e-3)) * dilutionScale,
    g: (K.g / Math.max(S.g, 1e-3)) * dilutionScale,
    b: (K.b / Math.max(S.b, 1e-3)) * dilutionScale,
  }
  // Deposit rate = fraction of brush mass transferred per stamp. Scales
  // pigmentLoad downstream (shader multiplies mass = opacity·flow·load)
  // so high depositRate = more pigment per stamp; low = "dry brush".
  const depositScale = Math.max(0, Math.min(1, rp.depositRate ?? 1))
  return stamps.map(s => ({
    position: s.position,
    size: s.size,
    opacity: s.opacity,
    rotation: s.rotation,
    aspect: s.aspect,
    flow: rp.flow,
    pigmentLoad: rp.pigmentLoad * depositScale,
    // kmColor carries per-stamp K triplet and coverage weight (alpha). The
    // deposit shader multiplies by shape falloff and opacity/flow/pigmentLoad
    // for the final additive mass. Color alpha from the stamp is folded into
    // the mass so erasing stamps or low-opacity brushes deposit less.
    kmColor: { r: Keff.r, g: Keff.g, b: Keff.b, a: s.color.a },
    texStrokeSeed: s.texStrokeSeed,
  }))
}

const drawStampsOrSplats = (
  ctx: StrokeOpsContext,
  managed: ManagedSession,
  stamps: readonly StampCommand[],
): void => {
  if (stamps.length === 0) return
  const id = managed.session.id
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
  const splats = stampsToWetSplats(stamps, state)
  ctx.renderer.depositWetSplat?.(layerId, splats, state.resolvedParams)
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
  }
  const id = strokeId(nextId('stroke'))
  const startedAt = now()
  const locked = lockStrokeConfig({
    brush, invocation, strokeId: id, startedAt,
    performanceTier: ctx.performance.getTier(),
    features: ctx.performance.getFeatures(),
    resolvedConstraint: resolvedConstraint.value,
  })
  if (!locked.ok) return locked
  const managed = ctx.sessions.begin({
    strokeId: id,
    pointerId: validatedBegin.value.sample.pointerId,
    config: locked.value,
    startedAt,
  })
  ctx.renderer.beginActiveStroke(id, locked.value)
  dirtyByStroke.set(managed, new DirtyTracker())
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
    }
  }
  const out = managed.generator.process([validatedBegin.value.sample])
  const beginClipped = clipStampsByConstraint(
    out.stamps, locked.value, snapshot.size.width, snapshot.size.height,
  )
  if (beginClipped.length > 0) {
    drawStampsOrSplats(ctx, managed, beginClipped)
    accumulateDirty(managed, beginClipped)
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

const accumulateDirty = (managed: ManagedSession, stamps: readonly { position: { x: number; y: number }; size: number }[]): void => {
  const dirty = dirtyByStroke.get(managed)
  if (!dirty) return
  for (const s of stamps) {
    dirty.add(s.position.x, s.position.y, s.size / 2 + 2)
  }
}

/**
 * Engine-side stamp clip. When the stroke carries a binary-mask
 * constraint, drop every stamp whose center pixel is disallowed before
 * the renderer ever sees it. This is the "preview clip" layer:
 *
 *   - keeps the active stroke surface free of preview marks outside the
 *     mask, so the user does not see a stroke that will be erased on
 *     pen-up
 *   - leaves path generation untouched — the input points and processed
 *     points are still emitted normally for FX hooks, modules, debug
 *     overlays. Only the rendered stamps are clipped.
 *   - is intentionally a center-of-stamp test, not a full coverage
 *     test. Stamps that straddle the mask boundary still draw a thin
 *     band of pixels outside; the post-finalize tile mask catches
 *     that band when the stroke commits. The optical effect is the
 *     mask's outline acting as a visible cut-off.
 *
 * Unconstrained strokes ('none') and wet strokes (handled through the
 * separate splat path) never enter this filter and pay nothing.
 */
const clipStampsByConstraint = (
  stamps: readonly StampCommand[],
  config: { resolvedConstraint: ResolvedRasterConstraint },
  docWidth: number, docHeight: number,
): readonly StampCommand[] => {
  const c = config.resolvedConstraint
  if (c.kind !== 'mask') return stamps
  const out: StampCommand[] = []
  for (const s of stamps) {
    if (isPointAllowedByConstraint(c, s.position.x, s.position.y, docWidth, docHeight)) {
      out.push(s)
    }
  }
  return out
}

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
  const docSize = ctx.store?.getSnapshot().size ?? { width: 0, height: 0 }
  const clipped = clipStampsByConstraint(
    out.stamps, managed.session.config, docSize.width, docSize.height,
  )
  if (clipped.length > 0) {
    drawStampsOrSplats(ctx, managed, clipped)
    accumulateDirty(managed, clipped)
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
  const finalDocSize = ctx.store.getSnapshot().size
  const finalClipped = clipStampsByConstraint(
    out.stamps, managed.session.config, finalDocSize.width, finalDocSize.height,
  )
  if (finalClipped.length > 0) {
    drawStampsOrSplats(ctx, managed, finalClipped)
    accumulateDirty(managed, finalClipped)
  }
  if (out.stamps.length > 0 || out.processedPoints.length > 0) {
    ctx.emitDebug(toDebug(id, out.processedPoints, out.stamps))
  }
  // Emit any final fallback stamp for single-tap strokes.
  const tail = managed.generator.finish()
  const tailClipped = clipStampsByConstraint(
    tail.stamps, managed.session.config, finalDocSize.width, finalDocSize.height,
  )
  if (tailClipped.length > 0) {
    drawStampsOrSplats(ctx, managed, tailClipped)
    accumulateDirty(managed, tailClipped)
    ctx.emitDebug(toDebug(id, tail.processedPoints, tail.stamps))
  }
  const layerId = managed.session.config.targetLayerId
  const dirty = dirtyByStroke.get(managed)
  const snapshot = ctx.store.getSnapshot()
  const isWet = wetStrokes.has(managed)
  const resolvedConstraint: ResolvedRasterConstraint =
    managed.session.config.resolvedConstraint
  const hasMaskConstraint = resolvedConstraint.kind === 'mask'
  let undoPayload, redoPayload, approxBytes = 0
  // Watercolor finalize: leave pigmentA accumulating so subsequent strokes mix
  // via Kubelka–Munk (yellow + blue → green requires additive K accumulation
  // across multiple strokes before a single composite pass — baking at the
  // end of each stroke would freeze stroke 1 into sRGB and stroke 2 would
  // only mix against that baked reflectance, collapsing the math back toward
  // paint-over-paint). Tile-delta undo is a no-op for wet strokes in Phase 1;
  // Phase 3 will replace it with wet-state keyframe undo.
  if (isWet) {
    undoPayload = buildTileDelta(ctx.renderer, layerId, [])
    redoPayload = buildTileDelta(ctx.renderer, layerId, [])
    ctx.renderer.endWetLayer?.(layerId)
    wetStrokes.delete(managed)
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
  ctx.history.record({
    kind: 'stroke',
    affectedLayerIds: [layerId],
    undoPayload, redoPayload,
    approxBytes,
    metadata: { brushId: managed.session.config.brush.id },
  })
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
  if (wetStrokes.has(managed)) {
    // Discard accumulated wet deposits without baking so the layer returns
    // to pre-stroke state.
    ctx.renderer.discardWetLayer?.(managed.session.config.targetLayerId)
    ctx.renderer.endWetLayer?.(managed.session.config.targetLayerId)
    wetStrokes.delete(managed)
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
