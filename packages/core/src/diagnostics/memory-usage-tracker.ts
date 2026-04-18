/**
 * Accounting for GPU-backed resources so hosts can surface approximate memory
 * pressure without poking into the renderer directly. Updated by the engine on
 * every layer/stroke/texture event when diagnostics are enabled.
 */
export type MemoryUsageSnapshot = {
  readonly layerTextureBytes: number
  readonly activeStrokeBytes: number
  readonly scratchPoolBytes: number
  readonly brushTextureBytes: number
  readonly historyBytes: number
  readonly totalBytes: number
  readonly layerCount: number
  readonly scratchSlotCount: number
  readonly brushTextureCount: number
}

export class MemoryUsageTracker {
  private layerBytes = 0
  private activeBytes = 0
  private scratchBytes = 0
  private brushBytes = 0
  private historyBytes = 0
  private layerCount = 0
  private scratchSlots = 0
  private brushTextures = 0

  setLayers(totalBytes: number, count: number): void {
    this.layerBytes = Math.max(0, totalBytes)
    this.layerCount = Math.max(0, count)
  }

  setActiveStroke(bytes: number): void {
    this.activeBytes = Math.max(0, bytes)
  }

  setScratchPool(bytes: number, slots: number): void {
    this.scratchBytes = Math.max(0, bytes)
    this.scratchSlots = Math.max(0, slots)
  }

  setBrushTextures(bytes: number, count: number): void {
    this.brushBytes = Math.max(0, bytes)
    this.brushTextures = Math.max(0, count)
  }

  setHistory(bytes: number): void {
    this.historyBytes = Math.max(0, bytes)
  }

  reset(): void {
    this.layerBytes = 0
    this.activeBytes = 0
    this.scratchBytes = 0
    this.brushBytes = 0
    this.historyBytes = 0
    this.layerCount = 0
    this.scratchSlots = 0
    this.brushTextures = 0
  }

  snapshot(): MemoryUsageSnapshot {
    const total = this.layerBytes + this.activeBytes + this.scratchBytes
      + this.brushBytes + this.historyBytes
    return {
      layerTextureBytes: this.layerBytes,
      activeStrokeBytes: this.activeBytes,
      scratchPoolBytes: this.scratchBytes,
      brushTextureBytes: this.brushBytes,
      historyBytes: this.historyBytes,
      totalBytes: total,
      layerCount: this.layerCount,
      scratchSlotCount: this.scratchSlots,
      brushTextureCount: this.brushTextures,
    }
  }
}
