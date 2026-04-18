import {
  createDrawingEngine,
  documentId,
  type BrushDefinition,
  type BrushDynamicsCurve,
  type BrushDynamicsSource,
  type BrushDynamicsTarget,
  type LayerId,
  type NormalizedInputSample,
} from '@drawtopia/engine-core'
import { createWebGLRenderer } from '@drawtopia/engine-renderer-webgl'
import type { BrushWorkbench } from '../brushes/workbench.js'
import { buildNoiseTexture } from '../brushes/noise-texture.js'

/**
 * Near-fullscreen brush settings panel with live preview.
 *
 * The panel always edits the *draw* brush (the one selected in the toolbar
 * dropdown). It maintains a working copy that mutations flow into; "Apply"
 * commits the edits to the workbench, "Reset to preset" restores the saved
 * preset. The preview canvas runs an isolated engine so the host document
 * isn't dirtied by sample strokes.
 */

type DynamicsRow = {
  source: BrushDynamicsSource
  target: BrushDynamicsTarget
  enabled: boolean
}

const DEFAULT_DYNAMICS_ROWS: readonly DynamicsRow[] = [
  { source: 'pressure', target: 'size', enabled: true },
  { source: 'pressure', target: 'opacity', enabled: true },
  { source: 'speed', target: 'size', enabled: false },
  { source: 'tilt-x', target: 'rotation', enabled: false },
]

export type BrushSettingsPanel = {
  open(brushId: string): void
  close(): void
  isOpen(): boolean
  dispose(): void
}

