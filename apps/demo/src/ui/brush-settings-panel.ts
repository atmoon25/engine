import {
  createDrawingEngine,
  createMaterialsModule,
  createWetSimulationModule,
  documentId,
  WATERCOLOR_DEFAULTS,
  type BrushDefinition,
  type BrushDynamicsCurve,
  type BrushDynamicsSource,
  type BrushDynamicsTarget,
  type BrushSmoothingMode,
  type BrushTextureKind,
  type BrushTextureMapping,
  type BrushTextureSource,
  type LayerId,
  type NormalizedInputSample,
} from '@drawtopia/engine-core'
import { createWebGLRenderer } from '@drawtopia/engine-renderer-webgl'
import type { BrushWorkbench } from '../brushes/workbench.js'
import { buildNoiseTexture } from '../brushes/noise-texture.js'
import { DEFAULT_PAPER_ASSETS } from '../brushes/paper-textures.js'

/**
 * Near-fullscreen brush settings panel exercising every BrushDefinition
 * field accessible via the public API. The panel keeps a working copy of the
 * brush; "Apply" commits it to the workbench so subsequent strokes use the
 * edited definition. The right side runs an isolated preview engine on a
 * separate WebGL context so sample strokes don't dirty the host document.
 */

type DynamicsRow = {
  source: BrushDynamicsSource
  target: BrushDynamicsTarget
  enabled: boolean
}

const DYNAMICS_ROWS: readonly DynamicsRow[] = [
  { source: 'pressure', target: 'size', enabled: true },
  { source: 'pressure', target: 'opacity', enabled: true },
  { source: 'speed', target: 'size', enabled: false },
  { source: 'speed', target: 'opacity', enabled: false },
  { source: 'direction', target: 'rotation', enabled: false },
  { source: 'tilt-x', target: 'scatter', enabled: false },
]

const SMOOTHING_MODES: readonly { value: BrushSmoothingMode; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'ema', label: 'EMA' },
  { value: 'catmull', label: 'Catmull–Rom' },
  { value: 'bezier', label: 'Bezier' },
  { value: 'hybrid', label: 'Hybrid' },
]

const TEXTURE_KINDS: readonly { value: Exclude<BrushTextureKind, 'none'>; label: string }[] = [
  { value: 'grain', label: 'Grain' },
  { value: 'weave', label: 'Weave' },
  { value: 'dots', label: 'Dots' },
  { value: 'custom', label: 'Custom (demo-noise)' },
]

const TEXTURE_MAPPINGS: readonly { value: BrushTextureMapping; label: string }[] = [
  { value: 'rolling', label: 'Rolling' },
  { value: 'per-stroke', label: 'Per-stroke' },
  { value: 'per-stamp', label: 'Per-stamp' },
]

