import type { EngineError, EngineResult, EngineWarning } from './result.js'

export type OperationStatus = 'success' | 'blocked' | 'degraded' | 'failed'

/**
 * Plan-canonical shape (section 7): a structured result every first-class
 * operation can produce. Existing internal ops still return {@link EngineResult}
 * with an `ok: boolean` discriminant — {@link toOperationResult} maps between
 * the two without losing information.
 */
export type OperationResult<T = unknown> = {
  readonly status: OperationStatus
  readonly data?: T
  readonly warnings?: readonly string[]
  readonly reason?: string
  readonly code?: string
}

/** Categorizes an operation for the operation-catalog (section 7). */
export type OperationMutability = 'none' | 'document' | 'stroke' | 'transactional'

export type OperationHistoryBehavior = 'none' | 'immediate' | 'finalize_only' | 'on_commit'

export type OperationCategory = 'stateless_output' | 'document_mutation' | 'stroke_op' | 'transactional'

const warningMessages = (ws?: readonly EngineWarning[]): readonly string[] | undefined => {
  if (!ws || ws.length === 0) return undefined
  return ws.map(w => (w.code ? `[${w.code}] ${w.message}` : w.message))
}

/**
 * Map an internal {@link EngineResult} to the plan-canonical
 * {@link OperationResult}. `invalid_state`/`invalid_argument`/etc. collapse
 * to `failed`, `blocked` passes through, and callers can promote specific
 * errors to `degraded` via {@link operationDegraded}.
 */
export const toOperationResult = <T>(r: EngineResult<T>): OperationResult<T> => {
  const warnings = warningMessages(r.warnings)
  if (r.ok) {
    const out: { status: OperationStatus; data: T; warnings?: readonly string[] } = {
      status: 'success',
      data: r.value,
    }
    if (warnings) out.warnings = warnings
    return out
  }
  const status: OperationStatus = r.error.code === 'blocked' ? 'blocked' : 'failed'
  const out: {
    status: OperationStatus
    warnings?: readonly string[]
    reason: string
    code: string
  } = { status, reason: r.error.message, code: r.error.code }
  if (warnings) out.warnings = warnings
  return out
}

export const operationOk = <T>(data: T, warnings?: readonly string[]): OperationResult<T> =>
  warnings && warnings.length > 0 ? { status: 'success', data, warnings } : { status: 'success', data }

export const operationBlocked = (reason: string, code: string = 'blocked', warnings?: readonly string[]): OperationResult<never> =>
  warnings && warnings.length > 0
    ? { status: 'blocked', reason, code, warnings }
    : { status: 'blocked', reason, code }

export const operationDegraded = <T>(
  data: T,
  reason: string,
  warnings?: readonly string[],
): OperationResult<T> =>
  warnings && warnings.length > 0
    ? { status: 'degraded', data, reason, warnings }
    : { status: 'degraded', data, reason }

export const operationFailed = (
  reason: string,
  code: string = 'internal',
  warnings?: readonly string[],
): OperationResult<never> =>
  warnings && warnings.length > 0
    ? { status: 'failed', reason, code, warnings }
    : { status: 'failed', reason, code }

/** Raw-error bridge (for rich callers that want the full EngineError). */
export const fromEngineError = (error: EngineError): OperationResult<never> =>
  error.code === 'blocked'
    ? { status: 'blocked', reason: error.message, code: error.code }
    : { status: 'failed', reason: error.message, code: error.code }
