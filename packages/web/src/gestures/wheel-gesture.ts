import type { CameraIntent } from '@drawtopia/engine-core'

export type WheelEmit = (intent: CameraIntent) => void

export class WheelGesture {
  constructor(private readonly emit: WheelEmit) {}

  /**
   * Translate a wheel event into a camera intent. ctrl/meta wheel zooms;
   * otherwise pans with shift switching axes.
   */
  handle(event: WheelEvent, screenOrigin: { x: number; y: number }): void {
    if (event.ctrlKey || event.metaKey) {
      const factor = Math.exp(-event.deltaY * 0.0025)
      this.emit({ kind: 'zoom_by', factor, origin: screenOrigin })
      return
    }
    let dx = -event.deltaX
    let dy = -event.deltaY
    if (event.shiftKey) {
      const tmp = dx; dx = dy; dy = tmp
    }
    this.emit({ kind: 'pan_by', dx, dy })
  }
}