export const wireBrushSettingsPanel = (deps: {
  workbench: BrushWorkbench
  onApplied: () => void
}): BrushSettingsPanel => {
  const { workbench, onApplied } = deps
  const backdrop = document.getElementById('brush-panel-backdrop')
  const panel = document.getElementById('brush-panel')
  const closeBtn = document.getElementById('brush-panel-close')
  const applyBtn = document.getElementById('brush-panel-apply')
  const resetBtn = document.getElementById('brush-panel-reset')
  const controls = document.getElementById('brush-panel-controls')
  const previewCanvas = document.getElementById('brush-preview-canvas') as HTMLCanvasElement | null
  const replayBtn = document.getElementById('brush-preview-redraw')

  if (!backdrop || !panel || !closeBtn || !applyBtn || !resetBtn || !controls || !previewCanvas || !replayBtn) {
    throw new Error('brush settings panel: missing DOM elements')
  }

  let activeBrushId: string | null = null
  let workingDef: BrushDefinition | null = null
  let isOpen = false

  // Dedicated preview engine — disposed with the panel. Re-using the host
  // engine would dirty the actual document with sample strokes.
  const previewRenderer = createWebGLRenderer()
  const previewEngine = createDrawingEngine({ renderer: previewRenderer })
  let previewLayerId: LayerId | null = null
  let previewInitialized = false
  const PREVIEW_DOC_W = 600
  const PREVIEW_DOC_H = 220

  const initPreviewEngineIfNeeded = (): void => {
    if (previewInitialized) return
    previewRenderer.initialize(previewCanvas)
    const created = previewEngine.createDocument({
      id: documentId('preview'),
      name: 'Preview',
      size: { width: PREVIEW_DOC_W, height: PREVIEW_DOC_H },
      background: { r: 1, g: 1, b: 1, a: 1 },
    })
    if (!created.ok) throw new Error(created.error.message)
    const layer = previewEngine.addLayer({ kind: 'paint_raster', name: 'preview' })
    if (!layer.ok) throw new Error(layer.error.message)
    previewLayerId = layer.value.layerId
    previewEngine.setActiveLayer(previewLayerId)
    previewEngine.registerBrushTexture('demo-noise', buildNoiseTexture())
    previewEngine.applyCameraIntent({ kind: 'zoom_to_fit' })
    previewInitialized = true
    sizePreviewCanvas()
  }

  const sizePreviewCanvas = (): void => {
    const dpr = window.devicePixelRatio || 1
    const rect = previewCanvas.getBoundingClientRect()
    const w = Math.max(1, Math.round(rect.width))
    const h = Math.max(1, Math.round(rect.height))
    if (rect.width === 0 || rect.height === 0) return
    previewEngine.setViewportSize({ width: w, height: h }, dpr)
    previewEngine.applyCameraIntent({ kind: 'zoom_to_fit' })
    previewEngine.requestRender()
  }

  let scheduledPreview = 0
  const schedulePreview = (): void => {
    if (scheduledPreview) return
    scheduledPreview = requestAnimationFrame(() => {
      scheduledPreview = 0
      runPreviewStroke()
    })
  }

  const clearPreview = (): void => {
    if (!previewLayerId) return
    const snap = previewEngine.getSnapshot()
    if (!snap || !snap.activeLayerId) return
    const tx = previewEngine.beginTransaction('preview-clear')
    if (!tx.ok) return
    previewEngine.removeLayer(snap.activeLayerId)
    const re = previewEngine.addLayer({ kind: 'paint_raster', name: 'preview' })
    if (re.ok) {
      previewLayerId = re.value.layerId
      previewEngine.setActiveLayer(previewLayerId)
    }
    previewEngine.commitTransaction(tx.value.transactionId)
    previewEngine.requestRender()
  }

  const runPreviewStroke = (): void => {
    if (!workingDef || !previewLayerId) return
    initPreviewEngineIfNeeded()
    sizePreviewCanvas()
    // Re-register the working brush on the preview engine each replay.
    const reg = previewEngine.registerBrush(workingDef)
    if (!reg.ok) return
    clearPreview()
    const samples = sampleStrokeSamples()
    const r = previewEngine.beginStroke({
      brushId: workingDef.id,
      color: { r: 0.13, g: 0.13, b: 0.13, a: 1 },
      toolMode: 'draw',
      layerId: previewLayerId,
    }, { kind: 'begin', sample: samples[0]! })
    if (!r.ok) return
    const sid = r.value.strokeId
    // Drive a chunk of moves, then finalize.
    const chunkSize = 6
    for (let i = 1; i < samples.length - 1; i += chunkSize) {
      const chunk = samples.slice(i, Math.min(i + chunkSize, samples.length - 1))
      previewEngine.appendInput(sid, { kind: 'move', samples: chunk })
    }
    const last = samples[samples.length - 1]!
    previewEngine.finalizeStroke(sid, { kind: 'end', sample: last })
    previewEngine.requestRender()
  }

  const sampleStrokeSamples = (): NormalizedInputSample[] => {
    // A single horizontal sine-wave path from left to right with rising then
    // falling pressure so dynamics curves are visible.
    const out: NormalizedInputSample[] = []
    const N = 90
    const padding = 30
    const startX = padding
    const endX = PREVIEW_DOC_W - padding
    const midY = PREVIEW_DOC_H / 2
    const amplitude = PREVIEW_DOC_H / 5
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1)
      const x = startX + (endX - startX) * t
      const y = midY + Math.sin(t * Math.PI * 2.5) * amplitude
      const pressure = 0.2 + Math.sin(t * Math.PI) * 0.8
      out.push({
        pointerId: 1,
        pointerType: 'pen',
        phase: i === 0 ? 'begin' : (i === N - 1 ? 'end' : 'move'),
        x, y,
        timestamp: i * 12,
        pressure,
        tiltX: 0, tiltY: 0,
        isPrimary: true,
      })
    }
    return out
  }

  const open = (brushId: string): void => {
    activeBrushId = brushId
    workingDef = clone(workbench.get(brushId))
    backdrop.classList.add('open')
    panel.classList.add('open')
    isOpen = true
    renderControls()
    initPreviewEngineIfNeeded()
    requestAnimationFrame(() => { sizePreviewCanvas(); schedulePreview() })
  }
  const close = (): void => {
    backdrop.classList.remove('open')
    panel.classList.remove('open')
    isOpen = false
  }

  closeBtn.addEventListener('click', close)
  backdrop.addEventListener('click', close)
  resetBtn.addEventListener('click', () => {
    if (!activeBrushId) return
    workingDef = workbench.getOriginal(activeBrushId)
    renderControls()
    schedulePreview()
  })
  applyBtn.addEventListener('click', () => {
    if (!activeBrushId || !workingDef) return
    try {
      workbench.update(activeBrushId, () => workingDef!)
      onApplied()
      close()
    } catch (e) {
      const msg = (e as Error).message
      window.alert(`Could not apply brush: ${msg}`)
    }
  })
  replayBtn.addEventListener('click', () => { schedulePreview() })

  window.addEventListener('keydown', e => {
    if (!isOpen) return
    if (e.key === 'Escape') close()
  })

  const renderControls = (): void => {
    if (!workingDef) return
    controls.innerHTML = ''
    controls.appendChild(brushHeader(workingDef))
    controls.appendChild(stampGroup())
    controls.appendChild(pathGroup())
    controls.appendChild(shapeGroup())
    controls.appendChild(dynamicsGroup())
    controls.appendChild(textureGroup())
    controls.appendChild(compositeGroup())
  }

  const brushHeader = (def: BrushDefinition): HTMLElement => {
    const wrap = document.createElement('div')
    wrap.className = 'control-group'
    const title = document.createElement('h3')
    title.textContent = `${def.name} — ${def.family ?? 'brush'}`
    title.style.color = '#f3f4f6'
    title.style.textTransform = 'none'
    title.style.fontSize = '15px'
    wrap.appendChild(title)
    if (def.description) {
      const p = document.createElement('p')
      p.textContent = def.description
      p.style.color = '#9ca3af'
      p.style.fontSize = '12px'
      p.style.margin = '4px 0 0 0'
      wrap.appendChild(p)
    }
    return wrap
  }

  const sliderRow = (
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    onChange: (v: number) => void,
    formatter: (v: number) => string = v => v.toFixed(2),
  ): HTMLElement => {
    const row = document.createElement('div')
    row.className = 'control-row'
    const lbl = document.createElement('label')
    lbl.textContent = label
    const inp = document.createElement('input')
    inp.type = 'range'
    inp.min = String(min)
    inp.max = String(max)
    inp.step = String(step)
    inp.value = String(value)
    const out = document.createElement('span')
    out.className = 'val'
    out.textContent = formatter(value)
    inp.addEventListener('input', () => {
      const v = Number(inp.value)
      out.textContent = formatter(v)
      onChange(v)
    })
    row.appendChild(lbl)
    row.appendChild(inp)
    row.appendChild(out)
    return row
  }

  const checkboxRow = (label: string, checked: boolean, onChange: (v: boolean) => void): HTMLElement => {
    const row = document.createElement('div')
    row.className = 'control-row toggle-row'
    const lbl = document.createElement('label')
    lbl.textContent = label
    const inp = document.createElement('input')
    inp.type = 'checkbox'
    inp.checked = checked
    inp.addEventListener('change', () => onChange(inp.checked))
    row.appendChild(lbl)
    row.appendChild(inp)
    row.appendChild(document.createElement('span'))
    return row
  }

  const sectionGroup = (title: string): HTMLElement => {
    const wrap = document.createElement('div')
    wrap.className = 'control-group'
    const h = document.createElement('h3')
    h.textContent = title
    wrap.appendChild(h)
    return wrap
  }

  const stampGroup = (): HTMLElement => {
    const g = sectionGroup('Stamp')
    g.appendChild(sliderRow(
      'Size', workingDef!.stamp.size, 1, 100, 1,
      v => { mutate(d => ({ ...d, stamp: { ...d.stamp, size: v } })) },
      v => `${Math.round(v)}px`,
    ))
    g.appendChild(sliderRow(
      'Opacity', workingDef!.stamp.opacity, 0.05, 1, 0.01,
      v => { mutate(d => ({ ...d, stamp: { ...d.stamp, opacity: v } })) },
      v => `${Math.round(v * 100)}%`,
    ))
    return g
  }

  const pathGroup = (): HTMLElement => {
    const g = sectionGroup('Path')
    g.appendChild(sliderRow(
      'Spacing', workingDef!.path.spacing.base, 0.04, 0.5, 0.01,
      v => { mutate(d => ({ ...d, path: { ...d.path, spacing: { ...d.path.spacing, base: v } } })) },
    ))
    g.appendChild(sliderRow(
      'Smoothing', workingDef!.path.smoothing.amount ?? 0, 0, 0.95, 0.01,
      v => { mutate(d => ({ ...d, path: { ...d.path, smoothing: { ...d.path.smoothing, amount: v } } })) },
    ))
    return g
  }

  const shapeGroup = (): HTMLElement => {
    const g = sectionGroup('Shape')
    g.appendChild(sliderRow(
      'Hardness', workingDef!.shape.hardness ?? 0.5, 0, 1, 0.01,
      v => { mutate(d => ({ ...d, shape: { ...d.shape, hardness: v } })) },
    ))
    return g
  }

  const dynamicsGroup = (): HTMLElement => {
    const g = sectionGroup('Dynamics curves')
    const note = document.createElement('p')
    note.style.color = '#9ca3af'
    note.style.fontSize = '12px'
    note.style.margin = '0 0 8px 0'
    note.textContent = 'Toggle linear input→output curves. Source on left drives target on right.'
    g.appendChild(note)
    for (const row of DEFAULT_DYNAMICS_ROWS) {
      const enabled = curveEnabled(row.source, row.target)
      g.appendChild(checkboxRow(
        `${row.source} → ${row.target}`,
        enabled,
        v => {
          mutate(d => toggleCurve(d, row.source, row.target, v))
        },
      ))
    }
    g.appendChild(sliderRow(
      'Position jitter', workingDef!.dynamics?.jitter?.position ?? 0, 0, 2, 0.05,
      v => {
        mutate(d => ({
          ...d,
          dynamics: { ...(d.dynamics ?? {}), jitter: { ...(d.dynamics?.jitter ?? {}), position: v } },
        }))
      },
    ))
    return g
  }

  const textureGroup = (): HTMLElement => {
    const g = sectionGroup('Texture')
    const enabled = !!workingDef!.texture && workingDef!.texture.kind !== 'none'
    g.appendChild(checkboxRow('Enabled', enabled, v => {
      if (v) {
        mutate(d => ({
          ...d,
          texture: d.texture && d.texture.kind !== 'none'
            ? d.texture
            : { kind: 'grain', mapping: 'rolling', scale: 1 },
        }))
      } else {
        mutate(d => {
          const { texture: _omit, ...rest } = d
          void _omit
          return rest
        })
      }
      renderControls()
    }))
    if (enabled) {
      const choices: readonly { value: 'grain' | 'weave' | 'dots'; label: string }[] = [
        { value: 'grain', label: 'Grain' },
        { value: 'weave', label: 'Weave' },
        { value: 'dots', label: 'Dots' },
      ]
      const row = document.createElement('div')
      row.className = 'control-row'
      const lbl = document.createElement('label')
      lbl.textContent = 'Pattern'
      const sel = document.createElement('select')
      sel.style.background = '#1f2937'
      sel.style.color = '#f3f4f6'
      sel.style.border = '1px solid #374151'
      sel.style.borderRadius = '4px'
      sel.style.padding = '4px'
      for (const c of choices) {
        const opt = document.createElement('option')
        opt.value = c.value
        opt.textContent = c.label
        if (workingDef!.texture?.kind === c.value) opt.selected = true
        sel.appendChild(opt)
      }
      sel.addEventListener('change', () => {
        mutate(d => ({
          ...d,
          texture: { ...(d.texture ?? { mapping: 'rolling' }), kind: sel.value as 'grain' | 'weave' | 'dots', mapping: d.texture?.mapping ?? 'rolling' },
        }))
      })
      row.appendChild(lbl)
      row.appendChild(sel)
      row.appendChild(document.createElement('span'))
      g.appendChild(row)

      g.appendChild(sliderRow(
        'Scale', workingDef!.texture?.scale ?? 1, 0.25, 4, 0.05,
        v => {
          mutate(d => ({
            ...d,
            texture: { ...(d.texture ?? { kind: 'grain', mapping: 'rolling' }), scale: v },
          }))
        },
      ))
    }
    return g
  }

  const compositeGroup = (): HTMLElement => {
    const g = sectionGroup('Stroke composite')
    g.appendChild(sliderRow(
      'Stroke opacity', workingDef!.composite?.strokeOpacity ?? 1, 0.05, 1, 0.01,
      v => {
        mutate(d => ({
          ...d,
          composite: { ...(d.composite ?? {}), strokeOpacity: v },
        }))
      },
      v => `${Math.round(v * 100)}%`,
    ))
    return g
  }

  const curveEnabled = (source: BrushDynamicsSource, target: BrushDynamicsTarget): boolean => {
    return !!workingDef?.dynamics?.curves?.some(c => c.source === source && c.target === target)
  }

  const toggleCurve = (
    def: BrushDefinition,
    source: BrushDynamicsSource,
    target: BrushDynamicsTarget,
    enabled: boolean,
  ): BrushDefinition => {
    const curves = (def.dynamics?.curves ?? []).filter(c => !(c.source === source && c.target === target))
    if (enabled) {
      curves.push(defaultCurveFor(source, target))
    }
    return {
      ...def,
      dynamics: { ...(def.dynamics ?? {}), curves },
    }
  }

  const mutate = (edit: (def: BrushDefinition) => BrushDefinition): void => {
    if (!workingDef) return
    workingDef = edit(workingDef)
    schedulePreview()
  }

  return {
    open,
    close,
    isOpen: () => isOpen,
    dispose: () => {
      if (scheduledPreview) cancelAnimationFrame(scheduledPreview)
      previewEngine.dispose()
    },
  }
}

const defaultCurveFor = (source: BrushDynamicsSource, target: BrushDynamicsTarget): BrushDynamicsCurve => {
  if (target === 'rotation') {
    return {
      source, target,
      points: [
        { input: -1, output: -Math.PI / 4 },
        { input: 0, output: 0 },
        { input: 1, output: Math.PI / 4 },
      ],
      combine: 'add',
    }
  }
  if (target === 'scatter') {
    return {
      source, target,
      points: [
        { input: 0, output: 0 },
        { input: 1, output: 8 },
      ],
      combine: 'add',
    }
  }
  // size / opacity — multiplicative ramp
  return {
    source, target,
    points: [
      { input: 0, output: 0.2 },
      { input: 0.5, output: 0.7 },
      { input: 1, output: 1.1 },
    ],
    combine: 'multiply',
  }
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
