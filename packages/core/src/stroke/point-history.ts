import type { DocumentPoint } from '../types/primitives.js'
import { RingBuffer } from '../util/ring-buffer.js'

export type ProcessedPoint = {
  readonly x: number
  readonly y: number
  readonly timestamp: number
  readonly pressure: number
  readonly tiltX?: number
  readonly tiltY?: number
}

export class PointHistory {
  private readonly buffer: RingBuffer<ProcessedPoint>

  constructor(capacity = 32) {
    this.buffer = new RingBuffer<ProcessedPoint>(capacity)
  }

  push(point: ProcessedPoint): void {
    this.buffer.push(point)
  }

  last(): ProcessedPoint | undefined {
    return this.buffer.last()
  }

  size(): number {
    return this.buffer.size()
  }

  at(index: number): ProcessedPoint | undefined {
    return this.buffer.at(index)
  }

  clear(): void {
    this.buffer.clear()
  }

  asPoints(): readonly DocumentPoint[] {
    return this.buffer.toArray().map(p => ({ x: p.x, y: p.y }))
  }
}
