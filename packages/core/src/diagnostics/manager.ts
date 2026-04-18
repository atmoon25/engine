import { FrameTimer, type FrameTimerStats } from './frame-timer.js'
import { StrokeLatencyTimer, type StrokeLatencyStats } from './stroke-latency-timer.js'
import { MemoryUsageTracker, type MemoryUsageSnapshot } from './memory-usage-tracker.js'

export type DiagnosticsEventName =
  | 'frame'
  | 'stroke_latency'
  | 'memory'
  | 'degradation'
  | 'enabled'
  | 'disabled'

export type DegradationEventPayload = {
  readonly active: boolean
  readonly reason: 'slow_frames' | 'recovered'
  readonly averageFrameMs: number
}

export type DiagnosticsSnapshot = {
  readonly frame: FrameTimerStats
  readonly strokeLatency: StrokeLatencyStats
  readonly memory: MemoryUsageSnapshot
  readonly enabled: boolean
}

type Listener = (payload: unknown) => void

/**
 * Opt-in diagnostics hub. Enabled state is a boolean gate: every record/emit
 * call no-ops when disabled, keeping hot paths free of allocations and event
 * plumbing. Hosts flip the gate via `engine.getDiagnostics().setEnabled(true)`.
 */
export class DiagnosticsManager {
  readonly frameTimer = new FrameTimer()
  readonly strokeLatency = new StrokeLatencyTimer()
  readonly memory = new MemoryUsageTracker()

  private enabled = false
  private readonly listeners = new Map<DiagnosticsEventName, Set<Listener>>()

  isEnabled(): boolean { return this.enabled }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return
    this.enabled = enabled
    if (!enabled) {
      this.frameTimer.reset()
      this.strokeLatency.reset()
      this.memory.reset()
      this.emit('disabled', null)
    } else {
      this.emit('enabled', null)
    }
  }

  recordFrame(deltaMs: number): void {
    if (!this.enabled) return
    this.frameTimer.record(deltaMs)
    this.emit('frame', this.frameTimer.stats())
  }

  recordStrokeLatency(latencyMs: number): void {
    if (!this.enabled) return
    this.strokeLatency.record(latencyMs)
    this.emit('stroke_latency', this.strokeLatency.stats())
  }

  recordMemorySnapshot(): void {
    if (!this.enabled) return
    this.emit('memory', this.memory.snapshot())
  }

  emitDegradation(payload: DegradationEventPayload): void {
    if (!this.enabled) return
    this.emit('degradation', payload)
  }

  on(event: DiagnosticsEventName, listener: Listener): () => void {
    let set = this.listeners.get(event)
    if (!set) { set = new Set(); this.listeners.set(event, set) }
    set.add(listener)
    return () => { set!.delete(listener) }
  }

  snapshot(): DiagnosticsSnapshot {
    return {
      frame: this.frameTimer.stats(),
      strokeLatency: this.strokeLatency.stats(),
      memory: this.memory.snapshot(),
      enabled: this.enabled,
    }
  }

  dispose(): void {
    this.listeners.clear()
    this.enabled = false
  }

  private emit(event: DiagnosticsEventName, payload: unknown): void {
    const set = this.listeners.get(event)
    if (!set) return
    for (const listener of set) listener(payload)
  }
}