// Valid engine BlendMode values (packages/core/src/types/layer.ts). The
// previous list used the Canvas2D-style name 'source-over', which isn't in
// the engine union — the dropdown would default to a string the renderer's
// setBlendForMode falls back to 'normal' for, leaving the UI stuck on a
// label that couldn't round-trip through the composite program.
const BLEND_MODES: readonly string[] = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'destination-out',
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
  /**
   * Registers a user-supplied PNG as a brush asset on both the host and
   * preview engines. Called from the shape/texture sections' "Upload PNG"
   * buttons. Host registration is what the real drawing canvas sees; the
   * preview engine must also receive the asset so the live preview can
   * render it before the user clicks Apply.
   */
  onAssetUpload: (input: {
    ref: string
    kind: 'shape' | 'texture'
    source: BrushTextureSource
  }) => void
}): BrushSettingsPanel => {
  const { workbench, onApplied, onAssetUpload } = deps
  const backdrop = byId('brush-panel-backdrop')
  const panel = byId('brush-panel')
  const closeBtn = byId<HTMLButtonElement>('brush-panel-close')
  const applyBtn = byId<HTMLButtonElement>('brush-panel-apply')
  const resetBtn = byId<HTMLButtonElement>('brush-panel-reset')
  const controls = byId('brush-panel-controls')
  const subtitle = byId('brush-panel-subtitle')
  const previewCanvas = byId<HTMLCanvasElement>('brush-preview-canvas')
  const replayBtn = byId<HTMLButtonElement>('brush-preview-redraw')

  let activeBrushId: string | null = null
  let workingDef: BrushDefinition | null = null
  let isOpen = false

  // Sticky across opens so re-opening the panel doesn't snap back to the
  // first tab when the user was mid-edit on, say, Watercolor. Resets to
  // 'stamp' if the remembered tab isn't available on the new brush
  // (e.g. reopened on a non-watercolor brush after editing Watercolor).
  type TabId = 'stamp' | 'path' | 'shape' | 'dynamics' | 'texture' | 'composite' | 'material'
  let activeTab: TabId = 'stamp'

  // Dedicated preview engine on its own WebGL context — the host document
  // stays clean and the preview can be reset cheaply between renders.
  // Installs materials + wet-sim modules so watercolor brushes render
  // through the real K-M pipeline (not the classic-stamp fallback).
  const previewRenderer = createWebGLRenderer()
  const previewWetSim = createWetSimulationModule({ renderer: previewRenderer })
  const previewEngine = createDrawingEngine({
    renderer: previewRenderer,
    modules: [createMaterialsModule(), previewWetSim],
    // Fixed-dt so repeatedly redrawing the same preview stroke produces
    // identical pixels — each slider tweak re-renders deterministically.
    deterministicTick: true,
  })
  let previewPaintLayerId: LayerId | null = null
  let previewWetLayerId: LayerId | null = null
  let previewInitialized = false
  const PREVIEW_DOC_W = 600
  const PREVIEW_DOC_H = 220

  const initPreviewIfNeeded = (): void => {
    if (previewInitialized) return
    previewRenderer.initialize(previewCanvas)
    const created = previewEngine.createDocument({
      id: documentId('preview'),
      name: 'Preview',
      size: { width: PREVIEW_DOC_W, height: PREVIEW_DOC_H },
      background: { r: 1, g: 1, b: 1, a: 1 },
    })
    if (!created.ok) throw new Error(created.error.message)
    const paintLayer = previewEngine.addLayer({ kind: 'paint_raster', name: 'preview-paint' })
    if (!paintLayer.ok) throw new Error(paintLayer.error.message)
    previewPaintLayerId = paintLayer.value.layerId
    // Watercolor layer for K-M-family brushes. Paper id/scale/absorbency
    // are layer-level params and can't be set from the brush panel, so
    // we use the cold-press-140 default the canvas also uses. The user
    // can still feel every brush-level watercolor knob (edge darkening,
    // bleed, pigment load, etc.) against that paper.
    const wetLayer = previewEngine.addLayer({
      kind: 'material_raster',
      name: 'preview-wet',
      materialFamily: 'watercolor',
      materialParams: { paperId: 'cold-press-140', paperScale: 1.0, absorbency: 0.5 },
    })
    if (!wetLayer.ok) throw new Error(wetLayer.error.message)
    previewWetLayerId = wetLayer.value.layerId
    previewEngine.setActiveLayer(previewPaintLayerId)
    previewEngine.registerBrushTexture('demo-noise', buildNoiseTexture())
    // Paper height-maps — the wet-deposit shader looks these up by paperId.
    // Without these, paperGrainStrength / paperTooth / granulation all
    // silently fall back to flat paper and the sliders do nothing.
    for (const { ref, build } of DEFAULT_PAPER_ASSETS) {
      previewEngine.registerBrushAsset({ ref, kind: 'texture', source: build() })
    }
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

  // Wipes BOTH layers so a fresh preview runs cleanly — switching between a
  // watercolor and a non-watercolor brush changes the target layer, and
  // leftover pixels on the other layer would show through.
  const clearPreview = (): void => {
    if (!previewPaintLayerId || !previewWetLayerId) return
    const tx = previewEngine.beginTransaction('preview-clear')
    if (!tx.ok) return
    previewEngine.removeLayer(previewPaintLayerId)
    previewEngine.removeLayer(previewWetLayerId)
    const paint = previewEngine.addLayer({ kind: 'paint_raster', name: 'preview-paint' })
    if (paint.ok) previewPaintLayerId = paint.value.layerId
    const wet = previewEngine.addLayer({
      kind: 'material_raster',
      name: 'preview-wet',
      materialFamily: 'watercolor',
      materialParams: { paperId: 'cold-press-140', paperScale: 1.0, absorbency: 0.5 },
    })
    if (wet.ok) previewWetLayerId = wet.value.layerId
    previewEngine.commitTransaction(tx.value.transactionId)
    previewEngine.requestRender()
  }

  const runPreviewStroke = (): void => {
    if (!workingDef || !previewPaintLayerId || !previewWetLayerId) return
    initPreviewIfNeeded()
    sizePreviewCanvas()
    const reg = previewEngine.registerBrush(workingDef)
    if (!reg.ok) return
    clearPreview()
    // Watercolor brushes need the material_raster layer to trip the
    // wet-sim path — on paint_raster they fall back to classic stamps
    // and every watercolor knob silently does nothing.
    const isWatercolor = workingDef.material?.family === 'watercolor'
    const targetLayerId = isWatercolor ? previewWetLayerId : previewPaintLayerId
    previewEngine.setActiveLayer(targetLayerId)
    const samples = sampleStroke()
    const r = previewEngine.beginStroke({
      brushId: workingDef.id,
      color: { r: 0.13, g: 0.13, b: 0.13, a: 1 },
      toolMode: workingDef.id === 'preset-eraser' ? 'erase' : 'draw',
      layerId: targetLayerId,
    }, { kind: 'begin', sample: samples[0]! })
    if (!r.ok) return
    const sid = r.value.strokeId
    const chunkSize = 6
    for (let i = 1; i < samples.length - 1; i += chunkSize) {
      const chunk = samples.slice(i, Math.min(i + chunkSize, samples.length - 1))
      previewEngine.appendInput(sid, { kind: 'move', samples: chunk })
    }
    const last = samples[samples.length - 1]!
    previewEngine.finalizeStroke(sid, { kind: 'end', sample: last })

    // Synchronous post-stroke wet-sim ticks + bake so the preview shows
    // the same diffused / dried result the visual-tests panel shows for
    // watercolor rows. Without ticks the user only sees the raw K-M
    // deposit and time-dependent knobs (dryingRate, capillaryRadius,
    // backrunStrength, bleed, wetness) all look static.
    if (isWatercolor && previewRenderer.tickWetSimulation && previewRenderer.bakeDryWetLayer) {
      const bag = (workingDef.material?.params ?? {}) as Record<string, unknown>
      const num = (k: string, fb: number): number => {
        const v = bag[k]
        return typeof v === 'number' && Number.isFinite(v) ? v : fb
      }
      const params = {
        ...WATERCOLOR_DEFAULTS,
        bleed: num('bleed', WATERCOLOR_DEFAULTS.bleed),
        dryingRate: num('dryingRate', WATERCOLOR_DEFAULTS.dryingRate),
        capillaryRadius: num('capillaryRadius', WATERCOLOR_DEFAULTS.capillaryRadius),
        cellThreshold: num('cellThreshold', WATERCOLOR_DEFAULTS.cellThreshold),
        cellSoftness: num('cellSoftness', WATERCOLOR_DEFAULTS.cellSoftness),
        cellScale: num('cellScale', WATERCOLOR_DEFAULTS.cellScale),
        cellDepth: num('cellDepth', WATERCOLOR_DEFAULTS.cellDepth),
        cellMode: (bag.cellMode === 'geometric' ? 'geometric' : 'natural'),
        wetness: num('wetness', WATERCOLOR_DEFAULTS.wetness),
        flow: num('flow', WATERCOLOR_DEFAULTS.flow),
      }
      // 20 ticks is enough to show backrun / diffusion character without
      // pushing the per-edit latency past ~100 ms on typical hardware.
      for (let t = 0; t < 20; t++) {
        previewRenderer.tickWetSimulation(previewWetLayerId, 16, params)
      }
      previewRenderer.bakeDryWetLayer(previewWetLayerId)
      previewWetSim.notifyLayerBaked(previewWetLayerId)
    }
    previewEngine.requestRender()
  }

  const sampleStroke = (): NormalizedInputSample[] => {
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
      // Tilt arcs from -1 to +1 for tilt-driven curves; direction is derived
      // by the engine from successive samples so we don't need to set it.
      const tiltX = (t - 0.5) * 2
      out.push({
        pointerId: 1,
        pointerType: 'pen',
        phase: i === 0 ? 'begin' : (i === N - 1 ? 'end' : 'move'),
        x, y,
        timestamp: i * 12,
        pressure,
        tiltX,
        tiltY: 0,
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
    subtitle.textContent = `Editing: ${workingDef.name}${workingDef.family ? ` · ${workingDef.family}` : ''}`
    renderControls()
    initPreviewIfNeeded()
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

  // ---- mutation helper ----
  const mutate = (edit: (def: BrushDefinition) => BrushDefinition): void => {
    if (!workingDef) return
    workingDef = edit(workingDef)
    schedulePreview()
  }

  let uploadCounter = 0
  const nextUploadRef = (prefix: 'shape' | 'texture'): string => {
    uploadCounter++
    // Stable within a session, unique across uploads. Survives round-trip via
    // AssetRegistry even though the data blob isn't embedded in the manifest.
    return `user-${prefix}-${Date.now().toString(36)}-${uploadCounter}`
  }

  // Reads a File → ImageBitmap → BrushTextureSource. The wrapper lets the GL
  // backend upload the bitmap directly (no copy through ImageData), which
  // matters for larger PNGs.
  const readFileAsBitmap = async (file: File): Promise<BrushTextureSource> => {
    const bitmap = await createImageBitmap(file, { premultiplyAlpha: 'none' })
    return { kind: 'image-bitmap', bitmap }
  }

  const uploadAndApply = async (file: File, kind: 'shape' | 'texture'): Promise<void> => {
    try {
      const source = await readFileAsBitmap(file)
      const ref = nextUploadRef(kind)
      // Host-side registration (main drawing canvas) and preview-engine
      // registration (this panel's live preview) both need the GPU upload.
      onAssetUpload({ ref, kind, source })
      previewEngine.registerBrushAsset({ ref, kind, source })
      // Point the working brush at the new asset. For shape, force kind
      // 'custom'; for texture, force kind 'custom' + default mapping.
      if (kind === 'shape') {
        mutate(d => ({ ...d, shape: { ...d.shape, kind: 'custom', assetRef: ref } }))
      } else {
        mutate(d => ({
          ...d,
          texture: {
            kind: 'custom',
            mapping: d.texture?.mapping ?? 'rolling',
            scale: d.texture?.scale ?? 1,
            assetRef: ref,
          },
        }))
      }
      renderControls()
    } catch (err) {
      const msg = (err as Error).message
      window.alert(`Could not load PNG: ${msg}`)
    }
  }

  /** Reset a single section back to the saved preset for that section only. */
  const resetSection = (
    section: 'stamp' | 'path' | 'shape' | 'dynamics' | 'texture' | 'composite' | 'material',
  ): void => {
    if (!workingDef || !activeBrushId) return
    const original = workbench.getOriginal(activeBrushId)
    workingDef = applySectionFromOriginal(workingDef, original, section)
    renderControls()
    schedulePreview()
  }

  // ---- control builders ----
  const renderControls = (): void => {
    if (!workingDef) return
    controls.innerHTML = ''

    // Tab bar — only one group's controls show at a time. Keeps the panel
    // short enough to read on phone screens and lets complex groups
    // (Watercolor has 19 knobs) breathe without competing for vertical
    // space with Stamp / Path / Shape.
    const hasMaterial = workingDef.material?.family === 'watercolor'
    const allTabs: ReadonlyArray<{ id: TabId; label: string }> = [
      { id: 'stamp', label: 'Stamp' },
      { id: 'path', label: 'Path' },
      { id: 'shape', label: 'Shape' },
      { id: 'dynamics', label: 'Dynamics' },
      { id: 'texture', label: 'Texture' },
      { id: 'composite', label: 'Composite' },
      ...(hasMaterial ? [{ id: 'material' as TabId, label: 'Watercolor' }] : []),
    ]
    if (!allTabs.some(t => t.id === activeTab)) activeTab = 'stamp'

    const tabBar = document.createElement('div')
    tabBar.className = 'panel-tabs'
    tabBar.setAttribute('role', 'tablist')
    for (const t of allTabs) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'panel-tab' + (t.id === activeTab ? ' active' : '')
      btn.setAttribute('role', 'tab')
      btn.setAttribute('aria-selected', t.id === activeTab ? 'true' : 'false')
      btn.textContent = t.label
      btn.addEventListener('click', () => {
        activeTab = t.id
        renderControls()
      })
      tabBar.appendChild(btn)
    }
    controls.appendChild(tabBar)

    const groupByTab: Record<TabId, () => HTMLElement> = {
      stamp: stampGroup,
      path: pathGroup,
      shape: shapeGroup,
      dynamics: dynamicsGroup,
      texture: textureGroup,
      composite: compositeGroup,
      material: materialGroup,
    }
    controls.appendChild(groupByTab[activeTab]())
  }

  const sectionGroup = (
    title: string,
    section: 'stamp' | 'path' | 'shape' | 'dynamics' | 'texture' | 'composite' | 'material',
  ): HTMLElement => {
    const wrap = document.createElement('div')
    wrap.className = 'control-group'
    const header = document.createElement('div')
    header.className = 'group-header'
    const h = document.createElement('h3')
    h.textContent = title
    const reset = document.createElement('button')
    reset.type = 'button'
    reset.className = 'group-reset'
    reset.textContent = 'Reset'
    reset.addEventListener('click', () => resetSection(section))
    header.appendChild(h)
    header.appendChild(reset)
    wrap.appendChild(header)
    return wrap
  }

  // Wraps a control row with an optional plain-language description. The
  // description sits on its own line below the control so it doesn't
  // compete with the slider for horizontal space on mobile. Muted styling
  // keeps it out of the way once the reader knows what each knob does.
  const wrapWithDescription = (row: HTMLElement, description: string | undefined): HTMLElement => {
    if (!description) return row
    const wrap = document.createElement('div')
    wrap.className = 'control-row-wrap'
    wrap.appendChild(row)
    const desc = document.createElement('div')
    desc.className = 'control-desc'
    desc.textContent = description
    wrap.appendChild(desc)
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
    description?: string,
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
    return wrapWithDescription(row, description)
  }

  const checkboxRow = (
    label: string,
    checked: boolean,
    onChange: (v: boolean) => void,
    description?: string,
  ): HTMLElement => {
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
    return wrapWithDescription(row, description)
  }

  // "Upload PNG" action row. Shows the current assetRef (if set) so users can
  // tell the upload stuck; hidden file input avoids the default file-upload
  // chrome taking all the available width.
  const uploadRow = (
    label: string,
    currentRef: string | undefined,
    onFile: (file: File) => void,
  ): HTMLElement => {
    const row = document.createElement('div')
    row.className = 'control-row'
    const lbl = document.createElement('label')
    lbl.textContent = label
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'group-reset'
    btn.textContent = currentRef ? 'Replace…' : 'Choose file…'
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/png,image/jpeg,image/webp'
    input.style.display = 'none'
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      if (file) onFile(file)
      input.value = ''
    })
    btn.addEventListener('click', () => input.click())
    const status = document.createElement('span')
    status.className = 'val'
    status.textContent = currentRef ? currentRef.replace(/^user-[a-z]+-/, '').slice(0, 10) : '—'
    status.title = currentRef ?? 'no asset'
    row.appendChild(lbl)
    row.appendChild(btn)
    row.appendChild(status)
    row.appendChild(input)
    return row
  }

  const selectRow = (
    label: string,
    value: string,
    options: readonly { value: string; label: string }[],
    onChange: (v: string) => void,
    description?: string,
  ): HTMLElement => {
    const row = document.createElement('div')
    row.className = 'control-row'
    const lbl = document.createElement('label')
    lbl.textContent = label
    const sel = document.createElement('select')
    for (const o of options) {
      const opt = document.createElement('option')
      opt.value = o.value
      opt.textContent = o.label
      if (o.value === value) opt.selected = true
      sel.appendChild(opt)
    }
    sel.addEventListener('change', () => onChange(sel.value))
    row.appendChild(lbl)
    row.appendChild(sel)
    row.appendChild(document.createElement('span'))
    return wrapWithDescription(row, description)
  }

  const stampGroup = (): HTMLElement => {
    const g = sectionGroup('Stamp', 'stamp')
    g.appendChild(sliderRow(
      'Size', workingDef!.stamp.size, 1, 200, 1,
      v => mutate(d => ({ ...d, stamp: { ...d.stamp, size: v } })),
      v => `${Math.round(v)}px`,
      'Diameter of each stamp in pixels. The master "how thick is the stroke" knob.',
    ))
    g.appendChild(sliderRow(
      'Opacity', workingDef!.stamp.opacity, 0.05, 1, 0.01,
      v => mutate(d => ({ ...d, stamp: { ...d.stamp, opacity: v } })),
      v => `${Math.round(v * 100)}%`,
      'Alpha multiplier applied to every stamp before compositing. Lower = more translucent.',
    ))
    return g
  }

  const pathGroup = (): HTMLElement => {
    const g = sectionGroup('Path', 'path')
    g.appendChild(selectRow(
      'Smoothing mode',
      workingDef!.path.smoothing.mode,
      SMOOTHING_MODES,
      v => mutate(d => ({
        ...d,
        path: { ...d.path, smoothing: { ...d.path.smoothing, mode: v as BrushSmoothingMode } },
      })),
      'Algorithm for smoothing the input path. None = raw pointer; EMA = simple lag; Catmull/Bezier = curve-fitted; Hybrid = blended.',
    ))
    g.appendChild(sliderRow(
      'Smoothing amount', workingDef!.path.smoothing.amount ?? 0, 0, 0.95, 0.01,
      v => mutate(d => ({
        ...d,
        path: { ...d.path, smoothing: { ...d.path.smoothing, amount: v } },
      })),
      v => v.toFixed(2),
      'How aggressively the path is smoothed. 0 = raw shaky input, 0.95 = heavy lag.',
    ))
    g.appendChild(sliderRow(
      'Spacing', workingDef!.path.spacing.base, 0.04, 0.5, 0.01,
      v => mutate(d => ({
        ...d,
        path: { ...d.path, spacing: { ...d.path.spacing, base: v } },
      })),
      v => v.toFixed(2),
      'Stamp spacing as a fraction of stamp size. Low = solid ribbon, high = visibly dotted line.',
    ))
    g.appendChild(sliderRow(
      'Min distance', workingDef!.path.spacing.minDistance, 0, 5, 0.1,
      v => mutate(d => ({
        ...d,
        path: { ...d.path, spacing: { ...d.path.spacing, minDistance: v } },
      })),
      v => `${v.toFixed(1)}px`,
      'Hard floor on pixel distance between stamps. Prevents over-dense overlap for slow pointer moves.',
    ))
    g.appendChild(checkboxRow(
      'Dynamic spacing',
      workingDef!.path.spacing.dynamic?.enabled ?? false,
      v => mutate(d => ({
        ...d,
        path: {
          ...d.path,
          spacing: {
            ...d.path.spacing,
            dynamic: v ? { enabled: true, minFactor: 0.4 } : { enabled: false },
          },
        },
      })),
      'When on, spacing tightens under pressure so hard presses lay down denser strokes.',
    ))
    return g
  }

  const shapeGroup = (): HTMLElement => {
    const g = sectionGroup('Shape', 'shape')
    g.appendChild(selectRow(
      'Silhouette',
      workingDef!.shape.kind,
      [
        { value: 'soft-circle', label: 'Soft circle' },
        { value: 'circle', label: 'Circle (hard)' },
        { value: 'rectangle', label: 'Rectangle' },
        { value: 'ring', label: 'Ring' },
        { value: 'custom', label: 'Custom (PNG)' },
      ],
      v => mutate(d => ({
        ...d,
        shape: { ...d.shape, kind: v as BrushDefinition['shape']['kind'] },
      })),
      'Stamp outline. Soft/hard circle, rectangle, ring, or your own PNG mask.',
    ))
    g.appendChild(uploadRow(
      'Upload shape PNG',
      workingDef!.shape.kind === 'custom' ? workingDef!.shape.assetRef : undefined,
      file => uploadAndApply(file, 'shape'),
    ))
    g.appendChild(sliderRow(
      'Hardness', workingDef!.shape.hardness ?? 0.5, 0, 1, 0.01,
      v => mutate(d => ({ ...d, shape: { ...d.shape, hardness: v } })),
      v => v.toFixed(2),
      'Edge falloff for soft-circle shapes. 0 = fully blurred halo, 1 = sharp disc.',
    ))
    g.appendChild(sliderRow(
      'Roundness', workingDef!.shape.aspectRatio ?? 1, 0.1, 1, 0.01,
      v => mutate(d => ({ ...d, shape: { ...d.shape, aspectRatio: v } })),
      v => `${(v * 100).toFixed(0)}%`,
      'Width : height ratio. 100% = circle. Lower = flattened stamp (calligraphy nib).',
    ))
    g.appendChild(sliderRow(
      'Angle',
      Math.round(((workingDef!.shape.rotation ?? 0) * 180) / Math.PI),
      -180, 180, 1,
      v => mutate(d => ({ ...d, shape: { ...d.shape, rotation: (v * Math.PI) / 180 } })),
      v => `${Math.round(v)}°`,
      'Stamp rotation. Most visible when roundness is below 100% (otherwise a circle looks the same rotated).',
    ))
    g.appendChild(sliderRow(
      'Scatter (jitter X/Y)', workingDef!.dynamics?.jitter?.position ?? 0, 0, 2, 0.05,
      v => mutate(d => ({
        ...d,
        dynamics: { ...(d.dynamics ?? {}), jitter: { ...(d.dynamics?.jitter ?? {}), position: v } },
      })),
      v => v.toFixed(2),
      'Random per-stamp position offset in stamp-size units. 0 = on-path. 2 = wide scatter.',
    ))
    return g
  }

  const DYNAMICS_DESCRIPTIONS: Readonly<Record<string, string>> = {
    'pressure → size': 'Harder presses make stamps larger.',
    'pressure → opacity': 'Harder presses make stamps darker.',
    'speed → size': 'Faster pointer moves make stamps larger (or smaller, via curve).',
    'speed → opacity': 'Faster pointer moves change stamp opacity.',
    'direction → rotation': 'Stamps rotate to follow stroke direction.',
    'tilt-x → scatter': 'Pen tilt (left/right) scatters stamps perpendicular to the stroke.',
  }

  const dynamicsGroup = (): HTMLElement => {
    const g = sectionGroup('Dynamics curves', 'dynamics')
    const note = document.createElement('p')
    note.style.color = 'var(--text-muted)'
    note.style.fontSize = '11px'
    note.style.margin = '0 0 8px 0'
    note.textContent = 'Toggle source→target curves. Each maps a pointer input to a stamp property.'
    g.appendChild(note)
    for (const row of DYNAMICS_ROWS) {
      const enabled = curveEnabled(row.source, row.target)
      const key = `${row.source} → ${row.target}`
      g.appendChild(checkboxRow(
        key,
        enabled,
        v => mutate(d => toggleCurve(d, row.source, row.target, v)),
        DYNAMICS_DESCRIPTIONS[key],
      ))
    }
    g.appendChild(sliderRow(
      'Size jitter', workingDef!.dynamics?.jitter?.size ?? 0, 0, 1, 0.01,
      v => mutate(d => ({
        ...d,
        dynamics: { ...(d.dynamics ?? {}), jitter: { ...(d.dynamics?.jitter ?? {}), size: v } },
      })),
      v => v.toFixed(2),
      'Random size variation per stamp. 0 = uniform. 1 = chaotic size spread.',
    ))
    g.appendChild(sliderRow(
      'Opacity jitter', workingDef!.dynamics?.jitter?.opacity ?? 0, 0, 1, 0.01,
      v => mutate(d => ({
        ...d,
        dynamics: { ...(d.dynamics ?? {}), jitter: { ...(d.dynamics?.jitter ?? {}), opacity: v } },
      })),
      v => v.toFixed(2),
      'Random alpha variation per stamp. Produces a speckled / flickering look.',
    ))
    g.appendChild(sliderRow(
      'Rotation jitter', workingDef!.dynamics?.jitter?.rotation ?? 0, 0, Math.PI, 0.01,
      v => mutate(d => ({
        ...d,
        dynamics: { ...(d.dynamics ?? {}), jitter: { ...(d.dynamics?.jitter ?? {}), rotation: v } },
      })),
      v => `${((v * 180) / Math.PI).toFixed(0)}°`,
      'Random rotation per stamp (radians). Most visible with flat/non-circle shapes.',
    ))
    return g
  }

  const textureGroup = (): HTMLElement => {
    const g = sectionGroup('Texture', 'texture')
    const enabled = !!workingDef!.texture && workingDef!.texture.kind !== 'none'
    g.appendChild(checkboxRow(
      'Enabled',
      enabled,
      v => {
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
      },
      'Multiplies each stamp\'s alpha by a tiling texture. Gives strokes a grainy / patterned feel.',
    ))
    if (enabled) {
      const t = workingDef!.texture!
      g.appendChild(selectRow(
        'Pattern',
        t.kind,
        TEXTURE_KINDS,
        v => mutate(d => ({
          ...d,
          texture: {
            ...(d.texture ?? { mapping: 'rolling' }),
            kind: v as Exclude<BrushTextureKind, 'none'>,
            mapping: d.texture?.mapping ?? 'rolling',
            ...(v === 'custom' ? { assetRef: 'demo-noise' } : {}),
          },
        })),
        'Built-in pattern (grain / weave / dots) or a custom uploaded PNG.',
      ))
      g.appendChild(selectRow(
        'Mapping',
        t.mapping,
        TEXTURE_MAPPINGS,
        v => mutate(d => ({
          ...d,
          texture: {
            ...(d.texture ?? { kind: 'grain' }),
            mapping: v as BrushTextureMapping,
            kind: d.texture?.kind ?? 'grain',
          },
        })),
        'How texture UVs bind. Rolling = moves with brush; per-stamp = resets each stamp; per-stroke = same within a stroke.',
      ))
      g.appendChild(sliderRow(
        'Scale', t.scale ?? 1, 0.25, 4, 0.05,
        v => mutate(d => ({
          ...d,
          texture: {
            ...(d.texture ?? { kind: 'grain', mapping: 'rolling' }),
            scale: v,
          },
        })),
        v => v.toFixed(2),
        'Texture frequency. Low = large pattern. High = tight / fine repeat.',
      ))
      g.appendChild(uploadRow(
        'Upload texture PNG',
        t.kind === 'custom' ? t.assetRef : undefined,
        file => uploadAndApply(file, 'texture'),
      ))
    }
    return g
  }

  const compositeGroup = (): HTMLElement => {
    const g = sectionGroup('Composite', 'composite')
    g.appendChild(sliderRow(
      'Stroke opacity', workingDef!.composite?.strokeOpacity ?? 1, 0.05, 1, 0.01,
      v => mutate(d => ({
        ...d,
        composite: { ...(d.composite ?? {}), strokeOpacity: v },
      })),
      v => `${Math.round(v * 100)}%`,
      'Whole-stroke alpha applied when the active stroke flattens into the layer. Lets soft strokes build up gradually.',
    ))
    g.appendChild(selectRow(
      'Blend mode',
      workingDef!.composite?.blendMode ?? 'normal',
      BLEND_MODES.map(m => ({ value: m, label: m })),
      v => mutate(d => ({
        ...d,
        composite: { ...(d.composite ?? {}), blendMode: v },
      })),
      'How the stroke combines with layers below. Normal = standard paint. Multiply = darkens. Screen = lightens. Destination-out = erase.',
    ))
    return g
  }

  // ---- Material (watercolor) controls ------------------------------------
  // Reads numeric fields out of the brush's `material.params` dict
  // (open-ended Record<string, unknown>). Phase 1 defaults supplied by the
  // wet-simulation module; presets may override any subset.
  const matParam = (key: string, fallback: number): number => {
    const params = workingDef?.material?.params as Record<string, unknown> | undefined
    const v = params?.[key]
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback
  }
  const matString = (key: string, fallback: string): string => {
    const params = workingDef?.material?.params as Record<string, unknown> | undefined
    const v = params?.[key]
    return typeof v === 'string' && v.length > 0 ? v : fallback
  }

  const setMatParam = (key: string, value: number | string) => (d: BrushDefinition): BrushDefinition => {
    const prev = (d.material?.params as Record<string, unknown> | undefined) ?? {}
    return {
      ...d,
      material: {
        family: d.material?.family ?? 'watercolor',
        params: { ...prev, [key]: value },
      },
    }
  }

  const subHeader = (label: string): HTMLElement => {
    const h = document.createElement('h4')
    h.className = 'subgroup-heading'
    h.textContent = label
    return h
  }

  const materialGroup = (): HTMLElement => {
    const g = sectionGroup('Watercolor', 'material')

    // ---- Water -----------------------------------------------------------
    g.appendChild(subHeader('Water'))
    g.appendChild(sliderRow(
      'Flow (water per stamp)', matParam('flow', 0.7), 0, 1, 0.01,
      v => mutate(setMatParam('flow', v)),
      v => v.toFixed(2),
      'How much water each stamp drops on the paper. Low = dry-brush, fast dry. High = pooling, wider bleed halo.',
    ))
    g.appendChild(sliderRow(
      'Wetness (paper moisture)', matParam('wetness', 0.8), 0, 1, 0.01,
      v => mutate(setMatParam('wetness', v)),
      v => v.toFixed(2),
      'How saturated the paper fibers get. Low = sharp stroke, no feathering. High = paper soaked, pigment keeps spreading.',
    ))
    g.appendChild(sliderRow(
      'Dilution', matParam('dilution', 0.3), 0, 1, 0.01,
      v => mutate(setMatParam('dilution', v)),
      v => v.toFixed(2),
      'Water-to-pigment ratio. Low = creamy saturated paint. High = watery wash, pale color.',
    ))

    // ---- Pigment ---------------------------------------------------------
    g.appendChild(subHeader('Pigment'))
    g.appendChild(selectRow(
      'Pigment preset', matString('pigmentKS', 'custom-rgb'),
      [
        { value: 'custom-rgb', label: 'Custom (from color picker)' },
        { value: 'generic', label: 'Generic' },
        { value: 'ultramarine', label: 'Ultramarine' },
        { value: 'burnt-sienna', label: 'Burnt Sienna' },
        { value: 'phthalo-blue', label: 'Phthalo Blue' },
        { value: 'cadmium-red', label: 'Cadmium Red' },
        { value: 'hansa-yellow', label: 'Hansa Yellow' },
        { value: 'ivory-black', label: 'Ivory Black' },
        { value: 'titanium-white', label: 'Titanium White' },
      ],
      v => mutate(setMatParam('pigmentKS', v)),
      'Which real pigment to simulate. "Custom" uses your picked color. Named presets (ultramarine, phthalo, etc.) OVERRIDE the picker with that pigment\'s hand-tuned K/S.',
    ))
    g.appendChild(sliderRow(
      'Pigment load', matParam('pigmentLoad', 0.6), 0, 1, 0.01,
      v => mutate(setMatParam('pigmentLoad', v)),
      v => v.toFixed(2),
      'How much color each stamp lays down. The main "amount of paint" knob. Low = pale tint. High = dense saturated stroke.',
    ))
    g.appendChild(sliderRow(
      'Pigment density', matParam('pigmentDensity', 1.0), 0.2, 3, 0.05,
      v => mutate(setMatParam('pigmentDensity', v)),
      v => v.toFixed(2),
      'How opaque / stain-like the pigment is. Low = translucent (glazes beautifully). High = chalky, punchy.',
    ))
    g.appendChild(sliderRow(
      'Deposit rate', matParam('depositRate', 0.6), 0, 1, 0.01,
      v => mutate(setMatParam('depositRate', v)),
      v => v.toFixed(2),
      'Fraction of the brush\'s pigment that actually transfers per stamp. Low = skims / skates. High = dumps all its paint.',
    ))
    g.appendChild(sliderRow(
      'Pickup (from wet layer)', matParam('pickup', 0.2), 0, 1, 0.01,
      v => mutate(setMatParam('pickup', v)),
      v => v.toFixed(2),
      'How much of the existing wet pigment under each stamp the brush absorbs. 0 = clean overpaint. 1 = muddies into underlayer color.',
    ))
    g.appendChild(sliderRow(
      'Staining (resists lift)', matParam('pigmentStaining', 0.4), 0, 1, 0.01,
      v => mutate(setMatParam('pigmentStaining', v)),
      v => v.toFixed(2),
      'How strongly dried pigment resists being lifted by a wet brush. 0 = cobalt-like, lifts easily. 1 = phthalo-like, permanent stain.',
    ))

    // ---- Paper -----------------------------------------------------------
    g.appendChild(subHeader('Paper'))
    g.appendChild(sliderRow(
      'Paper grain strength', matParam('paperGrainStrength', 0.5), 0, 1, 0.01,
      v => mutate(setMatParam('paperGrainStrength', v)),
      v => v.toFixed(2),
      'How strongly paper peaks / valleys modulate stamp coverage. 0 = paper invisible. 1 = paper tooth dominates the stroke.',
    ))
    g.appendChild(sliderRow(
      'Paper tooth', matParam('paperTooth', 0.4), 0, 1, 0.01,
      v => mutate(setMatParam('paperTooth', v)),
      v => v.toFixed(2),
      'Bias for pigment settling into paper valleys. Works with grain strength to give the grainy rough-paper look. (Partially wired — full valley settlement lands in Phase 7.)',
    ))

    // ---- Movement --------------------------------------------------------
    g.appendChild(subHeader('Movement'))
    g.appendChild(sliderRow(
      'Bleed (advection)', matParam('bleed', 0.5), 0, 1, 0.01,
      v => mutate(setMatParam('bleed', v)),
      v => v.toFixed(2),
      'How fast pigment travels through standing water per sim tick. Low = pigment stays put. High = visibly drifts across the stroke.',
    ))
    g.appendChild(sliderRow(
      'Capillary radius', matParam('capillaryRadius', 1.5), 0.5, 4, 0.05,
      v => mutate(setMatParam('capillaryRadius', v)),
      v => `${v.toFixed(2)}px`,
      'Diffusion kernel reach in pixels — the "feather width" of the soft edge. Low = tight feather. High = broad fuzzy halo.',
    ))
    g.appendChild(sliderRow(
      'Backrun strength', matParam('backrunStrength', 0.4), 0, 1, 0.01,
      v => mutate(setMatParam('backrunStrength', v)),
      v => v.toFixed(2),
      'How hard water gets pushed back into drying areas, creating "cauliflower" blooms. Pair with slow drying for dramatic blooms.',
    ))
    g.appendChild(selectRow(
      'Cell mode', matString('cellMode', 'natural'),
      [
        { value: 'natural', label: 'Natural (smooth)' },
        { value: 'geometric', label: 'Geometric (islands)' },
      ],
      v => mutate(setMatParam('cellMode', v)),
      'Boundary gating style for drying cells. Natural blends wet edges; Geometric restores hard island-like groupings.',
    ))
    g.appendChild(sliderRow(
      'Cell size', matParam('cellScale', 1.0), 0.5, 3, 0.05,
      v => mutate(setMatParam('cellScale', v)),
      v => `${v.toFixed(2)}x`,
      'Scales the wet-neighborhood footprint used by diffusion/capillary passes. Higher values produce larger cell structures.',
    ))
    g.appendChild(sliderRow(
      'Cell threshold', matParam('cellThreshold', 0.5), 0.05, 0.95, 0.01,
      v => mutate(setMatParam('cellThreshold', v)),
      v => v.toFixed(2),
      'Wetness cutoff that decides where the cell boundary lives. Lower = broader active wet zones; higher = tighter islands.',
    ))
    g.appendChild(sliderRow(
      'Cell softness', matParam('cellSoftness', 0.12), 0.01, 0.35, 0.01,
      v => mutate(setMatParam('cellSoftness', v)),
      v => v.toFixed(2),
      'Transition width around the cell threshold. Low = crisper edges, high = smoother fades.',
    ))
    g.appendChild(sliderRow(
      'Cell depth', matParam('cellDepth', 1.0), 0, 1, 0.01,
      v => mutate(setMatParam('cellDepth', v)),
      v => v.toFixed(2),
      'How strongly the geometric gate is enforced. In geometric mode, 1 keeps hard island separation; lower values soften/flatten the cells.',
    ))

    // ---- Drying & Edges --------------------------------------------------
    g.appendChild(subHeader('Drying & edges'))
    g.appendChild(sliderRow(
      'Drying rate', matParam('dryingRate', 0.3), 0, 1, 0.01,
      v => mutate(setMatParam('dryingRate', v)),
      v => v.toFixed(2),
      'How fast water evaporates. Low = painterly, long time for spread/blooms. High = instant dry, stroke stays sharp.',
    ))
    g.appendChild(sliderRow(
      'Edge darkening', matParam('edgeDarkening', 0.6), 0, 1, 0.01,
      v => mutate(setMatParam('edgeDarkening', v)),
      v => v.toFixed(2),
      'Amplifies pigment at the stroke silhouette — the classic watercolor dark rim. 0 = flat interior. 1 = dramatic outline.',
    ))
    g.appendChild(sliderRow(
      'Granulation', matParam('granulation', 0.3), 0, 1, 0.01,
      v => mutate(setMatParam('granulation', v)),
      v => v.toFixed(2),
      'How much pigment settles into paper troughs as water evaporates. Low = even wash. High = speckled, sedimented (ultramarine / cerulean look).',
    ))
    g.appendChild(sliderRow(
      'Rewetting (lift dry layer)', matParam('rewetting', 0.5), 0, 1, 0.01,
      v => mutate(setMatParam('rewetting', v)),
      v => v.toFixed(2),
      'How much the wet brush lifts dry pigment off the layer back into the sim. 0 = ignores dry pigment. 1 = fully lifts and remixes.',
    ))

    // ---- Advanced --------------------------------------------------------
    g.appendChild(subHeader('Advanced (forward-compat)'))
    g.appendChild(sliderRow(
      'Surface tension', matParam('surfaceTension', 0.7), 0, 1, 0.01,
      v => mutate(setMatParam('surfaceTension', v)),
      v => v.toFixed(2),
      'Declared in the param schema but NOT yet wired into any shader. Changing it does nothing visible today. Phase 7 will wire it as a wet-edge cohesion term.',
    ))
    const note = document.createElement('p')
    note.className = 'subgroup-note'
    note.textContent = 'Sheet-level params (paper id, paper scale, absorbency, initial wetness) live on the layer, not the brush. Edit them via the layer settings when creating the layer.'
    g.appendChild(note)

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
    if (enabled) curves.push(defaultCurveFor(source, target))
    return {
      ...def,
      dynamics: { ...(def.dynamics ?? {}), curves },
    }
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

const applySectionFromOriginal = (
  current: BrushDefinition,
  original: BrushDefinition,
  section: 'stamp' | 'path' | 'shape' | 'dynamics' | 'texture' | 'composite' | 'material',
): BrushDefinition => {
  switch (section) {
    case 'stamp':
      return { ...current, stamp: original.stamp }
    case 'path':
      return { ...current, path: original.path }
    case 'shape':
      return { ...current, shape: original.shape }
    case 'dynamics': {
      const next = { ...current }
      if (original.dynamics) next.dynamics = original.dynamics
      else delete (next as { dynamics?: unknown }).dynamics
      return next
    }
    case 'texture': {
      const next = { ...current }
      if (original.texture) next.texture = original.texture
      else delete (next as { texture?: unknown }).texture
      return next
    }
    case 'composite': {
      const next = { ...current }
      if (original.composite) next.composite = original.composite
      else delete (next as { composite?: unknown }).composite
      return next
    }
    case 'material': {
      const next = { ...current }
      if (original.material) next.material = original.material
      else delete (next as { material?: unknown }).material
      return next
    }
  }
}

const byId = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`brush-settings-panel: missing #${id}`)
  return el as T
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
