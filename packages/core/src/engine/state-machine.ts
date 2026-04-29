import type { EngineResult } from '../types/result.js'
import { err, ok } from '../util/result.js'

/**
 * Plan section 2 (A→L) — canonical engine lifecycle states.
 *
 *   uninitialized  → before any setup has run (transient; construction only)
 *   booted         → engine assembled, renderer attached, registries wired;
 *                    no document open
 *   document_open  → document created/opened, persistent layer resources
 *                    allocated; awaiting `ready` tick
 *   ready          → fully composited and idle; accepts mutations/strokes
 *   live_stroke    → stroke session currently active (begin → finalize/cancel)
 *   closed         → engine disposed; terminal
 */
export type EngineState =
  | 'uninitialized'
  | 'booted'
  | 'document_open'
  | 'ready'
  | 'live_stroke'
  | 'closed'

export type EngineTransition =
  | 'boot'
  | 'open_document'
  | 'document_ready'
  | 'close_document'
  | 'begin_stroke'
  | 'finalize_stroke'
  | 'cancel_stroke'
  | 'dispose'

/**
 * Allowed (from → to) transitions, keyed by transition name. The state
 * machine rejects any (state, transition) pair not appearing here.
 */
export const ALLOWED_TRANSITIONS: Readonly<Record<EngineTransition, ReadonlyArray<[EngineState, EngineState]>>> = Object.freeze({
  boot: [['uninitialized', 'booted']],
  open_document: [['booted', 'document_open']],
  document_ready: [['document_open', 'ready']],
  close_document: [
    ['ready', 'booted'],
    ['document_open', 'booted'],
  ],
  begin_stroke: [['ready', 'live_stroke']],
  finalize_stroke: [['live_stroke', 'ready']],
  cancel_stroke: [['live_stroke', 'ready']],
  dispose: [
    ['uninitialized', 'closed'],
    ['booted', 'closed'],
    ['document_open', 'closed'],
    ['ready', 'closed'],
    ['live_stroke', 'closed'],
  ],
})

/**
 * Operations (by catalog name) legal from each state. Used by
 * `assertOpAllowed` so guards live in one table instead of scattered
 * `if (hasActive) { block }` calls.
 *
 * Ops not listed for a state are rejected. Ops listed for every state are
 * catalog-wide "always-legal" (e.g., `getSnapshot`, `requestRender`).
 */
export const OPS_LEGAL_FROM_STATE: Readonly<Record<EngineState, ReadonlySet<string>>> = Object.freeze({
  uninitialized: new Set<string>(),
  booted: new Set<string>([
    'createDocument', 'registerBrush', 'registerBrushTexture', 'releaseBrushTexture',
    'registerPaperTexture', 'releasePaperTexture',
    'registerModule',
    'configureViewport', 'setViewportSize',
  ]),
  document_open: new Set<string>([
    'closeDocument', 'registerBrush', 'registerBrushTexture', 'releaseBrushTexture',
    'registerPaperTexture', 'releasePaperTexture',
    'addLayer', 'removeLayer', 'reorderLayer', 'moveLayer',
    'setLayerVisible', 'setLayerLocked', 'setLayerOpacity',
    'setLayerBlendMode', 'setLayerName', 'setActiveLayer',
    'undo', 'redo', 'beginTransaction', 'commitTransaction', 'rollbackTransaction',
    'configureViewport', 'applyCameraIntent', 'setViewportSize',
    'exportFlat', 'beginStroke',
    'fillAtPoint', 'fillRegion', 'fillRegionAtPoint',
    'registerRegionMap', 'releaseRegionMap', 'getRegionIdAtPoint',
    'registerModule',
  ]),
  ready: new Set<string>([
    'closeDocument', 'registerBrush', 'registerBrushTexture', 'releaseBrushTexture',
    'registerPaperTexture', 'releasePaperTexture',
    'addLayer', 'removeLayer', 'reorderLayer', 'moveLayer',
    'setLayerVisible', 'setLayerLocked', 'setLayerOpacity',
    'setLayerBlendMode', 'setLayerName', 'setActiveLayer',
    'undo', 'redo', 'beginTransaction', 'commitTransaction', 'rollbackTransaction',
    'configureViewport', 'applyCameraIntent', 'setViewportSize',
    'exportFlat', 'beginStroke',
    'fillAtPoint', 'fillRegion', 'fillRegionAtPoint',
    'registerRegionMap', 'releaseRegionMap', 'getRegionIdAtPoint',
    'registerModule',
  ]),
  live_stroke: new Set<string>([
    // beginStroke legal here so multi-pointer strokes can start concurrently.
    'beginStroke', 'appendInput', 'flushStroke', 'finalizeStroke', 'cancelStroke',
    'configureViewport', 'applyCameraIntent', 'setViewportSize',
    'exportFlat',
  ]),
  closed: new Set<string>(),
})

export type StateChangeListener = (next: EngineState, prev: EngineState, transition: EngineTransition) => void

/**
 * Minimal, additive state machine. Holds the current state, validates
 * transitions, and provides helpers for guarding operations.
 *
 * Exceptions are converted to `EngineResult` so existing ops that already use
 * that shape can chain state guards uniformly.
 */
export class EngineStateMachine {
  private state: EngineState = 'uninitialized'
  private readonly listeners = new Set<StateChangeListener>()

  getState(): EngineState {
    return this.state
  }

  is(...states: readonly EngineState[]): boolean {
    return states.includes(this.state)
  }

  canTransition(transition: EngineTransition): boolean {
    const allowed = ALLOWED_TRANSITIONS[transition]
    return allowed.some(([from]) => from === this.state)
  }

  /**
   * Attempt a transition. Returns the new state on success, or an
   * `invalid_state` result if the transition is not permitted from the
   * current state.
   */
  transition(transition: EngineTransition): EngineResult<EngineState> {
    const allowed = ALLOWED_TRANSITIONS[transition]
    const match = allowed.find(([from]) => from === this.state)
    if (!match) {
      return err(
        'invalid_state',
        `transition '${transition}' not allowed from state '${this.state}'`,
        { details: { transition, state: this.state } },
      )
    }
    const prev = this.state
    const next = match[1]
    this.state = next
    for (const l of this.listeners) l(next, prev, transition)
    return ok(next)
  }

  /** Force-sets state (engine boot only). Do not use for lifecycle transitions. */
  forceSet(state: EngineState): void {
    this.state = state
  }

  assertOpAllowed(opName: string): EngineResult<void> {
    const legal = OPS_LEGAL_FROM_STATE[this.state]
    if (!legal) {
      return err('invalid_state', `no ops legal from state '${this.state}'`)
    }
    if (!legal.has(opName)) {
      return err(
        'invalid_state',
        `operation '${opName}' not allowed from state '${this.state}'`,
        { details: { op: opName, state: this.state } },
      )
    }
    return ok(undefined)
  }

  onChange(listener: StateChangeListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
}
