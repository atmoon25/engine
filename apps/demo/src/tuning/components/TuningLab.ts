/**
 * Live tuning lab — each step gets one of these as its main surface.
 *
 * - One isolated `createDrawingEngine` + `createWebGLRenderer` on a
 *   dedicated canvas
 * - N stacked strips, each rendering a real engine stroke with its
 *   own brush mutations applied
 * - Per-strip controls (sliders / selects / toggles / colors) that
 *   re-render that strip on change
 * - "Replay" button so the user can re-run watercolor ticks and
 *   watch drying behavior, or just see the same stroke again at
 *   the current settings
 *
 * Reuses `drawStrokeInCell` / `sampleStroke` from the existing
 * render-harness so every strip drives the engine through the same
 * code path the visual-tests grid and brush-eval runtime use.
 */

import {
  createDrawingEngine, createMaterialsModule, createWetSimulationModule,
  documentId, resolveWatercolorParams,
  type BrushDefinition, type ColorRGBA, type LayerId,
  type PaintSource, type PaintSourceStrokeSamplingSpace,
} from '@drawtopia/engine-core'
import { createWebGLRenderer } from '@drawtopia/engine-renderer-webgl'
import { allDemoPresets } from '../../brushes/families.js'
import { buildNoiseTexture } from '../../brushes/noise-texture.js'
import { DEFAULT_PAPER_ASSETS } from '../../brushes/paper-textures.js'
import { buildStarShape } from '../../brushes/star-shape.js'
import {
  makeDiag, sampleStroke,
  type Cell, type DiagCounters, type StrokePattern,
} from '../../eval/render-harness.js'
import type {
  LabControl, LabPaintSourceControl, LabStrip, LabStripRect, TuningLabSpec,
} from '../lab-types.js'
import { el, clearChildren, button } from './dom-helpers.js'

export type TuningLabHandle = {
  refresh(): void
  replay(): void
  dispose(): void
}

export type TuningLabValueSnapshot = {
  readonly basePresetId: string
  readonly layer: TuningLabSpec['layer']
  readonly strokePattern: TuningLabSpec['strokePattern']
  readonly strips: readonly {
    readonly id: string
    readonly label: string
    readonly brushControls: readonly {
      readonly id: string
      readonly label: string
      readonly kind: LabControl['kind']
      readonly value: number | string | boolean
    }[]
    readonly paintSourceControls: readonly {
      readonly id: string
      readonly label: string
      readonly kind: LabPaintSourceControl['kind']
      readonly value: number | string | boolean
    }[]
  }[]
}

export type TuningLabOptions = {
  readonly onValuesChange?: (values: TuningLabValueSnapshot) => void
}

const DEFAULT_STRIP_H = 110
const CANVAS_W = 960
const HEADER_PAD = 6

type StripValues = Record<string, number | string | boolean>

const cloneDef = <T>(v: T): T => JSON.parse(JSON.stringify(v))

const findBasePreset = (basePresetId: string): BrushDefinition => {
  const found = allDemoPresets.find(p => p.id === basePresetId)
  if (!found) {
    const fallback = allDemoPresets[0]
    if (!fallback) throw new Error('no demo brush presets available')
    return cloneDef(fallback)
  }
  return cloneDef(found)
}

const initialStripValues = (strip: LabStrip): StripValues => {
  const out: StripValues = {}
  for (const c of strip.controls) {
    out[c.id] = c.defaultValue
  }
  return out
}

const initialPaintSourceValues = (strip: LabStrip): StripValues => {
  const out: StripValues = {}
  const paintSourceControls = strip.paintSourceControls ?? strip.paintSource?.defaultControls ?? []
  for (const c of paintSourceControls) {
    out[c.id] = c.defaultValue
  }
  return out
}

const applyControls = (
  def: BrushDefinition,
  strip: LabStrip,
  values: StripValues,
): BrushDefinition => {
  let next = strip.initialMutate ? strip.initialMutate(def) : def
  for (const c of strip.controls) {
    const v = values[c.id]
    if (v === undefined) continue
    next = applyControl(next, c, v)
  }
  return next
}

