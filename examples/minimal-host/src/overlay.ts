/**
 * Document-frame overlay — positions a DOM element to match the engine's
 * document rectangle using shared presentation geometry.
 */
import type { DrawingEngine } from '@drawtopia/engine-core'
import { buildDocumentPresentation } from '@drawtopia/engine-web'

export function wireDocumentFrameOverlay(args: {
  engine: DrawingEngine
  frame: HTMLElement
}): { dispose(): void } {
  const { engine, frame } = args

  function update(): void {
    const vp = engine.getViewport()
    const snapshot = engine.getSnapshot()
    if (!snapshot) return

    const presentation = buildDocumentPresentation(vp)
    const m = presentation.matrix
    const size = snapshot.size

    frame.style.left = '0px'
    frame.style.top = '0px'
    frame.style.transformOrigin = '0 0'
    frame.style.width = `${size.width}px`
    frame.style.height = `${size.height}px`
    frame.style.transform = `matrix(${m.a}, ${m.b}, ${m.c}, ${m.d}, ${m.tx}, ${m.ty})`
  }

  const off = engine.on('viewport_changed', update)
  update()

  return {
    dispose() {
      off()
    },
  }
}
