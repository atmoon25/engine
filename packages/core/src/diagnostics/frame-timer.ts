/**
 * Tracks frame render timing in a fixed-size ring buffer so average and p95
 * stay O(1) per sample. Zero-cost when the diagnostics manager is disabled —
 * nothing instantiates this until `engine.getDiagnostics()` is first called.
 */
export type FrameTimerStats = {
  readonly lastFrameMs: number
  readonly averageMs: number
  readonly p95Ms: number
  readonly sampledFrames: number
  readonly longestFrameMs: number
}

const WINDOW = 120

export class FrameTimer {
  private readonly frames = new Float32Array(WINDOW)
  private cursor = 0
  private filled = 0
  private last = 0
  private longest = 0

  record(deltaMs: number): void {
    if (!Number.isFinite(deltaMs) || deltaMs < 0) return
    this.last = deltaMs
    this.frames[this.cursor] = deltaMs
    this.cursor = (this.cursor + 1) % WINDOW
    if (this.filled < WINDOW) this.filled++
    if (deltaMs > this.longest) this.longest = deltaMs
  }

  reset(): void {
    this.frames.fill(0)
    this.cursor = 0
    this.filled = 0
    this.last = 0
    this.longest = 0
  }

  stats(): FrameTimerStats {
    if (this.filled === 0) {
      return { lastFrameMs: 0, averageMs: 0, p95Ms: 0, sampledFrames: 0, longestFrameMs: 0 }
    }
    let sum = 0
    for (let i = 0; i < this.filled; i++) sum += this.frames[i] ?? 0
    const average = sum / this.filled
    // Copy + sort for p95 — the window is small so this is cheap.
    const sorted = Array.from(this.frames.subarray(0, this.filled)).sort((a, b) => a - b)
    const idx = Math.min(this.filled - 1, Math.floor(this.filled * 0.95))
    const p95 = sorted[idx] ?? 0
    return {
      lastFrameMs: this.last,
      averageMs: average,
      p95Ms: p95,
      sampledFrames: this.filled,
      longestFrameMs: this.longest,
    }
  }
}
