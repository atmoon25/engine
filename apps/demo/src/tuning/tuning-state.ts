/**
 * State controller for the Engine Tuning Wizard.
 *
 * Holds the current `TuningSessionState` and emits change events.
 * Persistence is handled outside via `saveSession`; this controller
 * just calls a passed-in `onPersist` so unit tests can substitute an
 * in-memory recorder.
 */

import type {
  QaCheckResult, TuningSavedVariant, TuningSessionState, TuningStatus,
  TuningScenarioResultEntry,
} from './tuning-types.js'

export type TuningStateListener = (state: TuningSessionState) => void

export type TuningStateOptions = {
  readonly onPersist?: (state: TuningSessionState) => void
}

export type TuningState = {
  get(): TuningSessionState
  subscribe(listener: TuningStateListener): () => void

  setActiveStep(stepId: string): void
  setStepStatus(stepId: string, status: TuningStatus): void
  setQaResult(stepId: string, checkId: string, result: QaCheckResult): void
  setNote(stepId: string, note: string): void
  setTunedConfigValue(key: string, value: unknown): void
  setScenarioResult(scenarioId: string, entry: TuningScenarioResultEntry): void
  setOverlayEnabled(overlayId: string, enabled: boolean): void

  saveVariant(name: string, notes?: string): TuningSavedVariant
  deleteVariant(id: string): void

  resetStep(stepId: string): void
  resetAll(initial: TuningSessionState): void
  replace(state: TuningSessionState): void
}

export const createTuningState = (
  initial: TuningSessionState,
  options: TuningStateOptions = {},
): TuningState => {
  let state: TuningSessionState = initial
  const listeners = new Set<TuningStateListener>()

  const emit = (): void => {
    options.onPersist?.(state)
    for (const l of listeners) l(state)
  }

  const update = (next: TuningSessionState): void => {
    state = next
    emit()
  }

  return {
    get: () => state,
    subscribe: listener => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    setActiveStep: stepId => {
      if (state.activeStepId === stepId) return
      update({ ...state, activeStepId: stepId })
    },
    setStepStatus: (stepId, status) => {
      update({
        ...state,
        stepStatuses: { ...state.stepStatuses, [stepId]: status },
      })
    },
    setQaResult: (stepId, checkId, result) => {
      const stepResults = state.qaResults[stepId] ?? {}
      update({
        ...state,
        qaResults: {
          ...state.qaResults,
          [stepId]: { ...stepResults, [checkId]: result },
        },
      })
    },
    setNote: (stepId, note) => {
      update({ ...state, notes: { ...state.notes, [stepId]: note } })
    },
    setTunedConfigValue: (key, value) => {
      update({
        ...state,
        tunedConfig: { ...state.tunedConfig, [key]: value },
      })
    },
    setScenarioResult: (scenarioId, entry) => {
      update({
        ...state,
        scenarioResults: { ...state.scenarioResults, [scenarioId]: entry },
      })
    },
    setOverlayEnabled: (overlayId, enabled) => {
      update({
        ...state,
        enabledOverlays: { ...state.enabledOverlays, [overlayId]: enabled },
      })
    },
    saveVariant: (name, notes) => {
      const id = `variant-${Date.now()}-${Math.floor(Math.random() * 1e6)}`
      const savedAt = new Date().toISOString()
      const variant: TuningSavedVariant = {
        id, name, savedAt,
        tunedConfig: { ...state.tunedConfig },
        ...(notes ? { notes } : {}),
      }
      update({
        ...state,
        savedVariants: [...state.savedVariants, variant],
      })
      return variant
    },
    deleteVariant: id => {
      update({
        ...state,
        savedVariants: state.savedVariants.filter(v => v.id !== id),
      })
    },
    resetStep: stepId => {
      const { [stepId]: _s, ...stepStatuses } = state.stepStatuses
      const { [stepId]: _q, ...qaResults } = state.qaResults
      const { [stepId]: _n, ...notes } = state.notes
      void _s; void _q; void _n
      update({ ...state, stepStatuses, qaResults, notes })
    },
    resetAll: nextInitial => {
      update(nextInitial)
    },
    replace: next => {
      update(next)
    },
  }
}
