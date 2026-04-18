import type { Rect } from '../types/primitives.js'

export class DirtyTracker {
  private minX = Infinity
  private minY = Infinity
  private maxX = -Infinity
  private maxY = -Infinity
  private has = false

  add(x: number, y: number, radius: number): void {
    const r = Math.max(0, radius)
    if (x - r < this.minX) this.minX = x - r
    if (y - r < this.minY) this.minY = y - r
    if (x + r > this.maxX) this.maxX = x + r
    if (y + r > this.maxY) this.maxY = y + r
    this.has = true
  }

  reset(): void {
    this.minX = Infinity; this.minY = Infinity
    this.maxX = -Infinity; this.maxY = -Infinity
    this.has = false
  }

  hasAny(): boolean {
    return this.has
  }

  bounds(): Rect | null {
    if (!this.has) return null
    return {
      x: this.minX,
      y: this.minY,
      width: this.maxX - this.minX,
      height: this.maxY - this.minY,
    }
  }
}
