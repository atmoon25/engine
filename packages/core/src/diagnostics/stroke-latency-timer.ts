/**
 * Measures time from pointer-event timestamp to first stamp render for each
 * stroke. Rolling window — caps memory even under long sessions.
 */
export type StrokeLatencyStats = {
  readonly lastLatencyMs: number
  readonly averageMs: number
  readonly p95Ms: number
  readonly sampledStrokes: number
  readonly worstMs: number
}

const WINDOW = 64

export class StrokeLatencyTimer {
  private readonly samples = new Float32Array(WINDOW)
  private cursor = 0
  private filled = 0
  private last = 0
  private worst = 0

  record(latencyMs: number): void {
    if (!Number.isFinite(latencyMs) || latencyMs < 0) return
    this.last = latencyMs
    this.samples[this.cursor] = latencyMs
    this.cursor = (this.cursor + 1) % WINDOW
    if (this.filled < WINDOW) this.filled++
    if (latencyMs > this.worst) this.worst = latencyMs
  }

  reset(): void {
    this.samples.fill(0)
    this.cursor = 0
    this.filled = 0
    this.last = 0
    this.worst = 0
  }

  stats(): StrokeLatencyStats {
    if (this.filled === 0) {
      return { lastLatencyMs: 0, averageMs: 0, p95Ms: 0, sampledStrokes: 0, worstMs: 0 }
    }
    let sum = 0
    for (let i = 0; i < this.filled; i++) sum += this.samples[i] ?? 0
    const average = sum / this.filled
    const sorted = Array.from(this.samples.subarray(0, this.filled)).sort((a, b) => a - b)
    const idx = Math.min(this.filled - 1, Math.floor(this.filled * 0.95))
    const p95 = sorted[idx] ?? 0
    return {
      lastLatencyMs: this.last,
      averageMs: average,
      p95Ms: p95,
      sampledStrokes: this.filled,
      worstMs: this.worst,
    }
  }
}
