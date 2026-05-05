import type { CameraIntent } from '@drawtopia/engine-core'

type Pointer = { id: number; x: number; y: number }

/** Emit type for camera intents from two-finger gestures. */
export type TwoFingerEmit = (intent: CameraIntent) => void

/**
 * Two-finger gesture recognizer supporting pan, pinch-zoom, and twist rotation.
 *
 * Gesture thresholds prevent accidental activation:
 *   PAN_THRESHOLD_PX        = 2px  — minimum midpoint movement
 *   PINCH_ZOOM_THRESHOLD    = 0.015 (1.5%) — minimum scale change
 *   ROTATION_THRESHOLD_RAD = π/90 (2°)  — minimum rotation angle
 *
 * Once a gesture axis crosses its threshold, it remains active for the
 * remainder of the pointer session (so slow fine-grained adjustments work).
 */
export class TwoFingerGesture {
  private readonly active = new Map<number, Pointer>()
  private lastCenter: { x: number; y: number } | null = null
  private lastDistance: number | null = null
  private lastAngle: number | null = null

  // Per-session gesture activation state — once an axis crosses its
  // threshold it stays active so slow fine movements keep working.
  private panActive = false
  private zoomActive = false
  private rotateActive = false

  constructor(private readonly emit: TwoFingerEmit) {}

  // Gesture thresholds
  private static readonly PAN_THRESHOLD_PX = 2
  private static readonly PINCH_ZOOM_THRESHOLD = 0.015   // 1.5% scale change
  private static readonly ROTATION_THRESHOLD_RAD = Math.PI / 90 // 2 degrees

  pointerDown(id: number, x: number, y: number): void {
    this.active.set(id, { id, x, y })
    if (this.active.size === 2) {
      const [a, b] = Array.from(this.active.values())
      if (!a || !b) return
      this.lastCenter = midpoint(a, b)
      this.lastDistance = dist(a, b)
      this.lastAngle = Math.atan2(b.y - a.y, b.x - a.x)
      // Reset activation state for each new 2-finger session
      this.panActive = false
      this.zoomActive = false
      this.rotateActive = false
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
      const panDist = Math.hypot(dx, dy)
      // Activate pan only once midpoint moves beyond threshold
      if (!this.panActive && panDist >= TwoFingerGesture.PAN_THRESHOLD_PX) {
        this.panActive = true
      }
      if (this.panActive && (dx !== 0 || dy !== 0)) {
        this.emit({ kind: 'pan_by', dx, dy })
      }
    }

    if (this.lastDistance !== null && distance > 0) {
      const factor = distance / this.lastDistance
      // Activate zoom only once scale change exceeds threshold
      if (!this.zoomActive && Math.abs(factor - 1) >= TwoFingerGesture.PINCH_ZOOM_THRESHOLD) {
        this.zoomActive = true
      }
      if (this.zoomActive && Math.abs(factor - 1) > 1e-4) {
        this.emit({ kind: 'zoom_by', factor, origin: { x: center.x, y: center.y } })
      }
    }

    if (this.lastAngle !== null) {
      const delta = normalizeAngle(angle - this.lastAngle)
      // Activate rotation only once angle change exceeds threshold
      if (!this.rotateActive && Math.abs(delta) >= TwoFingerGesture.ROTATION_THRESHOLD_RAD) {
        this.rotateActive = true
      }
      if (this.rotateActive && Math.abs(delta) > 1e-4) {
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
      this.panActive = false
      this.zoomActive = false
      this.rotateActive = false
    }
  }

  reset(): void {
    this.active.clear()
    this.lastCenter = null
    this.lastDistance = null
    this.lastAngle = null
    this.panActive = false
    this.zoomActive = false
    this.rotateActive = false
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
