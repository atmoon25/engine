import type { AffineMatrix, ViewportTransform } from '@drawtopia/engine-core'

type ClientPointer = { clientX: number; clientY: number }

const apply = (m: AffineMatrix, x: number, y: number): { x: number; y: number } => ({
  x: m.a * x + m.c * y + m.tx,
  y: m.b * x + m.d * y + m.ty,
})

export class CoordinateMapper {
  private rect = { left: 0, top: 0, width: 1, height: 1 }
  private inverse: AffineMatrix = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.recomputeRect()
  }

  recomputeRect(): void {
    const r = this.canvas.getBoundingClientRect()
    this.rect = { left: r.left, top: r.top, width: r.width, height: r.height }
  }

  update(transform: ViewportTransform): void {
    this.inverse = transform.inverse
  }

  /**
   * Convert a PointerEvent (or anything with clientX/clientY) to document
   * space. Inputs are CSS pixels — the viewport transform itself is built
   * from a CSS-pixel viewport size (CanvasResizeObserver passes
   * contentRect.width/height), so the inverse expects CSS pixels too. The
   * renderer applies devicePixelRatio internally when sizing the backbuffer.
   */
  toDocument(event: ClientPointer): { x: number; y: number } {
    const cssX = event.clientX - this.rect.left
    const cssY = event.clientY - this.rect.top
    return apply(this.inverse, cssX, cssY)
  }
}
