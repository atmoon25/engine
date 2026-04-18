import type { DocumentSnapshot } from '../types/document.js'
import type { LayerId } from '../types/ids.js'
import type { EngineResult } from '../types/result.js'
import type { StrokeSessionManager } from '../stroke/session.js'
import type { HistoryStore } from '../history/store.js'
import { err, ok } from '../util/result.js'
import { findLayer } from '../document/layer-lookup.js'
import type { EngineStateMachine } from './state-machine.js'

export const assertDocumentOpen = (snapshot: DocumentSnapshot | null): EngineResult<DocumentSnapshot> =>
  snapshot
    ? ok(snapshot)
    : err('invalid_state', 'no document open')

export const assertCanMutateDocument = (
  snapshot: DocumentSnapshot,
  sessions: StrokeSessionManager,
): EngineResult<void> => {
  if (sessions.hasActive()) {
    return err('blocked', 'cannot mutate document while a stroke is active')
  }
  if (!snapshot) return err('invalid_state', 'no document open')
  return ok(undefined)
}

export const assertCanUndo = (sessions: StrokeSessionManager, history: HistoryStore): EngineResult<void> => {
  if (sessions.hasActive()) return err('blocked', 'cannot undo during an active stroke')
  if (history.inTransaction()) return err('blocked', 'cannot undo while transaction is open')
  if (!history.hasUndo()) return err('invalid_state', 'no undo available')
  return ok(undefined)
}

export const assertCanRedo = (sessions: StrokeSessionManager, history: HistoryStore): EngineResult<void> => {
  if (sessions.hasActive()) return err('blocked', 'cannot redo during an active stroke')
  if (history.inTransaction()) return err('blocked', 'cannot redo while transaction is open')
  if (!history.hasRedo()) return err('invalid_state', 'no redo available')
  return ok(undefined)
}

export const assertLayerWritable = (snapshot: DocumentSnapshot, id: LayerId): EngineResult<void> => {
  const layer = findLayer(snapshot, id)
  if (!layer) return err('missing_target', `layer ${id} not found`)
  if (layer.locked) return err('blocked', `layer ${id} is locked`)
  return ok(undefined)
}

/**
 * Plan section 2.L + 12 — block any work after the engine has been disposed.
 * Returns a `failed` result with a structured reason so hosts can detect
 * accidental post-teardown calls without throwing.
 */
export const assertNotDisposed = (sm: EngineStateMachine): EngineResult<void> => {
  if (sm.getState() === 'closed') {
    return err('invalid_state', 'engine has been disposed')
  }
  return ok(undefined)
}