const applyControl = (
  def: BrushDefinition,
  control: LabControl,
  value: number | string | boolean,
): BrushDefinition => {
  switch (control.kind) {
    case 'slider':
      return typeof value === 'number'
        ? control.apply(def, value)
        : control.apply(def, control.defaultValue)
    case 'select':
      return typeof value === 'string'
        ? control.apply(def, value)
        : control.apply(def, control.defaultValue)
    case 'toggle':
      return typeof value === 'boolean'
        ? control.apply(def, value)
        : control.apply(def, control.defaultValue)
    case 'color':
      return typeof value === 'string'
        ? control.apply(def, value)
        : control.apply(def, control.defaultValue)
  }
}

const watercolorLayerParamsFromBrush = (
  def: BrushDefinition,
): Readonly<Record<string, unknown>> => {
  const authored = (def.material?.params ?? {}) as Readonly<Record<string, unknown>>
  const params: Record<string, unknown> = {
    paperId: 'cold-press-140',
    paperScale: 1.0,
    absorbency: 0.5,
  }
  if (typeof authored.paperId === 'string' && authored.paperId.length > 0) {
    params.paperId = authored.paperId
  }
  if (typeof authored.paperScale === 'number' && Number.isFinite(authored.paperScale)) {
    params.paperScale = authored.paperScale
  }
  if (typeof authored.absorbency === 'number' && Number.isFinite(authored.absorbency)) {
    params.absorbency = authored.absorbency
  }
  if (typeof authored.initialWetness === 'number' && Number.isFinite(authored.initialWetness)) {
    params.initialWetness = authored.initialWetness
  }
  if (typeof authored.paperGrainStrength === 'number' && Number.isFinite(authored.paperGrainStrength)) {
    params.paperGrainStrength = authored.paperGrainStrength
  }
  if (typeof authored.paperTooth === 'number' && Number.isFinite(authored.paperTooth)) {
    params.paperTooth = authored.paperTooth
  }
  if (typeof authored.granulation === 'number' && Number.isFinite(authored.granulation)) {
    params.granulation = authored.granulation
  }
  if (typeof authored.pigmentDensity === 'number' && Number.isFinite(authored.pigmentDensity)) {
    params.pigmentDensity = authored.pigmentDensity
  }
  return params
}

