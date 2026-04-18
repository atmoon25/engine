export class EventQueue<T> {
  private items: T[] = []

  push(item: T): void { this.items.push(item) }

  drain(): readonly T[] {
    if (this.items.length === 0) return []
    const items = this.items
    this.items = []
    return items
  }

  size(): number { return this.items.length }

  clear(): void { this.items.length = 0 }
}
