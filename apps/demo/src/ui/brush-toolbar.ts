import { eraserPreset, type BrushDefinition, type DrawingEngine, type ToolMode } from '@drawtopia/engine-core'
import type { BrushWorkbench } from '../brushes/workbench.js'
import { brushFamilies, findFamilyForBrush, type BrushFamily } from '../brushes/families.js'

export type BrushToolbarHandles = {
  getTool: () => ToolMode
  /** The brush id used for the *next* stroke (eraser when tool=erase, else the current draw brush). */
  getBrushId: () => string
  /** The currently-selected paint brush id (independent of the eraser tool). */
  getDrawBrushId: () => string
  /** Triggered when the brush definition changes externally (e.g. settings panel applied). */
  refreshActiveBrush: () => void
  setBrushSettingsOpener: (open: () => void) => void
  /** Called when undo/redo availability changes — re-enables/disables the buttons. */
  setHistoryAvailability: (canUndo: boolean, canRedo: boolean) => void
  /** Override the undo button click handler (used to wire result-aware history tracking). */
  setUndoHandler: (h: () => void) => void
  setRedoHandler: (h: () => void) => void
  onBrushChanged: (handler: (def: BrushDefinition) => void) => () => void
}

export const wireBrushToolbar = (deps: {
  engine: DrawingEngine
  workbench: BrushWorkbench
}): BrushToolbarHandles => {
  const { engine, workbench } = deps

  let tool: ToolMode = 'draw'
  let drawBrushId = brushFamilies[0]!.presets[0]!.id
  let activeFamily: BrushFamily = brushFamilies[0]!
  let openSettings = (): void => {}

  const brushChangedHandlers: ((def: BrushDefinition) => void)[] = []
  const emitBrushChanged = (): void => {
    const def = workbench.get(currentEditedBrushId())
    for (const h of brushChangedHandlers) h(def)
  }

  const familySelect = byId<HTMLSelectElement>('brush-family-select')
  const presetGroup = byId<HTMLElement>('brush-preset-group')
  const drawBtn = byId<HTMLButtonElement>('btn-tool-draw')
  const eraseBtn = byId<HTMLButtonElement>('btn-tool-erase')
  const undoBtn = byId<HTMLButtonElement>('btn-undo')
  const redoBtn = byId<HTMLButtonElement>('btn-redo')
  const sizeSlider = byId<HTMLInputElement>('size-slider')
  const opacitySlider = byId<HTMLInputElement>('opacity-slider')
  const sizeVal = byId<HTMLElement>('size-val')
  const opacityVal = byId<HTMLElement>('opacity-val')

  // The brush id currently being edited by the slider — eraser when erasing.
  const currentEditedBrushId = (): string =>
    tool === 'erase' ? eraserPreset.id : drawBrushId

  // ---- family switcher ----
  for (const fam of brushFamilies) {
    const opt = document.createElement('option')
    opt.value = fam.id
    opt.textContent = fam.label
    familySelect.appendChild(opt)
  }
  familySelect.value = activeFamily.id

  const renderPresets = (): void => {
    presetGroup.innerHTML = ''
    for (const preset of activeFamily.presets) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'brush-preset'
      btn.dataset.brushId = preset.id
      btn.title = preset.description ?? preset.name
      const swatch = document.createElement('span')
      swatch.className = 'swatch'
      swatch.style.background = swatchBackgroundFor(preset)
      const label = document.createElement('span')
      label.textContent = preset.name
      btn.appendChild(swatch)
      btn.appendChild(label)
      btn.addEventListener('click', () => selectBrush(preset.id))
      presetGroup.appendChild(btn)
    }
    refreshActiveBrushButton()
  }

  const refreshActiveBrushButton = (): void => {
    presetGroup.querySelectorAll<HTMLButtonElement>('.brush-preset').forEach(b => {
      b.classList.toggle('active', b.dataset.brushId === drawBrushId && tool === 'draw')
    })
  }

  const selectFamily = (familyId: string): void => {
    const next = brushFamilies.find(f => f.id === familyId)
    if (!next) return
    activeFamily = next
    renderPresets()
    // Auto-select the family's first preset to make the family swap meaningful.
    const first = next.presets[0]
    if (first) selectBrush(first.id)
  }

  familySelect.addEventListener('change', () => selectFamily(familySelect.value))

  const selectBrush = (brushId: string): void => {
    drawBrushId = brushId
    // Switching brushes returns the user to draw mode.
    tool = 'draw'
    refreshToolButtons()
    refreshActiveBrushButton()
    refreshSliders()
    emitBrushChanged()
  }

  // ---- tool toggle ----
  const refreshToolButtons = (): void => {
    drawBtn.classList.toggle('active', tool === 'draw')
    eraseBtn.classList.toggle('active', tool === 'erase')
  }
  drawBtn.addEventListener('click', () => {
    tool = 'draw'
    refreshToolButtons()
    refreshActiveBrushButton()
    refreshSliders()
  })
  eraseBtn.addEventListener('click', () => {
    tool = 'erase'
    refreshToolButtons()
    refreshActiveBrushButton()
    refreshSliders()
  })

  // ---- sliders ----
  const refreshSliders = (): void => {
    const def = workbench.get(currentEditedBrushId())
    sizeSlider.value = String(Math.round(def.stamp.size))
    sizeVal.textContent = `${Math.round(def.stamp.size)}px`
    opacitySlider.value = String(Math.round(def.stamp.opacity * 100))
    opacityVal.textContent = `${Math.round(def.stamp.opacity * 100)}%`
  }

  sizeSlider.addEventListener('input', () => {
    const next = Math.max(1, Number(sizeSlider.value))
    sizeVal.textContent = `${next}px`
    const id = currentEditedBrushId()
    workbench.update(id, def => ({ ...def, stamp: { ...def.stamp, size: next } }))
    if (id === drawBrushId || tool === 'erase') emitBrushChanged()
  })
  opacitySlider.addEventListener('input', () => {
    const pct = Math.max(5, Math.min(100, Number(opacitySlider.value)))
    const next = pct / 100
    opacityVal.textContent = `${pct}%`
    const id = currentEditedBrushId()
    workbench.update(id, def => ({ ...def, stamp: { ...def.stamp, opacity: next } }))
    if (id === drawBrushId || tool === 'erase') emitBrushChanged()
  })

  // ---- history ----
  undoBtn.disabled = true
  redoBtn.disabled = true
  let undoHandler: () => void = () => { engine.undo() }
  let redoHandler: () => void = () => { engine.redo() }
  undoBtn.addEventListener('click', () => undoHandler())
  redoBtn.addEventListener('click', () => redoHandler())

  // ---- clear ----
  byId<HTMLButtonElement>('btn-clear').addEventListener('click', () => {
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
      ...(activeLayer.kind === 'material_raster'
        ? {
            materialFamily: activeLayer.materialFamily,
            materialParams: activeLayer.materialParams,
          }
        : {}),
    })
    if (re.ok) engine.setActiveLayer(re.value.layerId)
    engine.commitTransaction(tx.value.transactionId)
    engine.requestRender()
  })

  // ---- reset view ----
  byId<HTMLButtonElement>('btn-reset-view').addEventListener('click', () => {
    engine.applyCameraIntent({ kind: 'zoom_to_fit' })
  })

  // ---- export ----
  byId<HTMLButtonElement>('btn-export').addEventListener('click', async () => {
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

  // ---- brush settings opener ----
  byId<HTMLButtonElement>('btn-brush-settings').addEventListener('click', () => {
    openSettings()
  })

  // ---- initial render ----
  renderPresets()
  refreshSliders()

  return {
    getTool: () => tool,
    getBrushId: () => currentEditedBrushId(),
    getDrawBrushId: () => drawBrushId,
    refreshActiveBrush: () => {
      // Re-pick the active family in case the brush moved (shouldn't, but safe).
      const fam = findFamilyForBrush(drawBrushId)
      if (fam && fam.id !== activeFamily.id) {
        activeFamily = fam
        familySelect.value = fam.id
        renderPresets()
      }
      refreshSliders()
      refreshActiveBrushButton()
    },
    setBrushSettingsOpener: open => { openSettings = open },
    setHistoryAvailability: (canUndo, canRedo) => {
      undoBtn.disabled = !canUndo
      redoBtn.disabled = !canRedo
    },
    setUndoHandler: h => { undoHandler = h },
    setRedoHandler: h => { redoHandler = h },
    onBrushChanged: handler => {
      brushChangedHandlers.push(handler)
      return () => {
        const idx = brushChangedHandlers.indexOf(handler)
        if (idx >= 0) brushChangedHandlers.splice(idx, 1)
      }
    },
  }
}

const byId = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`brush-toolbar: missing #${id}`)
  return el as T
}

