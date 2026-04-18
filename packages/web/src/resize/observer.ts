export type ResizeCallback = (info: { width: number; height: number; dpr: number }) => void

export class CanvasResizeObserver {
  private observer: ResizeObserver | null = null

  constructor(private readonly target: HTMLElement, private readonly callback: ResizeCallback) {
    if (typeof ResizeObserver === 'undefined') return
    this.observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const dpr = (globalThis as { devicePixelRatio?: number }).devicePixelRatio ?? 1
        const cr = entry.contentRect
        callback({ width: cr.width, height: cr.height, dpr })
      }
    })
    this.observer.observe(target)
    // Emit an initial measurement.
    queueMicrotask(() => {
      const r = target.getBoundingClientRect()
      const dpr = (globalThis as { devicePixelRatio?: number }).devicePixelRatio ?? 1
      callback({ width: r.width, height: r.height, dpr })
    })
  }

  dispose(): void {
    this.observer?.disconnect()
    this.observer = null
  }
}
