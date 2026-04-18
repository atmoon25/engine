import type { FxContext, FxHook, FxStrokeEvent } from '../types.js'

export type Bubble = {
  x: number
  y: number
  radius: number
  /** Upward velocity in document units / second. */
  vy: number
  /** Horizontal drift velocity. */
  vx: number
  /** 0..1 — fades out as it reaches 1. */
  age: number
  /** Total lifetime in seconds. */
  life: number
  /** Bubble color tint (matches paint color by default). */
  r: number
  g: number
  b: number
}

export type BubbleSpawnerOptions = {
  /** Mean bubble radius in document units. Default 6. */
  readonly radius?: number
  /** Per-stroke-point spawn probability. Default 0.35. */
  readonly spawnRate?: number
  /** Max concurrent bubbles. Default 200. */
  readonly maxBubbles?: number
  /** Upward speed in doc units/sec. Default 60. */
  readonly riseSpeed?: number
  /** Bubble life in seconds. Default 3. */
  readonly life?: number
  /** Deterministic rng for tests. Defaults to Math.random. */
  readonly random?: () => number
}

export interface BubbleSpawnerHook extends FxHook {
  readonly id: 'bubble-spawner'
  getBubbles(): readonly Bubble[]
  getActiveCount(): number
  clear(): void
}

export const createBubbleSpawnerHook = (
  options: BubbleSpawnerOptions = {},
): BubbleSpawnerHook => {
  const radius = options.radius ?? 6
  const spawnRate = options.spawnRate ?? 0.35
  const maxBubbles = options.maxBubbles ?? 200
  const riseSpeed = options.riseSpeed ?? 60
  const life = options.life ?? 3
  const rng = options.random ?? Math.random

  const bubbles: Bubble[] = []

  const spawnAt = (event: FxStrokeEvent, x: number, y: number): void => {
    if (bubbles.length >= maxBubbles) return
    const jitter = (rng() - 0.5) * radius * 2
    bubbles.push({
      x: x + jitter,
      y: y + jitter * 0.4,
      radius: radius * (0.6 + rng() * 0.8),
      vy: -(riseSpeed * (0.7 + rng() * 0.6)),
      vx: (rng() - 0.5) * 10,
      age: 0,
      life: life * (0.7 + rng() * 0.6),
      r: event.color.r,
      g: event.color.g,
      b: event.color.b,
    })
  }

  return {
    id: 'bubble-spawner',
    onStrokeEvent(event: FxStrokeEvent, ctx: FxContext): void {
      if (event.kind === 'cancel') return
      for (const p of event.points) {
        if (rng() < spawnRate) spawnAt(event, p.x, p.y)
      }
      if (event.points.length > 0) ctx.scheduleFxRender()
    },
    tick(dt: number, ctx: FxContext): void {
      if (bubbles.length === 0) return
      let write = 0
      for (let i = 0; i < bubbles.length; i++) {
        const b = bubbles[i]!
        b.age += dt
        if (b.age >= b.life) continue
        b.y += b.vy * dt
        b.x += b.vx * dt
        // Slight horizontal sway.
        b.vx += (rng() - 0.5) * 20 * dt
        bubbles[write++] = b
      }
      bubbles.length = write
      ctx.scheduleFxRender()
    },
    getBubbles(): readonly Bubble[] { return bubbles },
    getActiveCount(): number { return bubbles.length },
    clear(): void { bubbles.length = 0 },
    dispose(): void { bubbles.length = 0 },
  }
}
