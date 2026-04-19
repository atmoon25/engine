import {
  createDrawingEngine,
  documentId,
  type BrushDefinition,
  type BrushDynamicsCurve,
  type BrushSmoothingMode,
  type BrushTextureKind,
  type LayerId,
  type NormalizedInputSample,
} from '@drawtopia/engine-core'
import { createWebGLRenderer } from '@drawtopia/engine-renderer-webgl'
import { buildNoiseTexture } from '../brushes/noise-texture.js'
import type { BrushWorkbench } from '../brushes/workbench.js'

/**
 * Visual test grid — every brush property swept across its range at once so a
 * regression in any single value pops out visually. Each cell is a real engine
 * stroke: we clone the selected base preset, mutate one property, register it
 * as a variant brush, and draw a synthesized stroke positioned inside that
 * cell's region of a large isolated document. Labels are DOM overlays so the
 * renderer only has to paint strokes.
 */

type StrokeShape = 'scurve' | 'straight' | 'pressure-ramp'

type TileMutation = (base: BrushDefinition) => BrushDefinition

type Tile = {
  readonly label: string
  readonly mutate: TileMutation
  /** Overlay mode: draw an underlay stroke first so composite modes are visible. */
  readonly underlay?: boolean
}

type Row = {
  readonly section: string
  readonly name: string
  readonly tiles: readonly Tile[]
}

const TILE_W = 180
const TILE_H = 90
const TILE_LABEL_H = 22
const SECTION_HEADING_H = 28
const COLS = 5
const PADDING = 8

