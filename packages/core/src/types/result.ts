export type EngineWarning = {
  readonly code: string
  readonly message: string
  readonly details?: Readonly<Record<string, unknown>>
}

export type EngineErrorCode =
  | 'blocked'
  | 'invalid_state'
  | 'invalid_argument'
  | 'missing_target'
  | 'renderer_failure'
  | 'unsupported_feature'
  | 'budget_exceeded'
  | 'io_failure'
  | 'internal'

export type EngineError = {
  readonly code: EngineErrorCode
  readonly message: string
  readonly cause?: unknown
  readonly details?: Readonly<Record<string, unknown>>
}

export type EngineResult<T> =
  | { readonly ok: true; readonly value: T; readonly warnings?: readonly EngineWarning[] }
  | { readonly ok: false; readonly error: EngineError; readonly warnings?: readonly EngineWarning[] }
