import type { BrushDefinition } from '../types/brush.js'

export class BrushRegistry {
  private readonly brushes = new Map<string, BrushDefinition>()

  register(def: BrushDefinition): void {
    this.brushes.set(def.id, def)
  }

  get(id: string): BrushDefinition | null {
    return this.brushes.get(id) ?? null
  }

  has(id: string): boolean {
    return this.brushes.has(id)
  }

  list(): readonly BrushDefinition[] {
    return Array.from(this.brushes.values())
  }
}
