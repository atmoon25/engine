import type { DrawingEngine } from '@drawtopia/engine-core'

export const wireKeyboard = (deps: {
  engine: DrawingEngine
  canvas: HTMLCanvasElement
  onUndo?: () => void
  onRedo?: () => void
}): void => {
  const { engine, canvas } = deps
  let spaceDown = false
  let panStart: { clientX: number; clientY: number } | null = null

  window.addEventListener('keydown', e => {
    const meta = e.metaKey || e.ctrlKey
    if (meta && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) (deps.onRedo ?? (() => engine.redo()))()
      else (deps.onUndo ?? (() => engine.undo()))()
      return
    }
    if (e.key === '+' || e.key === '=') {
      const rect = canvas.getBoundingClientRect()
      engine.applyCameraIntent({ kind: 'zoom_by', factor: 1.1, origin: { x: rect.width / 2, y: rect.height / 2 } })
    }
    if (e.key === '-' || e.key === '_') {
      const rect = canvas.getBoundingClientRect()
      engine.applyCameraIntent({ kind: 'zoom_by', factor: 1 / 1.1, origin: { x: rect.width / 2, y: rect.height / 2 } })
    }
    if (e.code === 'Space') {
      spaceDown = true
      canvas.style.cursor = 'grab'
    }
  })
  window.addEventListener('keyup', e => {
    if (e.code === 'Space') {
      spaceDown = false
      panStart = null
      canvas.style.cursor = 'crosshair'
    }
  })

  canvas.addEventListener('pointerdown', e => {
    if (!spaceDown) return
    panStart = { clientX: e.clientX, clientY: e.clientY }
    e.stopImmediatePropagation()
    e.preventDefault()
  }, true)
  canvas.addEventListener('pointermove', e => {
    if (!spaceDown || !panStart) return
    const dx = e.clientX - panStart.clientX
    const dy = e.clientY - panStart.clientY
    panStart = { clientX: e.clientX, clientY: e.clientY }
    engine.applyCameraIntent({ kind: 'pan_by', dx, dy })
    e.stopImmediatePropagation()
  }, true)
  canvas.addEventListener('pointerup', () => { panStart = null }, true)
}
