import type { CameraIntent } from '@drawtopia/engine-core'

type Pointer = { id: number; x: number; y: number }

export type TwoFingerEmit = (intent: CameraIntent) => void

export class TwoFingerGesture {
  private readonly active = new Map<number, Pointer>()
  private lastCenter: { x: number; y: number } | null = null
  private lastDistance: number | null = null
  private lastAngle: number | null = null

  constructor(private readonly emit: TwoFingerEmit) {}

  pointerDown(id: number, x: number, y: number): void {
    this.active.set(id, { id, x, y })
    if (this.active.size === 2) {
      const [a, b] = Array.from(this.active.values())
      if (!a || !b) return
      this.lastCenter = midpoint(a, b)
      this.lastDistance = dist(a, b)
      this.lastAngle = Math.atan2(b.y - a.y, b.x - a.x)
    }
  }

  pointerMove(id: number, x: number, y: number): void {
    const existing = this.active.get(id)
    if (!existing) return
    existing.x = x; existing.y = y
    if (this.active.size !== 2) return
    const [a, b] = Array.from(this.active.values())
    if (!a || !b) return
    const center = midpoint(a, b)
    const distance = dist(a, b)
    const angle = Math.atan2(b.y - a.y, b.x - a.x)
    if (this.lastCenter) {
      const dx = center.x - this.lastCenter.x
      const dy = center.y - this.lastCenter.y
      if (dx !== 0 || dy !== 0) this.emit({ kind: 'pan_by', dx, dy })
    }
    if (this.lastDistance && distance > 0) {
      const factor = distance / this.lastDistance
      if (Math.abs(factor - 1) > 1e-4) {
        this.emit({ kind: 'zoom_by', factor, origin: { x: center.x, y: center.y } })
      }
    }
    if (this.lastAngle !== null) {
      const delta = normalizeAngle(angle - this.lastAngle)
      if (Math.abs(delta) > 1e-4) {
        this.emit({ kind: 'rotate_by', delta, origin: { x: center.x, y: center.y } })
      }
    }
    this.lastCenter = center
    this.lastDistance = distance
    this.lastAngle = angle
  }

  pointerUp(id: number): void {
    this.active.delete(id)
    if (this.active.size < 2) {
      this.lastCenter = null
      this.lastDistance = null
      this.lastAngle = null
    }
  }

  reset(): void {
    this.active.clear()
    this.lastCenter = null
    this.lastDistance = null
    this.lastAngle = null
  }

  activeCount(): number { return this.active.size }
}

const midpoint = (a: Pointer, b: Pointer) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const dist = (a: Pointer, b: Pointer) => Math.hypot(b.x - a.x, b.y - a.y)
const normalizeAngle = (a: number) => {
  let n = a
  while (n > Math.PI) n -= Math.PI * 2
  while (n < -Math.PI) n += Math.PI * 2
  return n
}
