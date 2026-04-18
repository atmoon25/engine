import { describe, it, expect } from 'vitest'
import { createBubbleSpawnerHook } from '../../src/fx/hooks/bubble-spawner.js'
import { createFxManager } from '../../src/fx/manager.js'
import type { FxStrokeEvent } from '../../src/fx/types.js'
import { strokeId } from '../../src/types/ids.js'

// Deterministic rng that always returns 0 — guarantees spawn for any rate > 0.
const zeroRng = (): number => 0

const evt = (overrides: Partial<FxStrokeEvent> = {}): FxStrokeEvent => ({
  kind: 'move',
  strokeId: strokeId('s'),
  brushId: 'b',
  color: { r: 0.2, g: 0.4, b: 1, a: 1 },
  points: [
    { x: 10, y: 20, pressure: 0.5, timestamp: 0 },
    { x: 15, y: 22, pressure: 0.5, timestamp: 1 },
  ],
  timestamp: 1,
  ...overrides,
})

describe('bubble spawner hook', () => {
  it('spawns bubbles on stroke events (per spawnRate)', () => {
    const fx = createFxManager({ deferEvents: false })
    const hook = createBubbleSpawnerHook({ spawnRate: 1, random: zeroRng })
    fx.register(hook)
    expect(hook.getActiveCount()).toBe(0)
    fx.emitStrokeEvent(evt())
    expect(hook.getActiveCount()).toBe(2)
  })

  it('tick advances bubble position upward', () => {
    const fx = createFxManager({ deferEvents: false })
    const hook = createBubbleSpawnerHook({ spawnRate: 1, random: zeroRng, riseSpeed: 100 })
    fx.register(hook)
    fx.emitStrokeEvent(evt({ points: [{ x: 0, y: 100, pressure: 0.5, timestamp: 0 }] }))
    const before = hook.getBubbles()[0]!
    const beforeY = before.y
    fx.tick(0.1)
    const after = hook.getBubbles()[0]!
    expect(after.y).toBeLessThan(beforeY)
  })

  it('removes expired bubbles', () => {
    const fx = createFxManager({ deferEvents: false })
    const hook = createBubbleSpawnerHook({ spawnRate: 1, random: zeroRng, life: 1 })
    fx.register(hook)
    fx.emitStrokeEvent(evt({ points: [{ x: 0, y: 0, pressure: 1, timestamp: 0 }] }))
    expect(hook.getActiveCount()).toBe(1)
    fx.tick(2) // past the life
    expect(hook.getActiveCount()).toBe(0)
  })

  it('respects maxBubbles cap', () => {
    const fx = createFxManager({ deferEvents: false })
    const hook = createBubbleSpawnerHook({ spawnRate: 1, random: zeroRng, maxBubbles: 3 })
    fx.register(hook)
    const manyPoints = Array.from({ length: 10 }, (_, i) => ({
      x: i, y: 0, pressure: 1, timestamp: i,
    }))
    fx.emitStrokeEvent(evt({ points: manyPoints }))
    expect(hook.getActiveCount()).toBe(3)
  })

  it('ignores cancel events (no spawning)', () => {
    const fx = createFxManager({ deferEvents: false })
    const hook = createBubbleSpawnerHook({ spawnRate: 1, random: zeroRng })
    fx.register(hook)
    fx.emitStrokeEvent(evt({ kind: 'cancel', points: [] }))
    expect(hook.getActiveCount()).toBe(0)
  })

  it('colors bubble with event color', () => {
    const fx = createFxManager({ deferEvents: false })
    const hook = createBubbleSpawnerHook({ spawnRate: 1, random: zeroRng })
    fx.register(hook)
    fx.emitStrokeEvent(evt({
      color: { r: 1, g: 0, b: 0.5, a: 1 },
      points: [{ x: 0, y: 0, pressure: 1, timestamp: 0 }],
    }))
    const b = hook.getBubbles()[0]!
    expect(b.r).toBe(1)
    expect(b.g).toBe(0)
    expect(b.b).toBe(0.5)
  })

  it('clear() empties active bubbles', () => {
    const fx = createFxManager({ deferEvents: false })
    const hook = createBubbleSpawnerHook({ spawnRate: 1, random: zeroRng })
    fx.register(hook)
    fx.emitStrokeEvent(evt())
    expect(hook.getActiveCount()).toBeGreaterThan(0)
    hook.clear()
    expect(hook.getActiveCount()).toBe(0)
  })
})
