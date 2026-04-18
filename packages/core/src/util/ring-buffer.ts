export class RingBuffer<T> {
  private readonly buffer: (T | undefined)[]
  private head = 0
  private count = 0

  constructor(public readonly capacity: number) {
    if (capacity <= 0) throw new Error('RingBuffer capacity must be > 0')
    this.buffer = new Array<T | undefined>(capacity)
  }

  push(value: T): void {
    const index = (this.head + this.count) % this.capacity
    this.buffer[index] = value
    if (this.count < this.capacity) {
      this.count++
    } else {
      this.head = (this.head + 1) % this.capacity
    }
  }

  /** Returns item at logical index 0 = oldest, size-1 = newest. */
  at(index: number): T | undefined {
    if (index < 0 || index >= this.count) return undefined
    return this.buffer[(this.head + index) % this.capacity]
  }

  /** Returns the most recently pushed value. */
  last(): T | undefined {
    if (this.count === 0) return undefined
    return this.buffer[(this.head + this.count - 1) % this.capacity]
  }

  size(): number {
    return this.count
  }

  clear(): void {
    this.head = 0
    this.count = 0
    for (let i = 0; i < this.buffer.length; i++) this.buffer[i] = undefined
  }

  toArray(): T[] {
    const out: T[] = []
    for (let i = 0; i < this.count; i++) {
      const v = this.buffer[(this.head + i) % this.capacity]
      if (v !== undefined) out.push(v)
    }
    return out
  }
}
