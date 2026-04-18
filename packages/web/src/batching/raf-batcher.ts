import type { NormalizedInputEvent, NormalizedInputSample } from '@drawtopia/engine-core'

type RAFLike = (cb: () => void) => number
type CAFLike = (id: number) => void

const getRAF = (): { request: RAFLike; cancel: CAFLike } | null => {
  const g = globalThis as unknown as { requestAnimationFrame?: RAFLike; cancelAnimationFrame?: CAFLike }
  if (typeof g.requestAnimationFrame === 'function' && typeof g.cancelAnimationFrame === 'function') {
    return { request: g.requestAnimationFrame.bind(g), cancel: g.cancelAnimationFrame.bind(g) }
  }
  return null
}

export type RAFBatcherSink = (event: NormalizedInputEvent) => void

/**
 * Coalesces move samples into one event per pointer per animation frame.
 *
 * Per-pointer bucketing matters for multi-touch drawing: if two fingers draw
 * simultaneously, samples from each pointer belong to different stroke
 * sessions and must not be merged.
 */
export class RAFBatcher {
  private readonly buckets = new Map<number, NormalizedInputSample[]>()
  /** Tracks insertion order so we emit per-pointer move events in a stable sequence. */
  private readonly pointerOrder: number[] = []
  private pending: number | null = null
  private readonly raf: { request: RAFLike; cancel: CAFLike } | null
  private dropped = 0

  constructor(
    private readonly sink: RAFBatcherSink,
    private readonly options: { maxBucketSize?: number } = {},
  ) {
    this.raf = getRAF()
  }

  /** Begin/end/cancel events flush immediately. Move events are queued for the next frame. */
  push(event: NormalizedInputEvent): void {
    if (event.kind === 'move') {
      for (const s of event.samples) this.enqueue(s)
      this.scheduleFlush()
      return
    }
    this.flush()
    this.sink(event)
  }

  /** Drop any queued samples for this pointer without emitting them. */
  discardPointer(pointerId: number): void {
    if (this.buckets.delete(pointerId)) {
      const idx = this.pointerOrder.indexOf(pointerId)
      if (idx >= 0) this.pointerOrder.splice(idx, 1)
    }
  }

  flush(): void {
    if (this.pending !== null && this.raf) {
      this.raf.cancel(this.pending)
      this.pending = null
    }
    if (this.buckets.size === 0) return
    const order = this.pointerOrder.slice()
    this.pointerOrder.length = 0
    for (const pointerId of order) {
      const samples = this.buckets.get(pointerId)
      this.buckets.delete(pointerId)
      if (samples && samples.length > 0) this.sink({ kind: 'move', samples })
    }
  }

  /** Number of move samples dropped because the bucket hit its cap. */
  droppedCount(): number {
    return this.dropped
  }

  resetDroppedCount(): void {
    this.dropped = 0
  }

  dispose(): void {
    if (this.pending !== null && this.raf) {
      this.raf.cancel(this.pending)
      this.pending = null
    }
    this.buckets.clear()
    this.pointerOrder.length = 0
  }

  private enqueue(sample: NormalizedInputSample): void {
    let bucket = this.buckets.get(sample.pointerId)
    if (!bucket) {
      bucket = []
      this.buckets.set(sample.pointerId, bucket)
      this.pointerOrder.push(sample.pointerId)
    }
    const cap = this.options.maxBucketSize
    if (cap !== undefined && bucket.length >= cap) {
      // Drop the oldest sample to keep within budget — preserves most recent
      // position data which is what the user actually sees on screen.
      bucket.shift()
      this.dropped++
    }
    bucket.push(sample)
  }

  private scheduleFlush(): void {
    if (this.pending !== null) return
    if (!this.raf) {
      this.flush()
      return
    }
    this.pending = this.raf.request(() => {
      this.pending = null
      this.flush()
    })
  }
}