/**
 * A short visual cue for each preset — a swatch background that hints at the
 * brush style. We can't render the actual brush stamp here (too expensive), so
 * we use a CSS gradient that matches the brush family character.
 */
const swatchBackgroundFor = (def: BrushDefinition): string => {
  const fam = def.family ?? ''
  if (fam === 'sketch') {
    if (def.id.includes('crayon')) {
      return 'repeating-linear-gradient(45deg, #6b4824, #6b4824 2px, #8a5e2c 2px, #8a5e2c 4px)'
    }
    if (def.id.includes('marker')) {
      return 'linear-gradient(135deg, #2b2b2b 0%, #2b2b2b 70%, transparent 71%)'
    }
    return 'linear-gradient(135deg, #444 0%, #777 100%)'
  }
  if (fam === 'acrylic') {
    if (def.id.includes('flat')) {
      return 'repeating-linear-gradient(0deg, #ff8a3d, #ff8a3d 3px, #d35 3px, #d35 6px)'
    }
    return 'radial-gradient(circle at 35% 30%, #ffeb74, #f59e0b 70%, #b8540a)'
  }
  if (fam === 'watercolor') {
    if (def.id.includes('wash')) {
      return 'radial-gradient(circle at 30% 30%, rgba(70,170,255,0.7), rgba(70,170,255,0.15) 80%)'
    }
    return 'radial-gradient(circle at 35% 30%, rgba(180,80,200,0.85), rgba(180,80,200,0.25) 80%)'
  }
  if (fam === 'eraser') {
    return 'linear-gradient(135deg, #ddd, #fff)'
  }
  return 'linear-gradient(135deg, #888, #aaa)'
}