const ROWS: readonly Row[] = [
  // ----- Stamp -----
  {
    section: 'Stamp',
    name: 'size',
    tiles: [4, 12, 24, 48, 80].map(v => ({
      label: `${v}px`,
      mutate: d => ({ ...d, stamp: { ...d.stamp, size: v } }),
    })),
  },
  {
    section: 'Stamp',
    name: 'opacity',
    tiles: [0.1, 0.3, 0.5, 0.75, 1.0].map(v => ({
      label: `${Math.round(v * 100)}%`,
      mutate: d => ({ ...d, stamp: { ...d.stamp, opacity: v } }),
    })),
  },

  // ----- Path -----
  {
    section: 'Path',
    name: 'spacing.base',
    tiles: [0.04, 0.08, 0.15, 0.25, 0.4].map(v => ({
      label: v.toFixed(2),
      mutate: d => ({
        ...d,
        path: { ...d.path, spacing: { ...d.path.spacing, base: v } },
      }),
    })),
  },
  {
    section: 'Path',
    name: 'spacing.minDistance',
    tiles: [0, 0.5, 1.0, 2.0, 5.0].map(v => ({
      label: `${v.toFixed(1)}px`,
      mutate: d => ({
        ...d,
        path: { ...d.path, spacing: { ...d.path.spacing, minDistance: v } },
      }),
    })),
  },
  {
    section: 'Path',
    name: 'smoothing.mode',
    tiles: (['none', 'ema', 'catmull', 'bezier', 'hybrid'] as const).map(v => ({
      label: v,
      mutate: (d: BrushDefinition) => ({
        ...d,
        path: {
          ...d.path,
          smoothing: { ...d.path.smoothing, mode: v as BrushSmoothingMode },
        },
      }),
    })),
  },
  {
    section: 'Path',
    name: 'smoothing.amount',
    tiles: [0, 0.25, 0.5, 0.75, 0.95].map(v => ({
      label: v.toFixed(2),
      mutate: d => ({
        ...d,
        path: {
          ...d.path,
          smoothing: { ...d.path.smoothing, amount: v },
        },
      }),
    })),
  },

  // ----- Shape -----
  {
    section: 'Shape',
    name: 'hardness',
    tiles: [0, 0.25, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      mutate: d => ({ ...d, shape: { ...d.shape, hardness: v } }),
    })),
  },
  {
    section: 'Shape',
    name: 'aspectRatio',
    tiles: [0.2, 0.4, 0.6, 0.8, 1.0].map(v => ({
      label: `${Math.round(v * 100)}%`,
      mutate: d => ({ ...d, shape: { ...d.shape, aspectRatio: v } }),
    })),
  },
  {
    section: 'Shape',
    name: 'rotation',
    tiles: [-Math.PI / 2, -Math.PI / 4, 0, Math.PI / 4, Math.PI / 2].map(v => ({
      label: `${Math.round((v * 180) / Math.PI)}°`,
      mutate: d => ({ ...d, shape: { ...d.shape, rotation: v } }),
    })),
  },

  // ----- Texture -----
  {
    section: 'Texture',
    name: 'kind',
    tiles: (
      [
        { kind: 'none', label: 'none' },
        { kind: 'grain', label: 'grain' },
        { kind: 'weave', label: 'weave' },
        { kind: 'dots', label: 'dots' },
        { kind: 'custom', label: 'custom' },
      ] as const
    ).map(({ kind, label }) => ({
      label,
      mutate: (d: BrushDefinition) => withTextureKind(d, kind),
    })),
  },
  {
    section: 'Texture',
    name: 'scale',
    tiles: [0.5, 1.0, 2.0, 4.0].map(v => ({
      label: v.toFixed(1),
      mutate: d => withTextureScale(d, v),
    })),
  },

  // ----- Dynamics -----
  {
    section: 'Dynamics',
    name: 'pressure→size',
    tiles: [0, 0.25, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      mutate: d => ({
        ...d,
        dynamics: {
          ...(d.dynamics ?? {}),
          pressure: { ...(d.dynamics?.pressure ?? {}), sizeInfluence: v },
        },
      }),
    })),
  },
  {
    section: 'Dynamics',
    name: 'pressure→opacity',
    tiles: [0, 0.25, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      mutate: d => ({
        ...d,
        dynamics: {
          ...(d.dynamics ?? {}),
          pressure: { ...(d.dynamics?.pressure ?? {}), opacityInfluence: v },
        },
      }),
    })),
  },
  {
    section: 'Dynamics',
    name: 'tilt-x→rotation',
    tiles: [false, true].map(enabled => ({
      label: enabled ? 'on' : 'off',
      mutate: d => withCurveEnabled(d, 'tilt-x', 'rotation', enabled),
    })),
  },
  {
    section: 'Dynamics',
    name: 'jitter.position',
    tiles: [0, 0.25, 0.5, 1.0, 2.0].map(v => ({
      label: v.toFixed(2),
      mutate: d => withJitter(d, 'position', v),
    })),
  },
  {
    section: 'Dynamics',
    name: 'jitter.size',
    tiles: [0, 0.25, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      mutate: d => withJitter(d, 'size', v),
    })),
  },
  {
    section: 'Dynamics',
    name: 'jitter.opacity',
    tiles: [0, 0.25, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      mutate: d => withJitter(d, 'opacity', v),
    })),
  },
  {
    section: 'Dynamics',
    name: 'jitter.rotation',
    tiles: [0, Math.PI / 8, Math.PI / 4, Math.PI / 2, Math.PI].map(v => ({
      label: `${Math.round((v * 180) / Math.PI)}°`,
      mutate: d => withJitter(d, 'rotation', v),
    })),
  },

  // ----- Composite -----
  {
    section: 'Composite',
    name: 'strokeOpacity',
    tiles: [0.1, 0.3, 0.5, 0.75, 1.0].map(v => ({
      label: `${Math.round(v * 100)}%`,
      mutate: d => ({
        ...d,
        composite: { ...(d.composite ?? {}), strokeOpacity: v },
      }),
    })),
  },
  {
    section: 'Composite',
    name: 'blendMode',
    tiles: (['source-over', 'multiply', 'screen', 'overlay', 'destination-out'] as const).map(
      v => ({
        label: v,
        underlay: true,
        mutate: (d: BrushDefinition) => ({
          ...d,
          composite: { ...(d.composite ?? {}), blendMode: v },
        }),
      }),
    ),
  },
]

