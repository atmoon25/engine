/**
 * localStorage persistence for the Engine Tuning Wizard.
 *
 * The serializer is intentionally pure (string in / string out) so
 * the unit tests can exercise round-trips without a DOM. The
 * read/write helpers fall back to in-memory no-ops when `localStorage`
 * is unavailable (vitest node environment, SSR) so callers don't need
 * to feature-detect.
 */

import type {
  TuningSessionState, TuningStatus, QaCheckResult,
  TuningScenarioResultEntry, TuningSavedVariant,
} from './tuning-types.js'

export const TUNING_STORAGE_KEY = 'drawtopia.tuningWizard.v1'

/**
 * Build a fresh session state. The active step id defaults to
 * whatever the caller's step registry uses for "first step" — the
 * caller passes it in so this module stays decoupled from the step
 * registry.
 */
export const createInitialSession = (
  firstStepId: string,
): TuningSessionState => ({
  version: 1,
  activeStepId: firstStepId,
  stepStatuses: {},
  qaResults: {},
  notes: {},
  scenarioResults: {},
  tunedConfig: {},
  savedVariants: [],
  enabledOverlays: {},
})

const isStatus = (v: unknown): v is TuningStatus =>
  typeof v === 'string'
  && (
    v === 'not_started' || v === 'in_progress' || v === 'passed'
    || v === 'warning' || v === 'failed' || v === 'needs_revisit'
    || v === 'complete'
  )

const isQaResult = (v: unknown): v is QaCheckResult =>
  typeof v === 'string'
  && (v === 'unchecked' || v === 'pass' || v === 'warning' || v === 'fail')

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const sanitizeStringMap = (raw: unknown): Record<string, string> => {
  const out: Record<string, string> = {}
  if (!isPlainObject(raw)) return out
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string') out[k] = v
  }
  return out
}

const sanitizeStatuses = (raw: unknown): Record<string, TuningStatus> => {
  const out: Record<string, TuningStatus> = {}
  if (!isPlainObject(raw)) return out
  for (const [k, v] of Object.entries(raw)) {
    if (isStatus(v)) out[k] = v
  }
  return out
}

const sanitizeQaResults = (
  raw: unknown,
): Record<string, Record<string, QaCheckResult>> => {
  const out: Record<string, Record<string, QaCheckResult>> = {}
  if (!isPlainObject(raw)) return out
  for (const [stepId, entry] of Object.entries(raw)) {
    if (!isPlainObject(entry)) continue
    const sub: Record<string, QaCheckResult> = {}
    for (const [checkId, result] of Object.entries(entry)) {
      if (isQaResult(result)) sub[checkId] = result
    }
    out[stepId] = sub
  }
  return out
}

const sanitizeScenarioResults = (
  raw: unknown,
): Record<string, TuningScenarioResultEntry> => {
  const out: Record<string, TuningScenarioResultEntry> = {}
  if (!isPlainObject(raw)) return out
  for (const [k, v] of Object.entries(raw)) {
    if (!isPlainObject(v)) continue
    const status = v['status']
    if (status !== 'unchecked' && status !== 'pass' && status !== 'warning' && status !== 'fail') continue
    const notes = typeof v['notes'] === 'string' ? v['notes'] : undefined
    const recordedAt = typeof v['recordedAt'] === 'string' ? v['recordedAt'] : undefined
    const entry: TuningScenarioResultEntry = {
      status,
      ...(notes !== undefined ? { notes } : {}),
      ...(recordedAt !== undefined ? { recordedAt } : {}),
    }
    out[k] = entry
  }
  return out
}

const sanitizeOverlays = (raw: unknown): Record<string, boolean> => {
  const out: Record<string, boolean> = {}
  if (!isPlainObject(raw)) return out
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'boolean') out[k] = v
  }
  return out
}

const sanitizeVariants = (raw: unknown): TuningSavedVariant[] => {
  if (!Array.isArray(raw)) return []
  const out: TuningSavedVariant[] = []
  for (const item of raw) {
    if (!isPlainObject(item)) continue
    const id = item['id']
    const name = item['name']
    const savedAt = item['savedAt']
    const tunedConfig = item['tunedConfig']
    if (typeof id !== 'string' || typeof name !== 'string' || typeof savedAt !== 'string') continue
    if (!isPlainObject(tunedConfig)) continue
    const notes = typeof item['notes'] === 'string' ? item['notes'] : undefined
    out.push({
      id, name, savedAt, tunedConfig,
      ...(notes !== undefined ? { notes } : {}),
    })
  }
  return out
}

/**
 * Parse a serialized session string. Unknown / corrupt input falls
 * back to a fresh session. Forward-compat: extra fields are ignored;
 * known fields are sanitized so a stale schema doesn't crash the
 * panel after a refactor.
 */
export const deserializeSession = (
  raw: string | null,
  firstStepId: string,
): TuningSessionState => {
  if (!raw) return createInitialSession(firstStepId)
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return createInitialSession(firstStepId)
  }
  if (!isPlainObject(parsed)) return createInitialSession(firstStepId)
  if (parsed['version'] !== 1) return createInitialSession(firstStepId)
  const activeStepId = typeof parsed['activeStepId'] === 'string'
    ? parsed['activeStepId']
    : firstStepId
  const tunedConfig = isPlainObject(parsed['tunedConfig']) ? parsed['tunedConfig'] : {}
  return {
    version: 1,
    activeStepId,
    stepStatuses: sanitizeStatuses(parsed['stepStatuses']),
    qaResults: sanitizeQaResults(parsed['qaResults']),
    notes: sanitizeStringMap(parsed['notes']),
    scenarioResults: sanitizeScenarioResults(parsed['scenarioResults']),
    tunedConfig,
    savedVariants: sanitizeVariants(parsed['savedVariants']),
    enabledOverlays: sanitizeOverlays(parsed['enabledOverlays']),
  }
}

export const serializeSession = (state: TuningSessionState): string =>
  JSON.stringify(state)

const safeLocalStorage = (): Storage | null => {
  try {
    if (typeof window === 'undefined') return null
    return window.localStorage
  } catch {
    return null
  }
}

export const loadSession = (firstStepId: string): TuningSessionState => {
  const ls = safeLocalStorage()
  if (!ls) return createInitialSession(firstStepId)
  return deserializeSession(ls.getItem(TUNING_STORAGE_KEY), firstStepId)
}

export const saveSession = (state: TuningSessionState): void => {
  const ls = safeLocalStorage()
  if (!ls) return
  try {
    ls.setItem(TUNING_STORAGE_KEY, serializeSession(state))
  } catch {
    // Quota exceeded or storage disabled — silently skip; the user
    // can still use the wizard, they just lose persistence.
  }
}

export const clearSession = (): void => {
  const ls = safeLocalStorage()
  if (!ls) return
  try {
    ls.removeItem(TUNING_STORAGE_KEY)
  } catch {
    // ignore
  }
}