export const createTuningLab = (
  container: HTMLElement,
  spec: TuningLabSpec,
  options: TuningLabOptions = {},
): TuningLabHandle => {
  clearChildren(container)
  const wrap = el('div', { className: 'tw-lab' })

  // Headline
  if (spec.headline) {
    wrap.append(el('p', { className: 'tw-text-muted tw-lab-headline' }, [spec.headline]))
  }

  // Replay + status row
  const actions = el('div', { className: 'tw-lab-actions' })
  const status = el('span', { className: 'tw-lab-status' })
  const replayBtn = button('Replay strokes', () => replay(), { className: 'tw-btn' })
  actions.append(replayBtn, status)
  wrap.append(actions)

  // The off-screen WebGL canvas. The engine draws every strip into
  // it; per-strip 2D canvases blit their respective Y bands out of
  // it. Hidden offscreen so it doesn't appear in the layout.
  const canvas = document.createElement('canvas')
  canvas.className = 'tw-lab-offscreen'
  const stripH = spec.stripHeight ?? DEFAULT_STRIP_H
  const canvasH = HEADER_PAD * 2 + spec.strips.length * stripH
  canvas.style.width = `${CANVAS_W}px`
  canvas.style.height = `${canvasH}px`
  wrap.append(canvas)

  // Per-strip cards. Each card has its own labeled mini-canvas plus
  // the strip's controls so the user never has to scroll between
  // a strip's stroke and its sliders.
  const stripValues: StripValues[] = spec.strips.map(s => initialStripValues(s))
  // Separate state bag for PaintSource controls so the brush-control
  // and paint-source-control namespaces don't collide on shared ids
  // like `opacity` (brush stamp opacity vs. PaintSource alpha).
  const paintSourceValues: StripValues[] = spec.strips.map(initialPaintSourceValues)
  const paintSourceControlsForStrip = (strip: LabStrip): readonly LabPaintSourceControl[] =>
    strip.paintSourceControls ?? strip.paintSource?.defaultControls ?? []
  const snapshotValues = (): TuningLabValueSnapshot => ({
    basePresetId: spec.basePresetId,
    layer: spec.layer,
    strokePattern: spec.strokePattern,
    strips: spec.strips.map((strip, idx) => ({
      id: strip.id,
      label: strip.label,
      brushControls: strip.controls.map(c => ({
        id: c.id,
        label: c.label,
        kind: c.kind,
        value: stripValues[idx]?.[c.id] ?? c.defaultValue,
      })),
      paintSourceControls: paintSourceControlsForStrip(strip).map(c => ({
        id: c.id,
        label: c.label,
        kind: c.kind,
        value: paintSourceValues[idx]?.[c.id] ?? c.defaultValue,
      })),
    })),
  })
  const emitValues = (): void => {
    options.onValuesChange?.(snapshotValues())
  }
  const stripsContainer = el('div', { className: 'tw-lab-strips' })
  type StripPreview = {
    readonly canvas: HTMLCanvasElement
    readonly ctx: CanvasRenderingContext2D
    readonly cssWidth: number
    readonly cssHeight: number
  }
  const stripPreviews: StripPreview[] = []

  spec.strips.forEach((strip, idx) => {
    const card = el('div', { className: 'tw-lab-strip-card' })
    card.append(el('h4', { className: 'tw-lab-strip-title' }, [strip.label]))
    if (strip.description) {
      card.append(el('p', { className: 'tw-text-muted' }, [strip.description]))
    }
    // Per-strip preview canvas. Sized to the strip's pixel band; the
    // canvas attribute size matches the strip height so the displayed
    // image is a 1:1 copy of what the engine drew. CSS scales the
    // displayed width responsively.
    const preview = document.createElement('canvas')
    preview.className = 'tw-lab-strip-canvas'
    preview.width = CANVAS_W
    preview.height = stripH
    const previewCtx = preview.getContext('2d')
    if (previewCtx) {
      // Off-white fill so an empty preview reads as "ready to draw"
      // rather than as a transparent hole.
      previewCtx.fillStyle = '#fafafa'
      previewCtx.fillRect(0, 0, CANVAS_W, stripH)
      stripPreviews.push({
        canvas: preview, ctx: previewCtx,
        cssWidth: CANVAS_W, cssHeight: stripH,
      })
    }
    card.append(preview)
    const controls = el('div', { className: 'tw-lab-strip-controls' })
    for (const c of strip.controls) {
      const row = el('label', { className: 'tw-control-row' })
      row.append(el('span', { className: 'tw-control-label' }, [c.label]))
      const widget = renderControl(c, stripValues[idx]!, () => {
        emitValues()
        scheduleRender()
      })
      row.append(widget)
      controls.append(row)
    }
    const psControls = paintSourceControlsForStrip(strip)
    if (psControls.length > 0) {
      controls.append(el('div', {
        className: 'tw-control-section-heading',
      }, ['PaintSource']))
      for (const c of psControls) {
        const row = el('label', { className: 'tw-control-row' })
        row.append(el('span', { className: 'tw-control-label' }, [c.label]))
        const widget = renderPaintSourceControl(
          c, paintSourceValues[idx]!, () => {
            emitValues()
            scheduleRender()
          },
        )
        row.append(widget)
        controls.append(row)
      }
    }
    card.append(controls)
    stripsContainer.append(card)
  })
  wrap.append(stripsContainer)
  container.append(wrap)

  const blitStripPreviews = (): void => {
    // After each render pass, copy each strip's pixel band from the
    // off-screen WebGL canvas into the strip's preview 2D canvas.
    // `preserveDrawingBuffer: true` is set on the renderer so this
    // works outside the engine's own rAF tick.
    spec.strips.forEach((_strip, idx) => {
      const preview = stripPreviews[idx]
      if (!preview) return
      const srcY = HEADER_PAD + idx * stripH
      preview.ctx.fillStyle = '#fafafa'
      preview.ctx.fillRect(0, 0, preview.canvas.width, preview.canvas.height)
      try {
        preview.ctx.drawImage(
          canvas,
          0, srcY, CANVAS_W, stripH,
          0, 0, preview.canvas.width, preview.canvas.height,
        )
      } catch {
        // Cross-origin / context-lost edge cases — leave the
        // off-white fill in place rather than throw and stall the
        // whole lab.
      }
    })
  }

  // Engine + renderer. `preserveDrawingBuffer: true` lets the per-
  // strip 2D canvases sample the WebGL canvas at any time without
  // racing the browser's compositor clear.
  const renderer = createWebGLRenderer({ preserveDrawingBuffer: true })
  const wetSim = createWetSimulationModule({ renderer })
  const engine = createDrawingEngine({
    renderer,
    modules: [createMaterialsModule(), wetSim],
    deterministicTick: true,
  })

  let paintLayerId: LayerId | null = null
  let wetLayerIds: LayerId[] = []
  let initialized = false
  let renderScheduled = false
  let dryAnim = 0
  let disposed = false

  const initIfNeeded = (): void => {
    if (initialized) return
    renderer.initialize(canvas)
    canvas.style.width = `${CANVAS_W}px`
    canvas.style.height = `${canvasH}px`

    const created = engine.createDocument({
      id: documentId(`lab-${Date.now()}-${Math.floor(Math.random() * 1e6)}`),
      name: 'Tuning lab',
      size: { width: CANVAS_W, height: canvasH },
      background: { r: 1, g: 1, b: 1, a: 1 },
    })
    if (!created.ok) throw new Error(created.error.message)

    const paint = engine.addLayer({ kind: 'paint_raster', name: 'lab-paint' })
    if (!paint.ok) throw new Error(paint.error.message)
    paintLayerId = paint.value.layerId

    engine.registerBrushAsset({ ref: 'demo-noise', kind: 'texture', source: buildNoiseTexture() })
    engine.registerBrushAsset({ ref: 'demo-star', kind: 'shape', source: buildStarShape() })
    for (const { ref, build } of DEFAULT_PAPER_ASSETS) {
      engine.registerPaperTexture(ref, build())
    }

    engine.setViewportSize({ width: CANVAS_W, height: canvasH }, 1)
    engine.applyCameraIntent({ kind: 'zoom_to_fit' })
    initialized = true
  }

  const wipeLayers = (): void => {
    if (paintLayerId === null) return
    const tx = engine.beginTransaction('lab-clear')
    if (!tx.ok) return
    engine.removeLayer(paintLayerId)
    for (const id of wetLayerIds) engine.removeLayer(id)
    wetLayerIds = []
    const paint = engine.addLayer({ kind: 'paint_raster', name: 'lab-paint' })
    if (paint.ok) paintLayerId = paint.value.layerId
    engine.commitTransaction(tx.value.transactionId)
  }

  const drawAll = (): void => {
    initIfNeeded()
    wipeLayers()
    if (paintLayerId === null) return

    const baseDef = findBasePreset(spec.basePresetId)
    const paintId = paintLayerId
    const targetLayerKind: 'paint_raster' | 'material_raster' =
      spec.layer === 'watercolor' ? 'material_raster' : 'paint_raster'
    engine.setActiveLayer(paintLayerId)

    const diag = makeDiag()
    let ranWatercolor = false
    const wetLayers: { id: LayerId; params: ReturnType<typeof resolveWatercolorParams> }[] = []
    // If ANY strip overrides tickCount, we can't animate the wet sim
    // globally — each strip needs its own bake at its own tick count
    // so the previous strip's pigment doesn't keep moving when we
    // tick for the next strip.
    const perStripTicks = spec.strips.some(s => s.tickCount !== undefined)

    spec.strips.forEach((strip, idx) => {
      const def = applyControls(baseDef, strip, stripValues[idx]!)
      let targetLayerId = paintId
      const layerParams = watercolorLayerParamsFromBrush(def)
      const wcParams = resolveWatercolorParams(def.material?.params, layerParams)
      if (targetLayerKind === 'material_raster') {
        const wet = engine.addLayer({
          kind: 'material_raster',
          name: `lab-wet-${strip.id}`,
          materialFamily: 'watercolor',
          materialParams: layerParams,
        })
        if (!wet.ok) {
          diag.failBegin++
          if (diag.errors.length < 10) {
            diag.errors.push(`lab:${spec.basePresetId}:${strip.id}:layer:${wet.error.message}`)
          }
          return
        }
        targetLayerId = wet.value.layerId
        wetLayerIds.push(targetLayerId)
        wetLayers.push({ id: targetLayerId, params: wcParams })
      }
      const stripPattern: StrokePattern = (strip.stroke ?? spec.strokePattern) as StrokePattern
      const cell: Cell = {
        x: 0,
        y: HEADER_PAD + idx * stripH,
        w: CANVAS_W,
        h: stripH,
      }
      const color: ColorRGBA = strip.strokeColor ?? (
        spec.layer === 'watercolor'
          ? { r: 0.08, g: 0.28, b: 0.95, a: 1 }
          : { r: 0.13, g: 0.13, b: 0.13, a: 1 }
      )
      const variantId = `${spec.basePresetId}-strip-${strip.id}`
      const stripRect: LabStripRect = {
        x: cell.x, y: cell.y, width: cell.w, height: cell.h,
      }

      // Underlay — drawn FIRST so the main stroke composites against
      // it. Used by blend / eraser strips that need an existing
      // colored substrate to be visible.
      if (strip.underlay) {
        const underlayDef = strip.underlay.brushMutate
          ? strip.underlay.brushMutate(def)
          : def
        const underlayPaint: PaintSource = typeof strip.underlay.paint === 'function'
          ? strip.underlay.paint(stripRect)
          : strip.underlay.paint
        drawLabStripStroke({
          engine,
          layerId: targetLayerId,
          brush: underlayDef,
          brushIdOverride: `${variantId}-underlay`,
          cell,
          paint: underlayPaint,
          ...(strip.underlay.samplingSpace ? { samplingSpace: strip.underlay.samplingSpace } : {}),
          strokeShape: strip.underlay.strokeShape ?? 'straight',
          diag,
          tileTag: `lab:${spec.basePresetId}:${strip.id}:underlay`,
        })
      }

      const paint: PaintSource = strip.paintSource
        ? strip.paintSource(stripRect, paintSourceValues[idx]!)
        : { kind: 'solid', color }
      drawLabStripStroke({
        engine,
        layerId: targetLayerId,
        brush: def,
        brushIdOverride: variantId,
        cell,
        paint,
        ...(strip.samplingSpace ? { samplingSpace: strip.samplingSpace } : {}),
        strokeShape: stripPattern,
        diag,
        tileTag: `lab:${spec.basePresetId}:${strip.id}`,
      })
      if (targetLayerKind === 'material_raster') ranWatercolor = true

      // Per-strip tick + bake for watercolor: lets each strip show
      // a different tick count (e.g. drying-time progression at
      // 0 / 10 / 30 / 80 ticks). Bake-between-strips also isolates
      // the previous strip's pigment from the next strip's wet sim.
      if (
        perStripTicks
        && targetLayerKind === 'material_raster'
        && renderer.tickWetSimulation
        && renderer.bakeDryWetLayer
      ) {
        const stripTicks = strip.tickCount ?? spec.tickCount ?? 0
        for (let t = 0; t < stripTicks; t++) {
          renderer.tickWetSimulation(targetLayerId, 16, wcParams)
        }
        renderer.bakeDryWetLayer(targetLayerId)
        wetSim.notifyLayerBaked(targetLayerId)
      }
    })

    const errors = diag.failRegister + diag.failBegin + diag.failAppend + diag.failFinalize
    const errorSuffix = errors === 0
      ? ''
      : ` — ${errors} error${errors === 1 ? '' : 's'}: ${diag.errors.slice(0, 1).join(' · ')}`

    // Cancel any in-flight drying animation from the previous render
    // so a fresh redraw doesn't keep ticking the previous frame's
    // residue.
    if (dryAnim) {
      cancelAnimationFrame(dryAnim)
      dryAnim = 0
    }

    // Per-strip ticks already baked above — done.
    if (perStripTicks) {
      engine.requestRender()
      requestAnimationFrame(blitStripPreviews)
      status.textContent = errors === 0
        ? `Drew ${diag.ok} strip${diag.ok === 1 ? '' : 's'} (per-strip drying baked).`
        : `Drew ${diag.ok}${errorSuffix}`
      return
    }

    if (
      ranWatercolor
      && renderer.tickWetSimulation && renderer.bakeDryWetLayer
    ) {
      // Use the LAST strip's mutated brush params as the tick params
      // — close enough for V1, since strips that share a watercolor
      // lab usually only differ by one knob. The visual-tests panel
      // uses a per-tile param resolution; the lab is a tuning surface
      // not a regression baseline so a single per-render param bag
      // is fine.
      const ticks = spec.tickCount ?? 25
      const tickRenderer = renderer
      const bakeRenderer = renderer

      if (spec.animateDrying) {
        // Spread the ticks across animation frames so the user sees
        // diffusion / drying play out instead of a single instant
        // bake. Each frame advances ~3 ticks; that's ~50ms of sim
        // time per frame, fast enough for responsiveness, slow
        // enough to be visible.
        let ticked = 0
        const TICKS_PER_FRAME = 3
        const stepFrame = (): void => {
          if (disposed) return
          const remaining = ticks - ticked
          const stepCount = Math.min(TICKS_PER_FRAME, remaining)
          for (let t = 0; t < stepCount; t++) {
            for (const wet of wetLayers) {
              tickRenderer.tickWetSimulation!(wet.id, 16, wet.params)
            }
          }
          ticked += stepCount
          engine.requestRender()
          requestAnimationFrame(blitStripPreviews)
          status.textContent = `Drew ${diag.ok} strip${diag.ok === 1 ? '' : 's'}; drying ${ticked}/${ticks} ticks${errorSuffix}`
          if (ticked < ticks) {
            dryAnim = requestAnimationFrame(stepFrame)
          } else {
            for (const wet of wetLayers) {
              bakeRenderer.bakeDryWetLayer!(wet.id)
              wetSim.notifyLayerBaked(wet.id)
            }
            engine.requestRender()
            requestAnimationFrame(blitStripPreviews)
            status.textContent = `Drew ${diag.ok} strip${diag.ok === 1 ? '' : 's'}; dried (${ticks} ticks)${errorSuffix}`
            dryAnim = 0
          }
        }
        dryAnim = requestAnimationFrame(stepFrame)
        return
      }

      // Synchronous: run all ticks then bake, the same path the
      // brush-settings preview and visual-tests grid use.
      for (let t = 0; t < ticks; t++) {
        for (const wet of wetLayers) {
          renderer.tickWetSimulation(wet.id, 16, wet.params)
        }
      }
      for (const wet of wetLayers) {
        renderer.bakeDryWetLayer(wet.id)
        wetSim.notifyLayerBaked(wet.id)
      }
    }

    engine.requestRender()
    requestAnimationFrame(blitStripPreviews)
    status.textContent = errors === 0
      ? `Drew ${diag.ok} strip${diag.ok === 1 ? '' : 's'}.`
      : `Drew ${diag.ok}${errorSuffix}`
  }

  const scheduleRender = (): void => {
    if (disposed) return
    if (renderScheduled) return
    renderScheduled = true
    status.textContent = 'Drawing…'
    queueMicrotask(() => {
      renderScheduled = false
      if (disposed) return
      try { drawAll() } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        status.textContent = `Lab error: ${msg}`
      }
    })
  }

  const replay = (): void => scheduleRender()

  // First render on next frame so the canvas has its layout box.
  scheduleRender()
  queueMicrotask(() => {
    if (!disposed) emitValues()
  })

  return {
    refresh: () => scheduleRender(),
    replay,
    dispose: () => {
      disposed = true
      renderScheduled = false
      if (dryAnim) cancelAnimationFrame(dryAnim)
      try { engine.dispose() } catch { /* ignore */ }
    },
  }
}

