import type {
  FxContext, FxHook, FxManager, FxStrokeEvent,
} from './types.js'
import { createAssetManager } from './asset-manager.js'

export type FxManagerOptions = {
  /**
   * Host-provided "please repaint FX" callback. Hooks receive this via
   * ctx.scheduleFxRender. Optional — FX can also render itself independently.
   */
  readonly onFxRenderRequested?: () => void
  /**
   * Defer stroke event dispatch via microtask. Default true. Set false only
   * for tests that need synchronous observation.
   */
  readonly deferEvents?: boolean
}

const safeCall = (fn: () => void): void => {
  try {
    fn()
  } catch (e) {
    // Never let a bad hook crash the engine or block paint.
    const g = globalThis as unknown as { console?: { error?: (...args: unknown[]) => void } }
    g.console?.error?.('[fx] hook error:', e)
  }
}

export const createFxManager = (options: FxManagerOptions = {}): FxManager => {
  const hooks = new Map<string, FxHook>()
  const assets = createAssetManager()
  const deferEvents = options.deferEvents !== false
  let enabled = true
  let disposed = false

  const ctx: FxContext = {
    assets,
    scheduleFxRender: () => {
      if (disposed) return
      options.onFxRenderRequested?.()
    },
  }

  const dispatch = (event: FxStrokeEvent): void => {
    if (disposed || !enabled) return
    for (const hook of hooks.values()) {
      if (!hook.onStrokeEvent) continue
      safeCall(() => hook.onStrokeEvent!(event, ctx))
    }
  }

  return {
    register(hook: FxHook): () => void {
      if (disposed) return () => {}
      if (hooks.has(hook.id)) {
        // Replace — last registration wins.
        const prev = hooks.get(hook.id)
        if (prev?.dispose) safeCall(() => prev.dispose!())
      }
      hooks.set(hook.id, hook)
      return () => this.unregister(hook.id)
    },
    unregister(id: string): void {
      const hook = hooks.get(id)
      if (!hook) return
      hooks.delete(id)
      if (hook.dispose) safeCall(() => hook.dispose!())
    },
    get(id: string): FxHook | null {
      return hooks.get(id) ?? null
    },
    list(): readonly FxHook[] {
      return Array.from(hooks.values())
    },
    setEnabled(v: boolean): void { enabled = v },
    isEnabled(): boolean { return enabled },

    tick(dt: number): void {
      if (disposed || !enabled) return
      for (const hook of hooks.values()) {
        if (!hook.tick) continue
        safeCall(() => hook.tick!(dt, ctx))
      }
    },

    assets,

    emitStrokeEvent(event: FxStrokeEvent): void {
      if (disposed || !enabled) return
      // Defer to microtask so the paint op returns immediately. Hooks never
      // block paint — they observe events after the paint pipeline yields.
      if (deferEvents) {
        queueMicrotask(() => dispatch(event))
      } else {
        dispatch(event)
      }
    },

    dispose(): void {
      if (disposed) return
      disposed = true
      for (const hook of hooks.values()) {
        if (hook.dispose) safeCall(() => hook.dispose!())
      }
      hooks.clear()
      assets.dispose()
    },
  }
}
