import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { RAFBatcher } from '../../src/batching/raf-batcher.js'
import type { NormalizedInputEvent, NormalizedInputSample } from '@drawtopia/engine-core'

const sample = (id: number, x: number, t: number): NormalizedInputSample => ({
  pointerId: id, pointerType: 'mouse', phase: 'move',
  x, y: 0, timestamp: t,
  pressure: 0.5, tiltX: 0, tiltY: 0, isPrimary: true,
})

describe('RAFBatcher', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    let nextId = 0
    const callbacks = new Map<number, () => void>()
    ;(globalThis as unknown as { requestAnimationFrame: (cb: () => void) => number; cancelAnimationFrame: (id: number) => void }).requestAnimationFrame =
      (cb: () => void) => {
        const id = ++nextId
        callbacks.set(id, cb)
        setTimeout(() => {
          const c = callbacks.get(id)
          if (c) { callbacks.delete(id); c() }
        }, 16)
        return id
      }
    ;(globalThis as unknown as { cancelAnimationFrame: (id: number) => void }).cancelAnimationFrame = (id: number) => {
      callbacks.delete(id)
    }
  })

  afterEach(() => { vi.useRealTimers() })

  it('coalesces multiple move events into a single sink call per frame', () => {
    const calls: NormalizedInputEvent[] = []
    const batcher = new RAFBatcher(e => calls.push(e))
    batcher.push({ kind: 'move', samples: [sample(1, 0, 0)] })
    batcher.push({ kind: 'move', samples: [sample(1, 1, 1), sample(1, 2, 2)] })
    expect(calls).toHaveLength(0)
    vi.advanceTimersByTime(20)
    expect(calls).toHaveLength(1)
    if (calls[0]?.kind === 'move') {
      expect(calls[0].samples).toHaveLength(3)
    }
  })

  it('flushes immediately on begin/end/cancel', () => {
    const calls: NormalizedInputEvent[] = []
    const batcher = new RAFBatcher(e => calls.push(e))
    batcher.push({ kind: 'move', samples: [sample(1, 0, 0)] })
    const beginEvt: NormalizedInputEvent = {
      kind: 'begin',
      sample: { ...sample(1, 5, 5), phase: 'begin' },
    }
    batcher.push(beginEvt)
    expect(calls.length).toBeGreaterThanOrEqual(2)
    expect(calls[0]?.kind).toBe('move')
    expect(calls[1]?.kind).toBe('begin')
  })

  it('emits a separate move event per pointer id', () => {
    const calls: NormalizedInputEvent[] = []
    const batcher = new RAFBatcher(e => calls.push(e))
    batcher.push({ kind: 'move', samples: [sample(1, 0, 0), sample(2, 10, 0), sample(1, 1, 1)] })
    batcher.push({ kind: 'move', samples: [sample(2, 11, 1)] })
    vi.advanceTimersByTime(20)
    expect(calls).toHaveLength(2)
    expect(calls[0]?.kind).toBe('move')
    expect(calls[1]?.kind).toBe('move')
    if (calls[0]?.kind === 'move' && calls[1]?.kind === 'move') {
      const pointerIds = [calls[0].samples[0]?.pointerId, calls[1].samples[0]?.pointerId]
      expect(pointerIds.sort()).toEqual([1, 2])
    }
  })

  it('discardPointer drops queued samples for that pointer only', () => {
    const calls: NormalizedInputEvent[] = []
    const batcher = new RAFBatcher(e => calls.push(e))
    batcher.push({ kind: 'move', samples: [sample(1, 0, 0), sample(2, 10, 0)] })
    batcher.discardPointer(1)
    vi.advanceTimersByTime(20)
    expect(calls).toHaveLength(1)
    if (calls[0]?.kind === 'move') {
      expect(calls[0].samples.every(s => s.pointerId === 2)).toBe(true)
    }
  })

  it('caps per-pointer bucket size and records drops', () => {
    const calls: NormalizedInputEvent[] = []
    const batcher = new RAFBatcher(e => calls.push(e), { maxBucketSize: 3 })
    for (let t = 0; t < 10; t++) batcher.push({ kind: 'move', samples: [sample(1, t, t)] })
    expect(batcher.droppedCount()).toBe(7)
    vi.advanceTimersByTime(20)
    expect(calls).toHaveLength(1)
    if (calls[0]?.kind === 'move') {
      expect(calls[0].samples).toHaveLength(3)
      // newest samples should survive
      expect(calls[0].samples[calls[0].samples.length - 1]?.x).toBe(9)
    }
  })
})