const renderControl = (
  control: LabControl,
  state: StripValues,
  onChange: () => void,
): HTMLElement => {
  switch (control.kind) {
    case 'slider': {
      const wrap = el('div', { className: 'tw-control-widget' })
      const initial = Number(state[control.id] ?? control.defaultValue)
      // Range input for the visible slider — clamps to [min, max] for
      // ergonomics, but the engine sees whatever value the number
      // input has, so the user can type values outside that range.
      const range = el('input', {
        type: 'range',
        min: String(control.min),
        max: String(control.max),
        step: String(control.step),
        value: String(clamp(initial, control.min, control.max)),
      })
      // Number input is the source of truth for typing — no min/max
      // attributes so the user can type any value (the engine clamps
      // / validates at registerBrush). Step still hints to the
      // browser's spinner so arrow-key nudges feel right.
      const num = el('input', {
        type: 'number',
        step: String(control.step),
        value: String(initial),
        className: 'tw-control-number',
      })
      if (control.unit) {
        wrap.append(range, num, el('span', { className: 'tw-control-unit' }, [control.unit]))
      } else {
        wrap.append(range, num)
      }
      const apply = (v: number, syncRange: boolean, syncNum: boolean): void => {
        if (!Number.isFinite(v)) return
        state[control.id] = v
        if (syncRange) range.value = String(clamp(v, control.min, control.max))
        if (syncNum) num.value = String(v)
        onChange()
      }
      range.addEventListener('input', () => {
        apply(Number(range.value), false, true)
      })
      num.addEventListener('input', () => {
        const v = Number(num.value)
        if (!Number.isFinite(v)) return
        apply(v, true, false)
      })
      // Pressing Enter or blurring the number input snaps it to a
      // tidy value if the user was mid-edit.
      num.addEventListener('change', () => {
        const v = Number(num.value)
        if (!Number.isFinite(v)) return
        apply(v, true, true)
      })
      return wrap
    }
    case 'select': {
      const select = el('select')
      const cur = String(state[control.id] ?? control.defaultValue)
      for (const opt of control.options) {
        const option = el('option', { value: opt.value }, [opt.label])
        if (opt.value === cur) option.setAttribute('selected', 'selected')
        select.append(option)
      }
      select.addEventListener('change', () => {
        state[control.id] = select.value
        onChange()
      })
      return select
    }
    case 'toggle': {
      const cb = el('input', { type: 'checkbox' })
      if (state[control.id] ?? control.defaultValue) cb.setAttribute('checked', 'checked')
      cb.addEventListener('change', () => {
        state[control.id] = cb.checked
        onChange()
      })
      return cb
    }
    case 'color': {
      const cur = String(state[control.id] ?? control.defaultValue)
      const input = el('input', { type: 'color', value: cur })
      input.addEventListener('change', () => {
        state[control.id] = input.value
        onChange()
      })
      return input
    }
  }
}

