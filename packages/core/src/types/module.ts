import type { DocumentSnapshot } from './document.js'
import type { Layer } from './layer.js'
import type { StrokeSession } from './stroke.js'
import type { HistoryEntry } from './history.js'

/**
 * Plan section 3 — canonical module result status. Modules signal partial
 * failure via `degraded`, mandatory preconditions via `blocked`, and
 * non-fatal hints via `warning`.
 */
export type ModuleResultStatus = 'success' | 'blocked' | 'degraded' | 'failed' | 'warning'

export type ModuleResult<T = unknown> = {
  readonly status: ModuleResultStatus
  readonly data?: T
  readonly warnings?: readonly string[]
  readonly reason?: string
  readonly code?: string
}

export const moduleOk = <T>(data?: T, warnings?: readonly string[]): ModuleResult<T> => {
  const out: { status: ModuleResultStatus; data?: T; warnings?: readonly string[] } = { status: 'success' }
  if (data !== undefined) out.data = data
  if (warnings && warnings.length > 0) out.warnings = warnings
  return out
}

export const moduleDegraded = <T>(reason: string, data?: T, warnings?: readonly string[]): ModuleResult<T> => {
  const out: { status: ModuleResultStatus; data?: T; reason: string; warnings?: readonly string[] } = {
    status: 'degraded', reason,
  }
  if (data !== undefined) out.data = data
  if (warnings && warnings.length > 0) out.warnings = warnings
  return out
}

export const moduleBlocked = (reason: string, code: string = 'blocked'): ModuleResult<never> =>
  ({ status: 'blocked', reason, code })

export const moduleFailed = (reason: string, code: string = 'internal'): ModuleResult<never> =>
  ({ status: 'failed', reason, code })

export const moduleWarning = <T>(reason: string, data?: T): ModuleResult<T> => {
  const out: { status: ModuleResultStatus; reason: string; data?: T } = { status: 'warning', reason }
  if (data !== undefined) out.data = data
  return out
}

export type ModuleKind = 'material' | 'effect'

export type ModuleDegradationMode = 'full' | 'degraded' | 'view_only' | 'unsupported'

/**
 * Stable shape surfaced to module hooks. The engine narrows this internally —
 * modules may not mutate the document directly; they request owned resources
 * and return {@link ModuleResult} payloads.
 */
export interface ModuleContext {
  readonly engineState: string
  readonly documentSnapshot: DocumentSnapshot | null
  readonly performanceTier: 'low' | 'medium' | 'high'
  readonly logger?: {
    warn(message: string, details?: Record<string, unknown>): void
    error(message: string, details?: Record<string, unknown>): void
  }
  /**
   * Request another render frame. Used by modules that need to pump
   * continuous updates between user-driven events — e.g. the wet-simulation
   * module decays wetness and diffuses pigment over time while a watercolor
   * stroke is still drying. Modules call this from `onTick` to keep the
   * scheduler firing frames until they quiesce.
   */
  readonly scheduleRender?: () => void
}

export type ProcessedStrokePoint = {
  readonly x: number
  readonly y: number
  readonly pressure: number
  readonly timestamp: number
}

/**
 * Operation payload passed to history hook builders. A loose superset of the
 * concrete engine op kinds so modules can decide which operations they care
 * about without the engine leaking internal op types.
 */
export type ModuleOperation = {
  readonly kind: string
  readonly affectedLayerIds?: readonly string[]
  readonly metadata?: Readonly<Record<string, unknown>>
}

/**
 * Plan section 3 — official module contract for materials and effects.
 * All hooks are optional. The registry invokes them in declaration order and
 * isolates exceptions so one bad module never crashes the paint pipeline.
 */
export interface OfficialEngineModule {
  readonly id: string
  readonly kind: ModuleKind

  getCapabilities(): readonly string[]
  isSupported?(ctx: ModuleContext): boolean
  getDegradationMode?(ctx: ModuleContext): ModuleDegradationMode

  // Document / layer lifecycle
  onDocumentOpen?(document: DocumentSnapshot, ctx: ModuleContext): ModuleResult
  onDocumentClose?(document: DocumentSnapshot, ctx: ModuleContext): ModuleResult
  onLayerCreate?(layer: Layer, ctx: ModuleContext): ModuleResult
  onLayerDestroy?(layer: Layer, ctx: ModuleContext): ModuleResult

  // Stroke lifecycle
  onStrokeBegin?(session: StrokeSession, ctx: ModuleContext): ModuleResult
  onStrokeInput?(
    session: StrokeSession,
    processedPoints: readonly ProcessedStrokePoint[],
    ctx: ModuleContext,
  ): ModuleResult
  onStrokeRender?(session: StrokeSession, ctx: ModuleContext): ModuleResult
  onStrokeFinalize?(session: StrokeSession, ctx: ModuleContext): ModuleResult
  onStrokeCancel?(session: StrokeSession, ctx: ModuleContext): ModuleResult

  /**
   * Per-frame tick invoked by the engine's render scheduler after the
   * renderer's presentScene. Modules with time-evolving state (wet-sim
   * diffusion/evaporation, effects with animation) advance one step here.
   * `dtMs` is the frame delta in milliseconds, clamped to a reasonable
   * maximum upstream so long pauses don't explode the step size.
   */
  onTick?(dtMs: number, ctx: ModuleContext): ModuleResult

  // History payloads
  buildHistoryUndoPayload?(operation: ModuleOperation, ctx: ModuleContext): unknown
  buildHistoryRedoPayload?(operation: ModuleOperation, ctx: ModuleContext): unknown
  applyHistoryPayload?(entry: HistoryEntry, ctx: ModuleContext): ModuleResult

  // Rich persistence
  serializeLayerState?(layer: Layer, ctx: ModuleContext): unknown
  deserializeLayerState?(layer: Layer, payload: unknown, ctx: ModuleContext): ModuleResult
  serializeDocumentState?(document: DocumentSnapshot, ctx: ModuleContext): unknown
  deserializeDocumentState?(document: DocumentSnapshot, payload: unknown, ctx: ModuleContext): ModuleResult
}

export type ModuleHookName =
  | 'onDocumentOpen' | 'onDocumentClose'
  | 'onLayerCreate' | 'onLayerDestroy'
  | 'onStrokeBegin' | 'onStrokeInput' | 'onStrokeRender' | 'onStrokeFinalize' | 'onStrokeCancel'
  | 'onTick'
