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
import type { FxManager, FxStrokeEvent, FxStrokeEventKind, FxStrokePoint } from '../../fx/index.js'
import type { EngineStateMachine } from '../state-machine.js'
import type { ModuleRegistry } from '../../registry/module-registry.js'
import type { ModuleContext } from '../../types/module.js'

export type StrokeOpsContext = {
  store: SnapshotStore | null
  brushes: BrushRegistry
  sessions: StrokeSessionManager
  history: HistoryStore
  renderer: DrawingRenderer
  performance: PerformanceManager
  fx: FxManager
  diagnostics: DiagnosticsManager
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
  const id = strokeId(nextId('stroke'))
  const startedAt = now()
  const locked = lockStrokeConfig({
    brush, invocation, strokeId: id, startedAt,
    performanceTier: ctx.performance.getTier(),
    features: ctx.performance.getFeatures(),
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
  ctx.modules.dispatch('onStrokeBegin', managed.session, ctx.buildModuleContext())
  const out = managed.generator.process([validatedBegin.value.sample])
  if (out.stamps.length > 0) {
    ctx.renderer.drawStamps(id, out.stamps)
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

const accumulateDirty = (managed: ManagedSession, stamps: readonly { position: { x: number; y: number }; size: number }[]): void => {
  const dirty = dirtyByStroke.get(managed)
  if (!dirty) return
  for (const s of stamps) {
    dirty.add(s.position.x, s.position.y, s.size / 2 + 2)
  }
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
  if (out.stamps.length > 0) {
    ctx.renderer.drawStamps(id, out.stamps)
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
    ctx.renderer.drawStamps(id, out.stamps)
    accumulateDirty(managed, out.stamps)
  }
  if (out.stamps.length > 0 || out.processedPoints.length > 0) {
    ctx.emitDebug(toDebug(id, out.processedPoints, out.stamps))
  }
  // Emit any final fallback stamp for single-tap strokes.
  const tail = managed.generator.finish()
  if (tail.stamps.length > 0) {
    ctx.renderer.drawStamps(id, tail.stamps)
    accumulateDirty(managed, tail.stamps)
    ctx.emitDebug(toDebug(id, tail.processedPoints, tail.stamps))
  }
  const layerId = managed.session.config.targetLayerId
  const dirty = dirtyByStroke.get(managed)
  const snapshot = ctx.store.getSnapshot()
  let undoPayload, redoPayload, approxBytes = 0
  if (dirty?.hasAny()) {
    const bounds = dirty.bounds()!
    const tiles = tilesForRect(bounds, snapshot.size)
    undoPayload = buildTileDelta(ctx.renderer, layerId, tiles)
    ctx.renderer.compositeActiveStrokeIntoLayer(id, layerId)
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
