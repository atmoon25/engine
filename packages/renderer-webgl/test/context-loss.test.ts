import { describe, it, expect } from 'vitest'
import { attachLossHandlers } from '../src/gl/context.js'

/**
 * Phase 2 — validates the canvas-level context loss plumbing. The renderer
 * factory itself requires a real WebGL2 context (unavailable in node), so we
 * verify the handler surface in isolation: subscribers receive both lost and
 * restored events and dispose cleanly.
 */

type FakeListener = (e: Event) => void

const makeFakeCanvas = (): {
  canvas: HTMLCanvasElement
  fireLost: () => void
  fireRestored: () => void
  getListenerCount: () => number
} => {
  const listeners = new Map<string, FakeListener>()
  const canvas = {
    addEventListener: (type: string, handler: FakeListener): void => {
      listeners.set(type, handler)
    },
    removeEventListener: (type: string): void => {
      listeners.delete(type)
    },
  } as unknown as HTMLCanvasElement
  return {
    canvas,
    fireLost: () => {
      const fn = listeners.get('webglcontextlost')
      if (fn) fn(new Event('webglcontextlost'))
    },
    fireRestored: () => {
      const fn = listeners.get('webglcontextrestored')
      if (fn) fn(new Event('webglcontextrestored'))
    },
    getListenerCount: () => listeners.size,
  }
}

describe('attachLossHandlers — Phase 2 context loss', () => {
  it('notifies every lost subscriber when the canvas fires webglcontextlost', () => {
    const { canvas, fireLost } = makeFakeCanvas()
    const handlers = attachLossHandlers(canvas)
    const calls: string[] = []
    handlers.onLost(() => calls.push('A'))
    handlers.onLost(() => calls.push('B'))
    fireLost()
    expect(calls).toEqual(['A', 'B'])
  })

  it('notifies every restored subscriber when the canvas fires webglcontextrestored', () => {
    const { canvas, fireRestored } = makeFakeCanvas()
    const handlers = attachLossHandlers(canvas)
    const calls: string[] = []
    handlers.onRestored(() => calls.push('X'))
    fireRestored()
    expect(calls).toEqual(['X'])
  })

  it('unsubscribes when the caller invokes the returned disposer', () => {
    const { canvas, fireLost } = makeFakeCanvas()
    const handlers = attachLossHandlers(canvas)
    let count = 0
    const unsub = handlers.onLost(() => count++)
    fireLost()
    unsub()
    fireLost()
    expect(count).toBe(1)
  })

  it('dispose removes listeners from the canvas', () => {
    const { canvas, getListenerCount } = makeFakeCanvas()
    const handlers = attachLossHandlers(canvas)
    expect(getListenerCount()).toBe(2)
    handlers.dispose()
    expect(getListenerCount()).toBe(0)
  })

  it('fires lost then restored in canonical order', () => {
    const { canvas, fireLost, fireRestored } = makeFakeCanvas()
    const handlers = attachLossHandlers(canvas)
    const sequence: string[] = []
    handlers.onLost(() => sequence.push('lost'))
    handlers.onRestored(() => sequence.push('restored'))
    fireLost()
    fireRestored()
    expect(sequence).toEqual(['lost', 'restored'])
  })
})
