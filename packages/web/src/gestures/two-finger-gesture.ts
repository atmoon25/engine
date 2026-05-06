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

  // Session-start baselines for threshold accumulation (not reset until gesture ends).
  private startCenter: { x: number; y: number } | null = null
  private startDistance: number | null = null
  private startAngle: number | null = null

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
      const center = midpoint(a, b)
      const distance = dist(a, b)
      const angle = Math.atan2(b.y - a.y, b.x - a.x)

      // Set session baselines + last-known for incremental emission
      this.startCenter = center
      this.startDistance = distance
      this.startAngle = angle
      this.lastCenter = center
      this.lastDistance = distance
      this.lastAngle = angle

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

    // PAN: threshold against session start, emit incremental from last frame
    if (this.startCenter) {
      const totalDx = center.x - this.startCenter.x
      const totalDy = center.y - this.startCenter.y
      const totalPanDist = Math.hypot(totalDx, totalDy)
      // Activate once total movement from session start crosses threshold
      if (!this.panActive && totalPanDist >= TwoFingerGesture.PAN_THRESHOLD_PX) {
        this.panActive = true
      }
      if (this.panActive && this.lastCenter && (center.x !== this.lastCenter.x || center.y !== this.lastCenter.y)) {
        this.emit({ kind: 'pan_by', dx: center.x - this.lastCenter.x, dy: center.y - this.lastCenter.y })
      }
    }

    // ZOOM: threshold against session start, emit incremental from last frame
    if (this.startDistance !== null && distance > 0 && this.lastDistance !== null) {
      const totalFactor = distance / this.startDistance
      if (!this.zoomActive && Math.abs(totalFactor - 1) >= TwoFingerGesture.PINCH_ZOOM_THRESHOLD) {
        this.zoomActive = true
      }
      const frameFactor = distance / this.lastDistance
      if (this.zoomActive && Math.abs(frameFactor - 1) > 1e-4) {
        this.emit({ kind: 'zoom_by', factor: frameFactor, origin: { x: center.x, y: center.y } })
      }
    }

    // ROTATION: threshold against session start, emit incremental from last frame
    if (this.startAngle !== null && this.lastAngle !== null) {
      const totalDelta = normalizeAngle(angle - this.startAngle)
      if (!this.rotateActive && Math.abs(totalDelta) >= TwoFingerGesture.ROTATION_THRESHOLD_RAD) {
        this.rotateActive = true
      }
      const frameDelta = normalizeAngle(angle - this.lastAngle)
      if (this.rotateActive && Math.abs(frameDelta) > 1e-4) {
        this.emit({ kind: 'rotate_by', delta: frameDelta, origin: { x: center.x, y: center.y } })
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
      this.startCenter = null
      this.startDistance = null
      this.startAngle = null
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
    this.startCenter = null
    this.startDistance = null
    this.startAngle = null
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
