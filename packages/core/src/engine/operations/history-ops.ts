import type { TransactionId } from '../../types/ids.js'
import type { EngineResult } from '../../types/result.js'
import { ok, err } from '../../util/result.js'
import type { HistoryStore } from '../../history/store.js'
import type { StrokeSessionManager } from '../../stroke/session.js'
import type { DrawingRenderer } from '../../types/renderer.js'
import type { SnapshotStore } from '../../document/snapshot-store.js'
import { applyTileDelta } from '../../history/payloads/paint-raster-tile-delta.js'
import { applyMaterialRasterStateDelta } from '../../history/payloads/material-raster-state-delta.js'
import { applyStructuralDelta } from '../../history/payloads/structural-delta.js'
import { applyMaterialStateDelta } from '../../modules/material-state-dispatch.js'
import { assertCanRedo, assertCanUndo } from '../safety.js'
import type { ModuleRegistry } from '../../registry/module-registry.js'

export type HistoryOpsContext = {
  store: SnapshotStore | null
  history: HistoryStore
  sessions: StrokeSessionManager
  renderer: DrawingRenderer
  modules: ModuleRegistry
  emitChanged: () => void
  emitHistoryChanged: () => void
  scheduleRender: () => void
}

const applyPayload = (ctx: HistoryOpsContext, payload: import('../../types/history.js').HistoryPayload): EngineResult<void> => {
  switch (payload.kind) {
    case 'paint_raster_tile_delta':
      return applyTileDelta(ctx.renderer, payload)
    case 'structural_delta':
      if (!ctx.store) return err('invalid_state', 'no document open')
      return applyStructuralDelta(ctx.store, payload)
    case 'material_raster_state_delta':
      return applyMaterialRasterStateDelta(ctx.renderer, ctx.modules, payload)
    case 'material_state_delta':
      if (!ctx.modules) return err('invalid_state', 'no module registry')
      return applyMaterialStateDelta(payload.data, ctx.modules)
    case 'live_fx_state_delta':
      return ok(undefined)
  }
}

export const undoOp = (ctx: HistoryOpsContext): EngineResult<void> => {
  const guard = assertCanUndo(ctx.sessions, ctx.history)
  if (!guard.ok) return guard
  const entry = ctx.history.undo()
  if (!entry) return err('invalid_state', 'nothing to undo')
  const result = applyPayload(ctx, entry.undoPayload)
  if (!result.ok) return result
  ctx.emitChanged()
  ctx.emitHistoryChanged()
  ctx.scheduleRender()
  return ok(undefined)
}

export const redoOp = (ctx: HistoryOpsContext): EngineResult<void> => {
  const guard = assertCanRedo(ctx.sessions, ctx.history)
  if (!guard.ok) return guard
  const entry = ctx.history.redo()
  if (!entry) return err('invalid_state', 'nothing to redo')
  const result = applyPayload(ctx, entry.redoPayload)
  if (!result.ok) return result
  ctx.emitChanged()
  ctx.emitHistoryChanged()
  ctx.scheduleRender()
  return ok(undefined)
}

export const beginTransactionOp = (ctx: HistoryOpsContext, label: string): EngineResult<{ transactionId: TransactionId }> => {
  if (ctx.sessions.hasActive()) return err('blocked', 'cannot begin transaction during active stroke')
  return ok({ transactionId: ctx.history.beginTransaction(label) })
}

export const commitTransactionOp = (ctx: HistoryOpsContext, id: TransactionId): EngineResult<void> => {
  const ok2 = ctx.history.commitTransaction(id)
  if (!ok2) return err('invalid_state', 'no matching active transaction')
  ctx.emitHistoryChanged()
  return ok(undefined)
}

export const rollbackTransactionOp = (ctx: HistoryOpsContext, id: TransactionId): EngineResult<void> => {
  const reversed = ctx.history.rollbackTransaction(id)
  if (reversed.length === 0 && ctx.history.inTransaction()) {
    return err('invalid_state', 'no matching active transaction')
  }
  for (const entry of reversed) {
    const r = applyPayload(ctx, entry.undoPayload)
    if (!r.ok) return r
  }
  ctx.emitChanged()
  ctx.emitHistoryChanged()
  ctx.scheduleRender()
  return ok(undefined)
}
