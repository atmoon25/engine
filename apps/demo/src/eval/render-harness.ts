/**
 * Shared stroke-rendering primitives for the visual-tests grid AND the
 * brush-evaluation runtime. Extracted from `visual-tests-panel.ts` so both
 * callers drive the engine through the same low-level path — register brush,
 * beginStroke, appendInput in chunks, finalizeStroke — and record the same
 * diagnostic counters.
 */

import type {
  createDrawingEngine,
  BrushDefinition,
  ColorRGBA,
  LayerId,
  NormalizedInputSample,
  WetDebugViewChannel,
} from '@drawtopia/engine-core'

export type StrokePattern =
  | 'scurve'
  | 'straight'
  | 'pressure-ramp'
  | 'jagged'
  | 'single-stamp'

export type TileMutation = (base: BrushDefinition) => BrushDefinition

export type Tile = {
  readonly label: string
  readonly mutate: TileMutation
  readonly underlay?: boolean
  readonly strokeColors?: readonly ColorRGBA[]
  readonly targetLayerKind?: 'paint_raster' | 'material_raster'
  readonly tickCount?: number
  readonly bakeBetweenColors?: boolean
  /**
   * Diagnostic: after strokes + ticks run on a watercolor tile, swap the
   * normal K-M bake for a false-color view of the simulation's internal
   * state (wetness map, velocity field, wet-vs-mass mismatch). Used by
   * the Wet-Debug rows in the visual-tests panel to make regressions
   * visible during the watercolor polish pass.
   */
  readonly debugWetView?: WetDebugViewChannel
}

export type Row = {
  readonly section: string
  readonly name: string
  readonly tiles: readonly Tile[]
  readonly stroke?: StrokePattern
  readonly override?: (d: BrushDefinition) => BrushDefinition
  readonly strokesPerTile?: number
}

export type Cell = {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export type DiagCounters = {
  ok: number
  failRegister: number
  failBegin: number
  failAppend: number
  failFinalize: number
  errors: string[]
}

export const TILE_W = 180
export const TILE_H = 90
export const TILE_LABEL_H = 22
export const SECTION_HEADING_H = 28
export const COLS = 5
export const PADDING = 8

export const makeDiag = (): DiagCounters => ({
  ok: 0,
  failRegister: 0,
  failBegin: 0,
  failAppend: 0,
  failFinalize: 0,
  errors: [],
})

export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))

export const drawStrokeInCell = (args: {
  engine: ReturnType<typeof createDrawingEngine>
  layerId: LayerId
  brush: BrushDefinition
  brushIdOverride: string
  cell: Cell
  color: ColorRGBA
  strokeShape: StrokePattern
  thicknessScale?: number
  diag: DiagCounters
  tileTag: string
}): void => {
  const { engine, layerId, brush, brushIdOverride, cell, color, strokeShape, thicknessScale, diag, tileTag } = args
  const record = (label: string, msg: string): void => {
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
      paint: { kind: 'solid', color },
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

export const sampleStroke = (cell: Cell, shape: StrokePattern): NormalizedInputSample[] => {
  if (shape === 'single-stamp') {
    const cx = cell.x + cell.w / 2
    const cy = cell.y + cell.h / 2
    return [
      makeSample('begin', cx, cy, 0, 0.8, 0),
      makeSample('end', cx, cy, 16, 0.8, 0),
    ]
  }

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
    } else if (shape === 'jagged') {
      const period = 0.18
      const tri = Math.abs(((t / period) % 2) - 1) * 2 - 1
      y = midY + tri * (amplitude * 0.8)
      pressure = 0.75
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

export const makeSample = (
  phase: 'begin' | 'move' | 'end',
  x: number,
  y: number,
  timestamp: number,
  pressure: number,
  tiltX: number,
): NormalizedInputSample => ({
  pointerId: 1,
  pointerType: 'pen',
  phase,
  x,
  y,
  timestamp,
  pressure,
  tiltX,
  tiltY: 0,
  isPrimary: true,
})
