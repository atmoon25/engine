import type { StrokeId } from '../types/ids.js'
import type { ColorRGBA, DocumentPoint } from '../types/primitives.js'

export type FxStrokePoint = {
  readonly x: number
  readonly y: number
  readonly pressure: number
  readonly timestamp: number
}

export type FxStrokeEventKind = 'begin' | 'move' | 'end' | 'cancel'

export type FxStrokeEvent = {
  readonly kind: FxStrokeEventKind
  readonly strokeId: StrokeId
  readonly brushId: string
  readonly color: ColorRGBA
  readonly points: readonly FxStrokePoint[]
  readonly timestamp: number
}

export type AssetState = 'unknown' | 'pending' | 'ready' | 'error'

export interface AssetManager {
  /**
   * Start loading an asset by id. Safe to call repeatedly — returns the
   * existing promise if already in flight or resolved.
   */
  load<T>(id: string, loader: () => Promise<T>): Promise<T>
  /** Returns the cached asset data, or null if not ready. */
  get<T>(id: string): T | null
  getState(id: string): AssetState
  has(id: string): boolean
  /** Release a single asset (or all if no id given). */
  release(id?: string): void
  /** Returns the list of known asset ids. */
  ids(): readonly string[]
  dispose(): void
}

export interface FxContext {
  readonly assets: AssetManager
  /**
   * Hint the host that an FX layer needs to repaint. Hosts may throttle.
   * Calls from inside a hook never block paint.
   */
  scheduleFxRender(): void
}

export interface FxHook {
  readonly id: string
  /**
   * Called asynchronously after a stroke event has been processed by paint.
   * Hooks must not throw — errors are caught and logged but never block paint.
   */
  onStrokeEvent?(event: FxStrokeEvent, ctx: FxContext): void
  /**
   * Optional animation tick at the FX frame rate (host-driven).
   * dtSeconds is the time since the last tick.
   */
  tick?(dtSeconds: number, ctx: FxContext): void
  dispose?(): void
}

export interface FxManager {
  /** Register an FX hook. Returns an unregister function. */
  register(hook: FxHook): () => void
  unregister(id: string): void
  get(id: string): FxHook | null
  list(): readonly FxHook[]

  /** Enable/disable all hook dispatch without unregistering. */
  setEnabled(enabled: boolean): void
  isEnabled(): boolean

  /**
   * Runs a tick pass against all registered hooks.
   * Hosts typically call this from requestAnimationFrame.
   */
  tick(dtSeconds: number): void

  readonly assets: AssetManager

  /** Internal: the engine calls this to emit stroke events to hooks. */
  emitStrokeEvent(event: FxStrokeEvent): void

  dispose(): void
}

/** Convenience type for hooks that need to map to document coords. */
export type FxDocumentPoint = DocumentPoint
