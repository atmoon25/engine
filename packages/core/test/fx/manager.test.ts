import { describe, it, expect, vi } from 'vitest'
import { createFxManager } from '../../src/fx/manager.js'
import type { FxHook, FxStrokeEvent } from '../../src/fx/types.js'
import { strokeId } from '../../src/types/ids.js'

const buildEvent = (overrides: Partial<FxStrokeEvent> = {}): FxStrokeEvent => ({
  kind: 'begin',
  strokeId: strokeId('s1'),
  brushId: 'b',
  color: { r: 0, g: 0, b: 0, a: 1 },
  points: [{ x: 10, y: 10, pressure: 0.5, timestamp: 1 }],
  timestamp: 1,
  ...overrides,
})

describe('fx manager', () => {
  it('register / unregister / list', () => {
    const fx = createFxManager({ deferEvents: false })
    const hook: FxHook = { id: 'h1', onStrokeEvent: () => {} }
    const unregister = fx.register(hook)
    expect(fx.list()).toHaveLength(1)
    expect(fx.get('h1')).toBe(hook)
    unregister()
    expect(fx.list()).toHaveLength(0)
    expect(fx.get('h1')).toBeNull()
  })

  it('replaces hook on re-registration with same id and disposes previous', () => {
    const fx = createFxManager({ deferEvents: false })
    const dispose1 = vi.fn()
    fx.register({ id: 'h', dispose: dispose1 })
    fx.register({ id: 'h' })
    expect(dispose1).toHaveBeenCalledTimes(1)
  })

  it('emitStrokeEvent dispatches to all hooks', () => {
    const fx = createFxManager({ deferEvents: false })
    const seen: FxStrokeEvent[] = []
    fx.register({ id: 'h1', onStrokeEvent: e => { seen.push(e) } })
    fx.register({ id: 'h2', onStrokeEvent: e => { seen.push(e) } })
    fx.emitStrokeEvent(buildEvent())
    expect(seen).toHaveLength(2)
  })

  it('setEnabled(false) suppresses dispatch without removing hooks', () => {
    const fx = createFxManager({ deferEvents: false })
    const fn = vi.fn()
    fx.register({ id: 'h', onStrokeEvent: fn })
    fx.setEnabled(false)
    fx.emitStrokeEvent(buildEvent())
    expect(fn).not.toHaveBeenCalled()
    fx.setEnabled(true)
    fx.emitStrokeEvent(buildEvent())
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('defers events to microtask by default (paint never waits)', async () => {
    const fx = createFxManager() // deferEvents: true by default
    const fn = vi.fn()
    fx.register({ id: 'h', onStrokeEvent: fn })
    fx.emitStrokeEvent(buildEvent())
    // Synchronously, the hook has NOT been called yet.
    expect(fn).not.toHaveBeenCalled()
    await new Promise(resolve => queueMicrotask(() => resolve(undefined)))
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('tick calls hook.tick with dt', () => {
    const fx = createFxManager({ deferEvents: false })
    const ticks: number[] = []
    fx.register({ id: 'h', tick: dt => { ticks.push(dt) } })
    fx.tick(0.016)
    fx.tick(0.02)
    expect(ticks).toEqual([0.016, 0.02])
  })

  it('errors in hook.onStrokeEvent never propagate (paint never crashes)', () => {
    const fx = createFxManager({ deferEvents: false })
    fx.register({ id: 'bad', onStrokeEvent: () => { throw new Error('boom') } })
    const goodFn = vi.fn()
    fx.register({ id: 'good', onStrokeEvent: goodFn })
    expect(() => fx.emitStrokeEvent(buildEvent())).not.toThrow()
    // The good hook still gets called.
    expect(goodFn).toHaveBeenCalledTimes(1)
  })

  it('errors in hook.tick never propagate', () => {
    const fx = createFxManager({ deferEvents: false })
    fx.register({ id: 'bad', tick: () => { throw new Error('boom') } })
    expect(() => fx.tick(0.016)).not.toThrow()
  })

  it('invokes scheduleFxRender via onFxRenderRequested', () => {
    const onRender = vi.fn()
    const fx = createFxManager({ deferEvents: false, onFxRenderRequested: onRender })
    fx.register({
      id: 'h',
      onStrokeEvent: (_e, ctx) => { ctx.scheduleFxRender() },
    })
    fx.emitStrokeEvent(buildEvent())
    expect(onRender).toHaveBeenCalled()
  })

  it('dispose disposes all hooks', () => {
    const fx = createFxManager({ deferEvents: false })
    const d1 = vi.fn(); const d2 = vi.fn()
    fx.register({ id: 'a', dispose: d1 })
    fx.register({ id: 'b', dispose: d2 })
    fx.dispose()
    expect(d1).toHaveBeenCalledTimes(1)
    expect(d2).toHaveBeenCalledTimes(1)
    expect(fx.list()).toHaveLength(0)
  })

  it('exposes assets via ctx', async () => {
    const fx = createFxManager({ deferEvents: false })
    let gotAsset: unknown
    fx.register({
      id: 'h',
      onStrokeEvent: (_e, ctx) => {
        void ctx.assets.load('tex', () => Promise.resolve({ pixels: new Uint8Array([1, 2, 3]) }))
          .then(a => { gotAsset = a })
      },
    })
    fx.emitStrokeEvent(buildEvent())
    await new Promise(r => setTimeout(r, 0))
    expect(gotAsset).toMatchObject({ pixels: expect.any(Uint8Array) })
  })
})
