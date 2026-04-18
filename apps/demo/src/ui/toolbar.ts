import type { BrushDefinition, ColorRGBA, DrawingEngine, ToolMode } from '@drawtopia/engine-core'
import { eraserPreset } from '@drawtopia/engine-core'
import type { BrushWorkbench } from '../brushes/workbench.js'

export type ToolbarHandles = {
  getColor: () => ColorRGBA
  getTool: () => ToolMode
  getBrushId: () => string
  /** Called by the settings panel when a brush definition changes externally. */
  refreshActiveBrush: () => void
  /** Subscribe to changes in the dropdown-selected (draw) brush id. */
  onDrawBrushChange: (handler: (def: BrushDefinition) => void) => () => void
  getDrawBrushId: () => string
  openBrushSettings: () => void
  setBrushSettingsOpener: (open: () => void) => void
}

export const wireToolbar = (deps: {
  engine: DrawingEngine
  workbench: BrushWorkbench
}): ToolbarHandles => {
  const { engine, workbench } = deps

  let color: ColorRGBA = { r: 0.13, g: 0.13, b: 0.13, a: 1 }
  let tool: ToolMode = 'draw'
  // Tracks the user's current paint brush (the dropdown). The eraser button
  // doesn't change this — it just flips toolMode and resolves to the eraser
  // brush at stroke begin.
  let drawBrushId = workbench.getInitialBrushId()
  let openBrushSettings = (): void => {}

  const drawBrushHandlers: ((def: BrushDefinition) => void)[] = []
  const emitDrawBrushChange = (): void => {
    const def = workbench.get(drawBrushId)
    for (const h of drawBrushHandlers) h(def)
  }

  const setActiveTool = (id: 'btn-pencil' | 'btn-eraser'): void => {
    document.querySelectorAll<HTMLButtonElement>('header button[data-tool]')
      .forEach(b => { b.classList.toggle('active', b.id === id) })
  }
  setActiveTool('btn-pencil')

  const activeBrushLabel = document.getElementById('active-brush')
  const sizeSlider = document.getElementById('size-slider') as HTMLInputElement | null
  const opacitySlider = document.getElementById('opacity-slider') as HTMLInputElement | null
  const sizeVal = document.getElementById('size-val')
  const opacityVal = document.getElementById('opacity-val')

  const currentEditedBrushId = (): string => tool === 'erase' ? eraserPreset.id : drawBrushId

  const refreshSliders = (): void => {
    const def = workbench.get(currentEditedBrushId())
    if (sizeSlider) {
      sizeSlider.value = String(Math.round(def.stamp.size))
      if (sizeVal) sizeVal.textContent = String(Math.round(def.stamp.size))
    }
    if (opacitySlider) {
      opacitySlider.value = String(Math.round(def.stamp.opacity * 100))
      if (opacityVal) opacityVal.textContent = `${Math.round(def.stamp.opacity * 100)}%`
    }
    if (activeBrushLabel) activeBrushLabel.textContent = def.name
  }
  refreshSliders()

  document.getElementById('btn-pencil')?.addEventListener('click', () => {
    tool = 'draw'
    setActiveTool('btn-pencil')
    refreshSliders()
  })
  document.getElementById('btn-eraser')?.addEventListener('click', () => {
    tool = 'erase'
    setActiveTool('btn-eraser')
    refreshSliders()
  })
  document.getElementById('btn-undo')?.addEventListener('click', () => { engine.undo() })
  document.getElementById('btn-redo')?.addEventListener('click', () => { engine.redo() })
  document.getElementById('btn-clear')?.addEventListener('click', () => {
    const snap = engine.getSnapshot()
    if (!snap || !snap.activeLayerId) return
    const activeId = snap.activeLayerId
    const activeLayer = snap.layers.find(l => l.id === activeId)
    if (!activeLayer) return
    const tx = engine.beginTransaction('clear-layer')
    if (!tx.ok) return
    engine.removeLayer(activeId)
    const re = engine.addLayer({
      kind: activeLayer.kind === 'material_raster' ? 'material_raster' : 'paint_raster',
      name: activeLayer.name,
      opacity: activeLayer.opacity,
      visible: activeLayer.visible,
      blendMode: activeLayer.blendMode,
    })
    if (re.ok) engine.setActiveLayer(re.value.layerId)
    engine.commitTransaction(tx.value.transactionId)
    engine.requestRender()
  })
  document.getElementById('btn-reset-view')?.addEventListener('click', () => {
    engine.applyCameraIntent({ kind: 'reset' })
  })

  const colorInput = document.getElementById('color-picker') as HTMLInputElement | null
  if (colorInput) {
    const update = (): void => {
      const hex = colorInput.value
      const r = parseInt(hex.slice(1, 3), 16) / 255
      const g = parseInt(hex.slice(3, 5), 16) / 255
      const b = parseInt(hex.slice(5, 7), 16) / 255
      color = { r, g, b, a: 1 }
    }
    colorInput.addEventListener('input', update)
    update()
  }

  const brushSelect = document.getElementById('brush-select') as HTMLSelectElement | null
  if (brushSelect) {
    drawBrushId = brushSelect.value || drawBrushId
    brushSelect.addEventListener('change', () => {
      drawBrushId = brushSelect.value
      // Switching brush implicitly returns to draw mode.
      tool = 'draw'
      setActiveTool('btn-pencil')
      refreshSliders()
      emitDrawBrushChange()
    })
  }

  if (sizeSlider) {
    sizeSlider.addEventListener('input', () => {
      const next = Math.max(1, Number(sizeSlider.value))
      if (sizeVal) sizeVal.textContent = String(next)
      const id = currentEditedBrushId()
      workbench.update(id, def => ({ ...def, stamp: { ...def.stamp, size: next } }))
      if (id === drawBrushId) emitDrawBrushChange()
    })
  }
  if (opacitySlider) {
    opacitySlider.addEventListener('input', () => {
      const pct = Math.max(5, Math.min(100, Number(opacitySlider.value)))
      const next = pct / 100
      if (opacityVal) opacityVal.textContent = `${pct}%`
      const id = currentEditedBrushId()
      workbench.update(id, def => ({ ...def, stamp: { ...def.stamp, opacity: next } }))
      if (id === drawBrushId) emitDrawBrushChange()
    })
  }

  document.getElementById('btn-brush-settings')?.addEventListener('click', () => {
    openBrushSettings()
  })

  document.getElementById('btn-export')?.addEventListener('click', async () => {
    const r = await engine.exportFlat({
      format: 'png',
      background: { kind: 'transparent' },
      region: { kind: 'document' },
    })
    if (!r.ok) return
    const url = URL.createObjectURL(r.value.blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'drawing.png'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  })

  return {
    getColor: () => color,
    getTool: () => tool,
    getBrushId: () => currentEditedBrushId(),
    refreshActiveBrush: () => refreshSliders(),
    onDrawBrushChange: handler => {
      drawBrushHandlers.push(handler)
      return () => {
        const idx = drawBrushHandlers.indexOf(handler)
        if (idx >= 0) drawBrushHandlers.splice(idx, 1)
      }
    },
    getDrawBrushId: () => drawBrushId,
    openBrushSettings: () => openBrushSettings(),
    setBrushSettingsOpener: (open) => { openBrushSettings = open },
  }
}
