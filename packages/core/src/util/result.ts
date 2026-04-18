import type { EngineError, EngineErrorCode, EngineResult, EngineWarning } from '../types/result.js'

export const ok = <T>(value: T, warnings?: readonly EngineWarning[]): EngineResult<T> =>
  warnings && warnings.length > 0 ? { ok: true, value, warnings } : { ok: true, value }

export const err = <T = never>(
  code: EngineErrorCode,
  message: string,
  extras: { cause?: unknown; details?: Readonly<Record<string, unknown>>; warnings?: readonly EngineWarning[] } = {},
): EngineResult<T> => {
  const error: EngineError = (() => {
    const e: { code: EngineErrorCode; message: string; cause?: unknown; details?: Readonly<Record<string, unknown>> } = {
      code,
      message,
    }
    if (extras.cause !== undefined) e.cause = extras.cause
    if (extras.details !== undefined) e.details = extras.details
    return e as EngineError
  })()
  if (extras.warnings && extras.warnings.length > 0) {
    return { ok: false, error, warnings: extras.warnings }
  }
  return { ok: false, error }
}

export const mapResult = <T, U>(r: EngineResult<T>, f: (v: T) => U): EngineResult<U> =>
  r.ok ? ok(f(r.value), r.warnings) : r

export const chainResult = <T, U>(r: EngineResult<T>, f: (v: T) => EngineResult<U>): EngineResult<U> => {
  if (!r.ok) return r
  const next = f(r.value)
  if (!next.ok) return next
  if (!r.warnings || r.warnings.length === 0) return next
  const merged = next.warnings ? [...r.warnings, ...next.warnings] : r.warnings
  return { ok: true, value: next.value, warnings: merged }
}