export type VisualTestsPanel = {
  /** Render (or re-render) the full grid for the currently selected base preset. */
  refresh(): void
  /** Change the base preset and re-render. */
  setBasePreset(brushId: string): void
  /** Change the synthesized stroke shape and re-render. */
  setStrokeShape(shape: StrokeShape): void
  dispose(): void
}

type WireDeps = {
  readonly workbench: BrushWorkbench
  readonly canvas: HTMLCanvasElement
  readonly labels: HTMLElement
  readonly basePresetSelect: HTMLSelectElement
  readonly strokeShapeSelect: HTMLSelectElement
  readonly replayButton: HTMLButtonElement
  readonly statusEl: HTMLElement
}

export const wireVisualTestsPanel = (deps: WireDeps): VisualTestsPanel => {
  const { workbench, canvas, labels, basePresetSelect, strokeShapeSelect, replayButton, statusEl } = deps

  type Diag = { ok: number; failRegister: number; failBegin: number; failAppend: number; failFinalize: number; errors: string[] }
  const makeDiag = (): Diag => ({ ok: 0, failRegister: 0, failBegin: 0, failAppend: 0, failFinalize: 0, errors: [] })
  let diag: Diag = makeDiag()
  const reportDiag = (): void => {
    const totals = `ok=${diag.ok} reg=${diag.failRegister} begin=${diag.failBegin} append=${diag.failAppend} finalize=${diag.failFinalize}`
    const first = diag.errors.slice(0, 3).join(' · ')
    statusEl.textContent = first ? `${totals} — ${first}` : totals
  }

  const renderer = createWebGLRenderer()
  const engine = createDrawingEngine({ renderer })
  let layerId: LayerId | null = null
  let initialized = false

  // Diagnostic: count stamps emitted per stroke via stroke_debug events.
  type Bounds = { minY: number; maxY: number; minX: number; maxX: number }
  type DebugState = { stamps: number; bounds: Bounds | null }
  const debugState: DebugState = { stamps: 0, bounds: null }
  engine.on('stroke_debug', (payload) => {
    const e = payload as { stamps: readonly { x: number; y: number }[] }
    if (!e.stamps) return
    debugState.stamps += e.stamps.length
    for (const s of e.stamps) {
      const b = debugState.bounds
      if (!b) {
        debugState.bounds = { minY: s.y, maxY: s.y, minX: s.x, maxX: s.x }
      } else {
        if (s.y < b.minY) b.minY = s.y
        if (s.y > b.maxY) b.maxY = s.y
        if (s.x < b.minX) b.minX = s.x
        if (s.x > b.maxX) b.maxX = s.x
      }
    }
  })

  let basePresetId = workbench.getInitialBrushId()
  let strokeShape: StrokeShape = 'scurve'

  // Populate preset dropdown.
  const paintPresets = workbench.list().filter(p => p.id !== 'preset-eraser')
  for (const preset of paintPresets) {
    const opt = document.createElement('option')
    opt.value = preset.id
    opt.textContent = `${preset.family ? preset.family + ' · ' : ''}${preset.name}`
    if (preset.id === basePresetId) opt.selected = true
    basePresetSelect.appendChild(opt)
  }

  const gridDims = computeGridDims()

  const initIfNeeded = (): void => {
    if (initialized) return
    renderer.initialize(canvas)

    // Size the canvas element to the grid's document size in CSS pixels; this
    // keeps the rendered strokes at native resolution without DPR blow-up.
    canvas.style.width = `${gridDims.width}px`
    canvas.style.height = `${gridDims.height}px`

    const created = engine.createDocument({
      id: documentId('visual-tests'),
      name: 'Visual tests',
      size: { width: gridDims.width, height: gridDims.height },
      background: { r: 1, g: 1, b: 1, a: 1 },
    })
    if (!created.ok) throw new Error(created.error.message)
    const layer = engine.addLayer({ kind: 'paint_raster', name: 'tiles' })
    if (!layer.ok) throw new Error(layer.error.message)
    layerId = layer.value.layerId
    engine.setActiveLayer(layerId)
    engine.registerBrushTexture('demo-noise', buildNoiseTexture())

    engine.setViewportSize({ width: gridDims.width, height: gridDims.height }, 1)
    engine.applyCameraIntent({ kind: 'zoom_to_fit' })
    initialized = true
  }

  const resetLayer = (): void => {
    if (!layerId) return
    const tx = engine.beginTransaction('visual-tests-clear')
    if (!tx.ok) return
    engine.removeLayer(layerId)
    const re = engine.addLayer({ kind: 'paint_raster', name: 'tiles' })
    if (re.ok) {
      layerId = re.value.layerId
      engine.setActiveLayer(layerId)
    }
    engine.commitTransaction(tx.value.transactionId)
  }

  const buildLabels = (): void => {
    labels.innerHTML = ''
    let y = PADDING
    let lastSection = ''
    for (const row of ROWS) {
      if (row.section !== lastSection) {
        const heading = document.createElement('div')
        heading.className = 'vt-section'
        heading.textContent = row.section
        heading.style.top = `${y}px`
        heading.style.left = `${PADDING}px`
        labels.appendChild(heading)
        y += SECTION_HEADING_H
        lastSection = row.section
      }

      const rowLabel = document.createElement('div')
      rowLabel.className = 'vt-row-label'
      rowLabel.textContent = row.name
      rowLabel.style.top = `${y}px`
      rowLabel.style.left = `${PADDING}px`
      labels.appendChild(rowLabel)

      for (let c = 0; c < row.tiles.length; c++) {
        const tile = row.tiles[c]!
        const tx = PADDING + c * TILE_W
        const ty = y + TILE_H
        const tileLabel = document.createElement('div')
        tileLabel.className = 'vt-tile-label'
        tileLabel.textContent = tile.label
        tileLabel.style.top = `${ty}px`
        tileLabel.style.left = `${tx}px`
        tileLabel.style.width = `${TILE_W}px`
        labels.appendChild(tileLabel)
      }
      y += TILE_H + TILE_LABEL_H
    }
  }

  const renderGrid = (): void => {
    initIfNeeded()
    resetLayer()
    diag = makeDiag()
    debugState.stamps = 0
    debugState.bounds = null

    const base = workbench.getOriginal(basePresetId)
    const inkColor = { r: 0.13, g: 0.13, b: 0.13, a: 1 }
    // Underlay color used for the blendMode row so multiply/screen/etc. have
    // something to composite against.
    const underlayColor = { r: 0.85, g: 0.45, b: 0.25, a: 1 }

    console.log(`[visual-tests] doc=${gridDims.width}x${gridDims.height} dpr=${window.devicePixelRatio}`)
    let y = PADDING
    let lastSection = ''
    let rowIdx = 0
    for (const row of ROWS) {
      if (row.section !== lastSection) {
        y += SECTION_HEADING_H
        lastSection = row.section
      }

      for (let c = 0; c < row.tiles.length; c++) {
        const tile = row.tiles[c]!
        const tx = PADDING + c * TILE_W
        const cell = { x: tx, y, w: TILE_W - 6, h: TILE_H }
        if (c === 0) console.log(`[visual-tests] row ${rowIdx} (${row.section}/${row.name}) y=${y}`)

        if (tile.underlay) {
          // Underlay is drawn with the unmutated base preset in a warm color so
          // the overlaid stroke's blend mode reads clearly.
          drawStrokeInCell({
            engine,
            layerId: layerId!,
            brush: base,
            brushIdOverride: `visual-test-underlay-${rowIdx}-${c}`,
            cell,
            color: underlayColor,
            strokeShape: 'straight',
            thicknessScale: 1.3,
            diag,
            tileTag: `u${rowIdx}.${c}`,
          })
        }

        const variant = tile.mutate(clone(base))
        drawStrokeInCell({
          engine,
          layerId: layerId!,
          brush: variant,
          brushIdOverride: `visual-test-${rowIdx}-${c}`,
          cell,
          color: inkColor,
          strokeShape,
          diag,
          tileTag: `${row.name}[${c}]`,
        })
      }
      y += TILE_H + TILE_LABEL_H
      rowIdx++
    }

    engine.requestRender()
    const b = debugState.bounds as Bounds | null
    const boundsStr = b ? `bounds x=${b.minX.toFixed(0)}..${b.maxX.toFixed(0)} y=${b.minY.toFixed(0)}..${b.maxY.toFixed(0)}` : 'no stamps'
    console.log(`[visual-tests] total stamps=${debugState.stamps} ${boundsStr}`)
    reportDiag()
  }

  const refresh = (): void => {
    buildLabels()
    renderGrid()
  }

  basePresetSelect.addEventListener('change', () => {
    basePresetId = basePresetSelect.value
    refresh()
  })
  strokeShapeSelect.addEventListener('change', () => {
    strokeShape = strokeShapeSelect.value as StrokeShape
    refresh()
  })
  replayButton.addEventListener('click', () => refresh())

  return {
    refresh,
    setBasePreset: id => {
      basePresetId = id
      basePresetSelect.value = id
      refresh()
    },
    setStrokeShape: s => {
      strokeShape = s
      strokeShapeSelect.value = s
      refresh()
    },
    dispose: () => {
      engine.dispose()
    },
  }
}