/**
 * PaintSource controls share the same widget kinds as brush
 * controls, but they live in a separate state bag so id collisions
 * (e.g. `opacity`) don't conflict between the two namespaces. The
 * widgets themselves are small and only differ in not having an
 * `apply` callback (the lab passes the whole state bag straight
 * into the PaintSource factory).
 */
const renderPaintSourceControl = (
  control: LabPaintSourceControl,
  state: StripValues,
  onChange: () => void,
): HTMLElement => {
  switch (control.kind) {
    case 'slider': {
      const wrap = el('div', { className: 'tw-control-widget' })
      const initial = Number(state[control.id] ?? control.defaultValue)
      const range = el('input', {
        type: 'range',
        min: String(control.min),
        max: String(control.max),
        step: String(control.step),
        value: String(clamp(initial, control.min, control.max)),
      })
      const num = el('input', {
        type: 'number',
        step: String(control.step),
        value: String(initial),
        className: 'tw-control-number',
      })
      if (control.unit) {
        wrap.append(range, num, el('span', { className: 'tw-control-unit' }, [control.unit]))
      } else {
        wrap.append(range, num)
      }
      const apply = (v: number, syncRange: boolean, syncNum: boolean): void => {
        if (!Number.isFinite(v)) return
        state[control.id] = v
        if (syncRange) range.value = String(clamp(v, control.min, control.max))
        if (syncNum) num.value = String(v)
        onChange()
      }
      range.addEventListener('input', () => apply(Number(range.value), false, true))
      num.addEventListener('input', () => {
        const v = Number(num.value)
        if (Number.isFinite(v)) apply(v, true, false)
      })
      num.addEventListener('change', () => {
        const v = Number(num.value)
        if (Number.isFinite(v)) apply(v, true, true)
      })
      return wrap
    }
    case 'select': {
      const select = el('select')
      const cur = String(state[control.id] ?? control.defaultValue)
      for (const opt of control.options) {
        const option = el('option', { value: opt.value }, [opt.label])
        if (opt.value === cur) option.setAttribute('selected', 'selected')
        select.append(option)
      }
      select.addEventListener('change', () => {
        state[control.id] = select.value
        onChange()
      })
      return select
    }
    case 'toggle': {
      const cb = el('input', { type: 'checkbox' })
      if (state[control.id] ?? control.defaultValue) cb.setAttribute('checked', 'checked')
      cb.addEventListener('change', () => {
        state[control.id] = cb.checked
        onChange()
      })
      return cb
    }
    case 'color': {
      const cur = String(state[control.id] ?? control.defaultValue)
      const input = el('input', { type: 'color', value: cur })
      input.addEventListener('change', () => {
        state[control.id] = input.value
        onChange()
      })
      return input
    }
  }
}

