import type { BrushDefinition, DrawingEngine } from '@drawtopia/engine-core'

/**
 * Holds the current working copy of every brush preset and re-registers each
 * mutation with the engine. Edits via `update()` are atomic — the engine sees
 * the new definition on the next stroke.
 */
export type BrushWorkbench = {
  get(id: string): BrushDefinition
  list(): readonly BrushDefinition[]
  /** Returns the original preset before any edits, for "reset" flows. */
  getOriginal(id: string): BrushDefinition
  update(id: string, edit: (def: BrushDefinition) => BrushDefinition): BrushDefinition
  reset(id: string): BrushDefinition
  getInitialBrushId(): string
}

export const createBrushWorkbench = (
  engine: DrawingEngine,
  presets: readonly BrushDefinition[],
  initialBrushId: string,
): BrushWorkbench => {
  if (presets.length === 0) throw new Error('createBrushWorkbench requires at least one preset')
  const originals = new Map<string, BrushDefinition>()
  const working = new Map<string, BrushDefinition>()
  for (const preset of presets) {
    originals.set(preset.id, deepClone(preset))
    const seed = deepClone(preset)
    working.set(preset.id, seed)
    const reg = engine.registerBrush(seed)
    if (!reg.ok) throw new Error(`failed to register preset ${preset.id}: ${reg.error.message}`)
  }
  if (!working.has(initialBrushId)) {
    throw new Error(`initialBrushId ${initialBrushId} is not in presets`)
  }

  const requireDef = (id: string): BrushDefinition => {
    const def = working.get(id)
    if (!def) throw new Error(`brush ${id} not in workbench`)
    return def
  }

  return {
    get: id => requireDef(id),
    list: () => Array.from(working.values()),
    getOriginal: id => {
      const o = originals.get(id)
      if (!o) throw new Error(`brush ${id} not in workbench`)
      return deepClone(o)
    },
    update: (id, edit) => {
      const current = requireDef(id)
      const next = edit(current)
      if (next.id !== id) {
        throw new Error('edit() must not change brush id')
      }
      working.set(id, next)
      const reg = engine.registerBrush(next)
      if (!reg.ok) {
        // Keep the prior version registered and surface the error to the caller.
        working.set(id, current)
        engine.registerBrush(current)
        throw new Error(`brush update rejected: ${reg.error.message}`)
      }
      return next
    },
    reset: id => {
      const original = deepClone(originals.get(id)!)
      working.set(id, original)
      engine.registerBrush(original)
      return original
    },
    getInitialBrushId: () => initialBrushId,
  }
}

const deepClone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
