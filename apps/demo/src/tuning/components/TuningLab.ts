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
} from '@drawtopia/engine-core'
import { createWebGLRenderer } from '@drawtopia/engine-renderer-webgl'
import { allDemoPresets } from '../../brushes/families.js'
import { buildNoiseTexture } from '../../brushes/noise-texture.js'
import { DEFAULT_PAPER_ASSETS } from '../../brushes/paper-textures.js'
import { buildStarShape } from '../../brushes/star-shape.js'
import {
  drawStrokeInCell, makeDiag,
  type Cell, type StrokePattern,
} from '../../eval/render-harness.js'
import type {
  LabControl, LabStrip, TuningLabSpec,
} from '../lab-types.js'
import { el, clearChildren, button } from './dom-helpers.js'

export type TuningLabHandle = {
  refresh(): void
  replay(): void
  dispose(): void
}

const STRIP_H = 86
const CANVAS_W = 720
const HEADER_PAD = 4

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

export const createTuningLab = (
  container: HTMLElement,
  spec: TuningLabSpec,
): TuningLabHandle => {
  clearChildren(container)
  const wrap = el('div', { className: 'tw-lab' })

  // Headline
  if (spec.headline) {
    wrap.append(el('p', { className: 'tw-text-muted tw-lab-headline' }, [spec.headline]))
  }

  // Canvas + replay row
  const canvasRow = el('div', { className: 'tw-lab-canvas-wrap' })
  const canvas = document.createElement('canvas')
  canvas.className = 'tw-lab-canvas'
  const canvasH = HEADER_PAD * 2 + spec.strips.length * STRIP_H
  canvas.style.width = `${CANVAS_W}px`
  canvas.style.height = `${canvasH}px`
  canvasRow.append(canvas)

  const labelOverlay = el('div', { className: 'tw-lab-strip-labels' })
  labelOverlay.style.height = `${canvasH}px`
  for (let i = 0; i < spec.strips.length; i++) {
    const strip = spec.strips[i]!
    const label = el('div', { className: 'tw-lab-strip-label' }, [strip.label])
    label.style.top = `${HEADER_PAD + i * STRIP_H}px`
    label.style.height = `${STRIP_H}px`
    labelOverlay.append(label)
  }
  canvasRow.append(labelOverlay)
  wrap.append(canvasRow)

  // Replay + status row
  const actions = el('div', { className: 'tw-lab-actions' })
  const status = el('span', { className: 'tw-lab-status' })
  const replayBtn = button('Replay strokes', () => replay(), { className: 'tw-btn' })
  actions.append(replayBtn, status)
  wrap.append(actions)

  // Per-strip controls
  const stripValues: StripValues[] = spec.strips.map(s => initialStripValues(s))
  const stripsContainer = el('div', { className: 'tw-lab-strips' })

  spec.strips.forEach((strip, idx) => {
    const card = el('div', { className: 'tw-lab-strip-card' })
    card.append(el('h4', { className: 'tw-card-h4' }, [`${strip.label} strip`]))
    if (strip.description) {
      card.append(el('p', { className: 'tw-text-muted' }, [strip.description]))
    }
    const controls = el('div', { className: 'tw-lab-strip-controls' })
    for (const c of strip.controls) {
      const row = el('label', { className: 'tw-control-row' })
      row.append(el('span', { className: 'tw-control-label' }, [c.label]))
      const widget = renderControl(c, stripValues[idx]!, () => scheduleRender())
      row.append(widget)
      controls.append(row)
    }
    card.append(controls)
    stripsContainer.append(card)
  })
  wrap.append(stripsContainer)
  container.append(wrap)

  // Engine + renderer
  const renderer = createWebGLRenderer()
  const wetSim = createWetSimulationModule({ renderer })
  const engine = createDrawingEngine({
    renderer,
    modules: [createMaterialsModule(), wetSim],
    deterministicTick: true,
  })

  let paintLayerId: LayerId | null = null
  let wetLayerId: LayerId | null = null
  let initialized = false
  let scheduledFrame = 0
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

    const wet = engine.addLayer({
      kind: 'material_raster',
      name: 'lab-wet',
      materialFamily: 'watercolor',
      materialParams: { paperId: 'cold-press-140', paperScale: 1.0, absorbency: 0.5 },
    })
    if (!wet.ok) throw new Error(wet.error.message)
    wetLayerId = wet.value.layerId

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
    if (paintLayerId === null || wetLayerId === null) return
    const tx = engine.beginTransaction('lab-clear')
    if (!tx.ok) return
    engine.removeLayer(paintLayerId)
    engine.removeLayer(wetLayerId)
    const paint = engine.addLayer({ kind: 'paint_raster', name: 'lab-paint' })
    if (paint.ok) paintLayerId = paint.value.layerId
    const wet = engine.addLayer({
      kind: 'material_raster',
      name: 'lab-wet',
      materialFamily: 'watercolor',
      materialParams: { paperId: 'cold-press-140', paperScale: 1.0, absorbency: 0.5 },
    })
    if (wet.ok) wetLayerId = wet.value.layerId
    engine.commitTransaction(tx.value.transactionId)
  }

  const drawAll = (): void => {
    initIfNeeded()
    wipeLayers()
    if (paintLayerId === null || wetLayerId === null) return

    const baseDef = findBasePreset(spec.basePresetId)
    const targetLayerKind: 'paint_raster' | 'material_raster' =
      spec.layer === 'watercolor' ? 'material_raster' : 'paint_raster'
    const targetLayerId = targetLayerKind === 'material_raster' ? wetLayerId : paintLayerId
    engine.setActiveLayer(targetLayerId)

    const diag = makeDiag()
    let ranWatercolor = false

    spec.strips.forEach((strip, idx) => {
      const def = applyControls(baseDef, strip, stripValues[idx]!)
      const stripPattern: StrokePattern = (strip.stroke ?? spec.strokePattern) as StrokePattern
      const cell: Cell = {
        x: 0,
        y: HEADER_PAD + idx * STRIP_H,
        w: CANVAS_W,
        h: STRIP_H,
      }
      const color: ColorRGBA = strip.strokeColor ?? { r: 0.13, g: 0.13, b: 0.13, a: 1 }
      const variantId = `${spec.basePresetId}-strip-${strip.id}`
      // Watercolor brushes have to render onto the material_raster
      // layer; non-watercolor onto the paint_raster. We never mix per
      // strip — if the lab spec says `watercolor`, every strip uses
      // the watercolor layer and the user picks watercolor-aware
      // base presets for those steps.
      drawStrokeInCell({
        engine,
        layerId: targetLayerId,
        brush: def,
        brushIdOverride: variantId,
        cell,
        color,
        strokeShape: stripPattern,
        diag,
        tileTag: `lab:${spec.basePresetId}:${strip.id}`,
      })
      if (targetLayerKind === 'material_raster') ranWatercolor = true
    })

    if (
      ranWatercolor && wetLayerId !== null
      && renderer.tickWetSimulation && renderer.bakeDryWetLayer
    ) {
      // Use the LAST strip's mutated brush params as the tick params
      // — close enough for V1, since strips that share a watercolor
      // lab usually only differ by one knob. The visual-tests panel
      // uses a per-tile param resolution; the lab is a tuning surface
      // not a regression baseline so a single per-render param bag
      // is fine.
      const lastStrip = spec.strips[spec.strips.length - 1]!
      const lastDef = applyControls(
        findBasePreset(spec.basePresetId),
        lastStrip,
        stripValues[stripValues.length - 1]!,
      )
      const wcParams = resolveWatercolorParams(lastDef.material?.params, undefined)
      const ticks = spec.tickCount ?? 25
      for (let t = 0; t < ticks; t++) {
        renderer.tickWetSimulation(wetLayerId, 16, wcParams)
      }
      renderer.bakeDryWetLayer(wetLayerId)
      wetSim.notifyLayerBaked(wetLayerId)
    }

    engine.requestRender()

    const errors = diag.failRegister + diag.failBegin + diag.failAppend + diag.failFinalize
    status.textContent = errors === 0
      ? `Drew ${diag.ok} strip${diag.ok === 1 ? '' : 's'}.`
      : `Drew ${diag.ok}, ${errors} error${errors === 1 ? '' : 's'}: ${diag.errors.slice(0, 1).join(' · ')}`
  }

  const scheduleRender = (): void => {
    if (disposed) return
    if (scheduledFrame) return
    scheduledFrame = requestAnimationFrame(() => {
      scheduledFrame = 0
      try { drawAll() } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        status.textContent = `Lab error: ${msg}`
      }
    })
  }

  const replay = (): void => scheduleRender()

  // First render on next frame so the canvas has its layout box.
  scheduleRender()

  return {
    refresh: () => scheduleRender(),
    replay,
    dispose: () => {
      disposed = true
      if (scheduledFrame) cancelAnimationFrame(scheduledFrame)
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
      const input = el('input', {
        type: 'range',
        min: String(control.min),
        max: String(control.max),
        step: String(control.step),
        value: String(state[control.id] ?? control.defaultValue),
      })
      const display = el('span', { className: 'tw-control-value' }, [
        formatNumber(Number(input.value), control.unit),
      ])
      input.addEventListener('input', () => {
        const v = Number(input.value)
        state[control.id] = v
        display.textContent = formatNumber(v, control.unit)
        onChange()
      })
      wrap.append(input, display)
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

const formatNumber = (v: number, unit?: string): string => {
  const s = Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(2)
  return unit ? `${s} ${unit}` : s
}