const clamp = (v: number, min: number, max: number): number => {
  if (!Number.isFinite(v)) return min
  if (v < min) return min
  if (v > max) return max
  return v
}

/**
 * Stroke helper used by the lab. Accepts an arbitrary
 * {@link PaintSource} and optional sampling space so strips can
 * render gradient / rainbow / pattern PaintSources, not just solid
 * color. Mirrors the begin → append-in-chunks → finalize loop in
 * `apps/demo/src/eval/render-harness.ts`'s `drawStrokeInCell`, but
 * threads `paint` and `paintSamplingSpace` through `beginStroke`.
 */
const drawLabStripStroke = (args: {
  readonly engine: ReturnType<typeof createDrawingEngine>
  readonly layerId: LayerId
  readonly brush: BrushDefinition
  readonly brushIdOverride: string
  readonly cell: Cell
  readonly paint: PaintSource
  readonly samplingSpace?: PaintSourceStrokeSamplingSpace
  readonly strokeShape: StrokePattern
  readonly diag: DiagCounters
  readonly tileTag: string
}): void => {
  const {
    engine, layerId, brush, brushIdOverride, cell, paint, samplingSpace,
    strokeShape, diag, tileTag,
  } = args
  const record = (label: string, msg: string): void => {
    if (diag.errors.length < 10) diag.errors.push(`${tileTag}:${label}:${msg}`)
  }
  const def: BrushDefinition = { ...brush, id: brushIdOverride }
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
      paint,
      ...(samplingSpace ? { paintSamplingSpace: samplingSpace } : {}),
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
