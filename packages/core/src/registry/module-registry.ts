import type {
  ModuleContext, ModuleHookName, ModuleKind, ModuleResult,
  OfficialEngineModule,
} from '../types/module.js'
import { moduleFailed } from '../types/module.js'
import type { EngineResult } from '../types/result.js'
import { err, ok } from '../util/result.js'

/**
 * Plan section 3 — registry for `OfficialEngineModule` instances. Enforces:
 *   - unique `id`
 *   - `kind` ∈ {'material', 'effect'}
 *   - deterministic hook execution order (module registration order)
 *   - exception isolation (a throwing module yields a `failed` ModuleResult;
 *     the paint pipeline continues)
 */
export type ModuleHookResult = {
  readonly moduleId: string
  readonly result: ModuleResult
}

const safeInvoke = <T extends (...args: never[]) => ModuleResult>(
  moduleId: string,
  fn: T | undefined,
  args: Parameters<T>,
): ModuleResult | null => {
  if (!fn) return null
  try {
    return fn(...args)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return { ...moduleFailed(`module '${moduleId}' threw in hook: ${msg}`, 'hook_exception') }
  }
}

export class ModuleRegistry {
  private readonly modules = new Map<string, OfficialEngineModule>()
  private readonly order: string[] = []

  register(module: OfficialEngineModule): EngineResult<void> {
    if (!module.id || typeof module.id !== 'string') {
      return err('invalid_argument', 'module.id must be a non-empty string')
    }
    if (module.kind !== 'material' && module.kind !== 'effect') {
      return err('invalid_argument', `module.kind must be 'material' or 'effect' (got '${module.kind}')`)
    }
    if (typeof module.getCapabilities !== 'function') {
      return err('invalid_argument', `module '${module.id}' must implement getCapabilities()`)
    }
    if (this.modules.has(module.id)) {
      return err('invalid_state', `module '${module.id}' already registered`)
    }
    this.modules.set(module.id, module)
    this.order.push(module.id)
    return ok(undefined)
  }

  unregister(id: string): EngineResult<void> {
    if (!this.modules.has(id)) return err('missing_target', `module '${id}' not registered`)
    this.modules.delete(id)
    const idx = this.order.indexOf(id)
    if (idx >= 0) this.order.splice(idx, 1)
    return ok(undefined)
  }

  get(id: string): OfficialEngineModule | null {
    return this.modules.get(id) ?? null
  }

  /** Registered modules in the order they were registered. */
  list(): readonly OfficialEngineModule[] {
    return this.order.map(id => this.modules.get(id)!).filter(Boolean)
  }

  listByKind(kind: ModuleKind): readonly OfficialEngineModule[] {
    return this.list().filter(m => m.kind === kind)
  }

  capabilities(): readonly string[] {
    const out = new Set<string>()
    for (const m of this.list()) {
      for (const cap of m.getCapabilities()) out.add(cap)
    }
    return Array.from(out)
  }

  hasCapability(cap: string): boolean {
    for (const m of this.list()) {
      if (m.getCapabilities().includes(cap)) return true
    }
    return false
  }

  count(): number {
    return this.modules.size
  }

  /**
   * Invoke a simple single-argument hook across all modules in registration
   * order. Results are collected per module; an exception in one module
   * yields a failed `ModuleResult` and hook dispatch continues.
   */
  dispatch<THook extends ModuleHookName>(
    hook: THook,
    arg: unknown,
    ctx: ModuleContext,
  ): readonly ModuleHookResult[] {
    const out: ModuleHookResult[] = []
    for (const m of this.list()) {
      // Gate on `isSupported` if the module declares one.
      if (m.isSupported && !m.isSupported(ctx)) continue
      const fn = (m as unknown as Record<string, unknown>)[hook] as
        | ((a: unknown, c: ModuleContext) => ModuleResult)
        | undefined
      const result = safeInvoke(m.id, fn, [arg, ctx] as never)
      if (result) out.push({ moduleId: m.id, result })
    }
    return out
  }

  /**
   * Stroke-input is the one hook shape that differs (takes two payloads).
   * Kept as a dedicated dispatch so call sites remain type-safe.
   */
  dispatchStrokeInput(
    session: unknown,
    processedPoints: unknown,
    ctx: ModuleContext,
  ): readonly ModuleHookResult[] {
    const out: ModuleHookResult[] = []
    for (const m of this.list()) {
      if (m.isSupported && !m.isSupported(ctx)) continue
      if (!m.onStrokeInput) continue
      const result = safeInvoke(
        m.id,
        m.onStrokeInput as (...args: never[]) => ModuleResult,
        [session, processedPoints, ctx] as never,
      )
      if (result) out.push({ moduleId: m.id, result })
    }
    return out
  }

  /**
   * Per-frame tick dispatch. The engine calls this once per scheduled
   * render after `renderer.presentScene`; any module with an `onTick`
   * hook receives the frame delta so time-evolving state (wet simulation,
   * animated effects) can advance in sync with the render cadence.
   */
  dispatchTick(dtMs: number, ctx: ModuleContext): readonly ModuleHookResult[] {
    const out: ModuleHookResult[] = []
    for (const m of this.list()) {
      if (m.isSupported && !m.isSupported(ctx)) continue
      if (!m.onTick) continue
      const result = safeInvoke(
        m.id,
        m.onTick as (...args: never[]) => ModuleResult,
        [dtMs, ctx] as never,
      )
      if (result) out.push({ moduleId: m.id, result })
    }
    return out
  }

  clear(): void {
    this.modules.clear()
    this.order.length = 0
  }
}
