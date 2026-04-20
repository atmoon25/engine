import {
  createDrawingEngine,
  documentId,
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
  const previewRenderer = createWebGLRenderer()
  const previewEngine = createDrawingEngine({ renderer: previewRenderer })
  let previewLayerId: LayerId | null = null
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
    initPreviewIfNeeded()
    sizePreviewCanvas()
    const reg = previewEngine.registerBrush(workingDef)
    if (!reg.ok) return
    clearPreview()
    const samples = sampleStroke()
    const r = previewEngine.beginStroke({
      brushId: workingDef.id,
      color: { r: 0.13, g: 0.13, b: 0.13, a: 1 },
      toolMode: workingDef.id === 'preset-eraser' ? 'erase' : 'draw',
      layerId: previewLayerId,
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
    return row
  }

  const stampGroup = (): HTMLElement => {
    const g = sectionGroup('Stamp', 'stamp')
    g.appendChild(sliderRow(
      'Size', workingDef!.stamp.size, 1, 100, 1,
      v => mutate(d => ({ ...d, stamp: { ...d.stamp, size: v } })),
      v => `${Math.round(v)}px`,
    ))
    g.appendChild(sliderRow(
      'Opacity', workingDef!.stamp.opacity, 0.05, 1, 0.01,
      v => mutate(d => ({ ...d, stamp: { ...d.stamp, opacity: v } })),
      v => `${Math.round(v * 100)}%`,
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
    ))
    g.appendChild(sliderRow(
      'Smoothing amount', workingDef!.path.smoothing.amount ?? 0, 0, 0.95, 0.01,
      v => mutate(d => ({
        ...d,
        path: { ...d.path, smoothing: { ...d.path.smoothing, amount: v } },
      })),
    ))
    g.appendChild(sliderRow(
      'Spacing', workingDef!.path.spacing.base, 0.04, 0.5, 0.01,
      v => mutate(d => ({
        ...d,
        path: { ...d.path, spacing: { ...d.path.spacing, base: v } },
      })),
    ))
    g.appendChild(sliderRow(
      'Min distance', workingDef!.path.spacing.minDistance, 0, 5, 0.1,
      v => mutate(d => ({
        ...d,
        path: { ...d.path, spacing: { ...d.path.spacing, minDistance: v } },
      })),
      v => `${v.toFixed(1)}px`,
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
    ))
    g.appendChild(uploadRow(
      'Upload shape PNG',
      workingDef!.shape.kind === 'custom' ? workingDef!.shape.assetRef : undefined,
      file => uploadAndApply(file, 'shape'),
    ))
    g.appendChild(sliderRow(
      'Hardness', workingDef!.shape.hardness ?? 0.5, 0, 1, 0.01,
      v => mutate(d => ({ ...d, shape: { ...d.shape, hardness: v } })),
    ))
    g.appendChild(sliderRow(
      'Roundness', workingDef!.shape.aspectRatio ?? 1, 0.1, 1, 0.01,
      v => mutate(d => ({ ...d, shape: { ...d.shape, aspectRatio: v } })),
      v => `${(v * 100).toFixed(0)}%`,
    ))
    g.appendChild(sliderRow(
      'Angle',
      Math.round(((workingDef!.shape.rotation ?? 0) * 180) / Math.PI),
      -180, 180, 1,
      v => mutate(d => ({ ...d, shape: { ...d.shape, rotation: (v * Math.PI) / 180 } })),
      v => `${Math.round(v)}°`,
    ))
    g.appendChild(sliderRow(
      'Scatter (jitter X/Y)', workingDef!.dynamics?.jitter?.position ?? 0, 0, 2, 0.05,
      v => mutate(d => ({
        ...d,
        dynamics: { ...(d.dynamics ?? {}), jitter: { ...(d.dynamics?.jitter ?? {}), position: v } },
      })),
    ))
    return g
  }

  const dynamicsGroup = (): HTMLElement => {
    const g = sectionGroup('Dynamics curves', 'dynamics')
    const note = document.createElement('p')
    note.style.color = 'var(--text-muted)'
    note.style.fontSize = '11px'
    note.style.margin = '0 0 8px 0'
    note.textContent = 'Toggle source→target curves. Default ramps below; replay to compare.'
    g.appendChild(note)
    for (const row of DYNAMICS_ROWS) {
      const enabled = curveEnabled(row.source, row.target)
      g.appendChild(checkboxRow(
        `${row.source} → ${row.target}`,
        enabled,
        v => mutate(d => toggleCurve(d, row.source, row.target, v)),
      ))
    }
    g.appendChild(sliderRow(
      'Size jitter', workingDef!.dynamics?.jitter?.size ?? 0, 0, 1, 0.01,
      v => mutate(d => ({
        ...d,
        dynamics: { ...(d.dynamics ?? {}), jitter: { ...(d.dynamics?.jitter ?? {}), size: v } },
      })),
    ))
    g.appendChild(sliderRow(
      'Opacity jitter', workingDef!.dynamics?.jitter?.opacity ?? 0, 0, 1, 0.01,
      v => mutate(d => ({
        ...d,
        dynamics: { ...(d.dynamics ?? {}), jitter: { ...(d.dynamics?.jitter ?? {}), opacity: v } },
      })),
    ))
    g.appendChild(sliderRow(
      'Rotation jitter', workingDef!.dynamics?.jitter?.rotation ?? 0, 0, Math.PI, 0.01,
      v => mutate(d => ({
        ...d,
        dynamics: { ...(d.dynamics ?? {}), jitter: { ...(d.dynamics?.jitter ?? {}), rotation: v } },
      })),
    ))
    return g
  }

  const textureGroup = (): HTMLElement => {
    const g = sectionGroup('Texture', 'texture')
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
    ))
    g.appendChild(selectRow(
      'Blend mode',
      workingDef!.composite?.blendMode ?? 'normal',
      BLEND_MODES.map(m => ({ value: m, label: m })),
      v => mutate(d => ({
        ...d,
        composite: { ...(d.composite ?? {}), blendMode: v },
      })),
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
    // How wet is the brush: water volume per stamp (seeds the standing-water
    // channel), paper moisture (gates diffusion), and water-to-pigment ratio.
    g.appendChild(subHeader('Water'))
    g.appendChild(sliderRow(
      'Flow (water per stamp)', matParam('flow', 0.7), 0, 1, 0.01,
      v => mutate(setMatParam('flow', v)),
    ))
    g.appendChild(sliderRow(
      'Wetness (paper moisture)', matParam('wetness', 0.8), 0, 1, 0.01,
      v => mutate(setMatParam('wetness', v)),
    ))
    g.appendChild(sliderRow(
      'Dilution', matParam('dilution', 0.3), 0, 1, 0.01,
      v => mutate(setMatParam('dilution', v)),
    ))

    // ---- Pigment ---------------------------------------------------------
    // How much color, how strongly it stains, and which preset K/S pair.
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
    ))
    g.appendChild(sliderRow(
      'Pigment load', matParam('pigmentLoad', 0.6), 0, 1, 0.01,
      v => mutate(setMatParam('pigmentLoad', v)),
    ))
    g.appendChild(sliderRow(
      'Pigment density', matParam('pigmentDensity', 1.0), 0.2, 3, 0.05,
      v => mutate(setMatParam('pigmentDensity', v)),
    ))
    g.appendChild(sliderRow(
      'Deposit rate', matParam('depositRate', 0.6), 0, 1, 0.01,
      v => mutate(setMatParam('depositRate', v)),
    ))
    g.appendChild(sliderRow(
      'Pickup (from wet layer)', matParam('pickup', 0.2), 0, 1, 0.01,
      v => mutate(setMatParam('pickup', v)),
    ))
    g.appendChild(sliderRow(
      'Staining (resists lift)', matParam('pigmentStaining', 0.4), 0, 1, 0.01,
      v => mutate(setMatParam('pigmentStaining', v)),
    ))

    // ---- Paper -----------------------------------------------------------
    // Sheet-level knobs (paperId/paperScale/absorbency/initialWetness) live
    // on the LAYER, not the brush — brush values for those are ignored at
    // resolve time. Only per-brush paper interaction lives here.
    g.appendChild(subHeader('Paper'))
    g.appendChild(sliderRow(
      'Paper grain strength', matParam('paperGrainStrength', 0.5), 0, 1, 0.01,
      v => mutate(setMatParam('paperGrainStrength', v)),
    ))
    g.appendChild(sliderRow(
      'Paper tooth', matParam('paperTooth', 0.4), 0, 1, 0.01,
      v => mutate(setMatParam('paperTooth', v)),
    ))

    // ---- Movement --------------------------------------------------------
    // How pigment flows after deposit: advection speed, diffusion reach, and
    // backrun force for blooms.
    g.appendChild(subHeader('Movement'))
    g.appendChild(sliderRow(
      'Bleed (advection)', matParam('bleed', 0.5), 0, 1, 0.01,
      v => mutate(setMatParam('bleed', v)),
    ))
    g.appendChild(sliderRow(
      'Capillary radius', matParam('capillaryRadius', 1.5), 0.5, 4, 0.05,
      v => mutate(setMatParam('capillaryRadius', v)),
      v => `${v.toFixed(2)}px`,
    ))
    g.appendChild(sliderRow(
      'Backrun strength', matParam('backrunStrength', 0.4), 0, 1, 0.01,
      v => mutate(setMatParam('backrunStrength', v)),
    ))

    // ---- Drying & Edges --------------------------------------------------
    // Time dynamics (evaporation rate), stroke silhouette (edge-darken),
    // sedimentation (granulation), and wet-on-dry interaction (rewetting).
    g.appendChild(subHeader('Drying & edges'))
    g.appendChild(sliderRow(
      'Drying rate', matParam('dryingRate', 0.3), 0, 1, 0.01,
      v => mutate(setMatParam('dryingRate', v)),
    ))
    g.appendChild(sliderRow(
      'Edge darkening', matParam('edgeDarkening', 0.6), 0, 1, 0.01,
      v => mutate(setMatParam('edgeDarkening', v)),
    ))
    g.appendChild(sliderRow(
      'Granulation', matParam('granulation', 0.3), 0, 1, 0.01,
      v => mutate(setMatParam('granulation', v)),
    ))
    g.appendChild(sliderRow(
      'Rewetting (lift dry layer)', matParam('rewetting', 0.5), 0, 1, 0.01,
      v => mutate(setMatParam('rewetting', v)),
    ))

    // ---- Advanced --------------------------------------------------------
    // surfaceTension is declared in the param schema but not yet wired into
    // any shader pass. Surfaced here so authoring presets can set it and
    // become richer automatically when Phase 7 wires it in.
    g.appendChild(subHeader('Advanced (forward-compat)'))
    g.appendChild(sliderRow(
      'Surface tension', matParam('surfaceTension', 0.7), 0, 1, 0.01,
      v => mutate(setMatParam('surfaceTension', v)),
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