// ---------------------------------------------------------------------------
// Grid geometry
// ---------------------------------------------------------------------------

const computeGridDims = (): { readonly width: number; readonly height: number } => {
  const width = COLS * TILE_W + PADDING * 2
  let height = PADDING * 2
  let lastSection = ''
  for (const row of ROWS) {
    if (row.section !== lastSection) {
      height += SECTION_HEADING_H
      lastSection = row.section
    }
    height += TILE_H + TILE_LABEL_H
  }
  return { width, height }
}

// ---------------------------------------------------------------------------
// Stroke synthesis & rendering helpers
// ---------------------------------------------------------------------------

type Cell = { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

type DiagCounters = {
  ok: number
  failRegister: number
  failBegin: number
  failAppend: number
  failFinalize: number
  errors: string[]
}

const drawStrokeInCell = (args: {
  engine: ReturnType<typeof createDrawingEngine>
  layerId: LayerId
  brush: BrushDefinition
  brushIdOverride: string
  cell: Cell
  color: { r: number; g: number; b: number; a: number }
  strokeShape: StrokeShape
  thicknessScale?: number
  diag: DiagCounters
  tileTag: string
}): void => {
  const { engine, layerId, brush, brushIdOverride, cell, color, strokeShape, thicknessScale, diag, tileTag } = args
  const record = (label: string, msg: string): void => {
    console.warn(`[visual-tests] ${tileTag} ${label}: ${msg}`)
    if (diag.errors.length < 10) diag.errors.push(`${tileTag}:${label}:${msg}`)
  }
  const def: BrushDefinition = {
    ...brush,
    id: brushIdOverride,
    stamp: thicknessScale
      ? { ...brush.stamp, size: brush.stamp.size * thicknessScale }
      : brush.stamp,
  }
  const reg = engine.registerBrush(def)
  if (!reg.ok) {
    diag.failRegister++
    record('reg', reg.error.message)
    return
  }

  const samples = sampleStroke(cell, strokeShape)
  if (samples.length < 2) return
  const begin = engine.beginStroke(
    {
      brushId: def.id,
      color,
      toolMode: 'draw',
      layerId,
    },
    { kind: 'begin', sample: samples[0]! },
  )
  if (!begin.ok) {
    diag.failBegin++
    record('begin', begin.error.message)
    return
  }
  const sid = begin.value.strokeId
  const chunkSize = 6
  let appendFailed = false
  for (let i = 1; i < samples.length - 1; i += chunkSize) {
    const end = Math.min(i + chunkSize, samples.length - 1)
    const r = engine.appendInput(sid, { kind: 'move', samples: samples.slice(i, end) })
    if (!r.ok) {
      diag.failAppend++
      record('append', r.error.message)
      appendFailed = true
      break
    }
  }
  if (appendFailed) {
    engine.cancelStroke(sid)
    return
  }
  const last = samples[samples.length - 1]!
  const fin = engine.finalizeStroke(sid, { kind: 'end', sample: last })
  if (!fin.ok) {
    diag.failFinalize++
    record('finalize', fin.error.message)
    return
  }
  diag.ok++
}

const sampleStroke = (cell: Cell, shape: StrokeShape): NormalizedInputSample[] => {
  const out: NormalizedInputSample[] = []
  const N = 70
  const padX = 16
  const startX = cell.x + padX
  const endX = cell.x + cell.w - padX
  const midY = cell.y + cell.h / 2
  const amplitude = cell.h / 2.8
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1)
    const x = startX + (endX - startX) * t
    let y = midY
    let pressure = 0.6
    if (shape === 'scurve') {
      y = midY + Math.sin(t * Math.PI * 2) * amplitude
      pressure = 0.2 + Math.sin(t * Math.PI) * 0.8
    } else if (shape === 'pressure-ramp') {
      pressure = t
    } else {
      pressure = 0.75
    }
    const tiltX = (t - 0.5) * 2
    out.push({
      pointerId: 1,
      pointerType: 'pen',
      phase: i === 0 ? 'begin' : i === N - 1 ? 'end' : 'move',
      x,
      y,
      timestamp: i * 12,
      pressure,
      tiltX,
      tiltY: 0,
      isPrimary: true,
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// Brush-definition mutation helpers
// ---------------------------------------------------------------------------

const withTextureKind = (d: BrushDefinition, kind: BrushTextureKind): BrushDefinition => {
  if (kind === 'none') {
    const { texture: _omit, ...rest } = d
    void _omit
    return rest
  }
  const existing = d.texture
  const texture: NonNullable<BrushDefinition['texture']> = {
    kind,
    mapping: existing?.mapping ?? 'rolling',
    scale: existing?.scale ?? 1,
    ...(existing?.rotation !== undefined ? { rotation: existing.rotation } : {}),
    ...(existing?.randomRotation !== undefined ? { randomRotation: existing.randomRotation } : {}),
    ...(kind === 'custom' ? { assetRef: 'demo-noise' } : {}),
  }
  return { ...d, texture }
}

const withTextureScale = (d: BrushDefinition, scale: number): BrushDefinition => ({
  ...d,
  texture: {
    kind: d.texture?.kind && d.texture.kind !== 'none' ? d.texture.kind : 'grain',
    mapping: d.texture?.mapping ?? 'rolling',
    scale,
    ...(d.texture?.assetRef ? { assetRef: d.texture.assetRef } : {}),
  },
})

const withJitter = (
  d: BrushDefinition,
  key: 'size' | 'opacity' | 'position' | 'rotation',
  value: number,
): BrushDefinition => ({
  ...d,
  dynamics: {
    ...(d.dynamics ?? {}),
    jitter: { ...(d.dynamics?.jitter ?? {}), [key]: value },
  },
})

const withCurveEnabled = (
  d: BrushDefinition,
  source: BrushDynamicsCurve['source'],
  target: BrushDynamicsCurve['target'],
  enabled: boolean,
): BrushDefinition => {
  const filtered = (d.dynamics?.curves ?? []).filter(
    c => !(c.source === source && c.target === target),
  )
  const curves = enabled ? [...filtered, defaultCurve(source, target)] : filtered
  return { ...d, dynamics: { ...(d.dynamics ?? {}), curves } }
}

const defaultCurve = (
  source: BrushDynamicsCurve['source'],
  target: BrushDynamicsCurve['target'],
): BrushDynamicsCurve => {
  if (target === 'rotation') {
    return {
      source,
      target,
      points: [
        { input: -1, output: -Math.PI / 3 },
        { input: 0, output: 0 },
        { input: 1, output: Math.PI / 3 },
      ],
      combine: 'add',
    }
  }
  if (target === 'scatter') {
    return {
      source,
      target,
      points: [
        { input: 0, output: 0 },
        { input: 1, output: 10 },
      ],
      combine: 'add',
    }
  }
  return {
    source,
    target,
    points: [
      { input: 0, output: 0.2 },
      { input: 0.5, output: 0.7 },
      { input: 1, output: 1.1 },
    ],
    combine: 'multiply',
  }
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
