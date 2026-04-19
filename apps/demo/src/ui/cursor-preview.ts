import type { BrushDefinition, DrawingEngine } from '@drawtopia/engine-core'

/**
 * Floating ring that follows the mouse over the canvas, sized to the current
 * brush stamp diameter at the current zoom level. Hidden for pen/touch (the
 * device already provides its own contact feedback).
 */
export type CursorPreviewHandles = {
  setBrush: (def: BrushDefinition) => void
  setColor: (rgbaCss: string) => void
  dispose: () => void
}

export const wireCursorPreview = (deps: {
  engine: DrawingEngine
  stage: HTMLCanvasElement
  cursor: HTMLElement
}): CursorPreviewHandles => {
  const { engine, stage, cursor } = deps
  let brushDef: BrushDefinition | null = null
  let cssColor = 'rgba(0,0,0,0.6)'
  let visible = false

  const updateSize = (): void => {
    if (!brushDef) return
    const scale = engine.getViewport().scale
    const sizePx = Math.max(4, brushDef.stamp.size * scale)
    cursor.style.width = `${sizePx}px`
    cursor.style.height = `${sizePx}px`
    cursor.style.borderColor = cssColor
  }

  const onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse') {
      hide()
      return
    }
    const rect = stage.getBoundingClientRect()
    cursor.style.left = `${e.clientX - rect.left}px`
    cursor.style.top = `${e.clientY - rect.top}px`
    if (!visible) {
      cursor.style.display = 'block'
      visible = true
    }
    updateSize()
  }

  const hide = (): void => {
    if (!visible) return
    cursor.style.display = 'none'
    visible = false
  }

  stage.addEventListener('pointermove', onPointerMove)
  stage.addEventListener('pointerleave', hide)
  stage.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse') hide()
  })
  const offViewport = engine.on('viewport_changed', () => {
    if (visible) updateSize()
  })

  return {
    setBrush: def => {
      brushDef = def
      if (visible) updateSize()
    },
    setColor: rgba => {
      cssColor = rgba
      if (visible) updateSize()
    },
    dispose: () => {
      stage.removeEventListener('pointermove', onPointerMove)
      stage.removeEventListener('pointerleave', hide)
      offViewport()
    },
  }
}
