/**
 * Renders one evaluation scenario (= one visual-tests Row) into a set of
 * 5 tile regions on the provided layers. Returns the per-tile Cell
 * coordinates so the metrics module can read pixels back afterwards.
 *
 * This is the one-row analogue of `renderGrid` in `visual-tests-panel.ts`.
 * It shares the same stroke primitives from `render-harness.ts`, and
 * the same wet-sim tick / bake sequencing so renders are faithful.
 */

import type {
  ColorRGBA,
  createDrawingEngine,
  DrawingRenderer,
  LayerId,
} from '@drawtopia/engine-core'
import { resolveWatercolorParams } from '@drawtopia/engine-core'
import {
  clone,
  drawStrokeInCell,
  makeDiag,
  PADDING,
  TILE_H,
  TILE_W,
  type Cell,
  type DiagCounters,
  type Row,
} from './render-harness.js'

type WetSimNotifier = { notifyLayerBaked(layerId: LayerId): void }

export type RenderedTile = {
  readonly tileIndex: number
  readonly label: string
  readonly region: Cell
  /** Layer the tile was drawn into — metrics must read from the same layer. */
  readonly layerId: LayerId
}

export type RenderScenarioArgs = {
  readonly engine: ReturnType<typeof createDrawingEngine>
  readonly renderer: DrawingRenderer
  readonly wetSimModule: WetSimNotifier
  readonly paintLayerId: LayerId
  readonly wetLayerId: LayerId
  readonly row: Row
  readonly basePresetBrush: import('@drawtopia/engine-core').BrushDefinition
  readonly rowTopY: number
  /** Reduce wet-sim tick counts so renders finish fast in headless runs. */
  readonly fast?: boolean
  /** Stable string used in per-tile brushId and diag tags. */
  readonly scenarioTag: string
}

export type RenderScenarioResult = {
  readonly tiles: readonly RenderedTile[]
  readonly diag: DiagCounters
}

const INK: ColorRGBA = { r: 0.13, g: 0.13, b: 0.13, a: 1 }
const UNDERLAY: ColorRGBA = { r: 0.85, g: 0.45, b: 0.25, a: 1 }

const scaleTickCount = (count: number | undefined, fast: boolean): number => {
  if (!count || count <= 0) return 0
  if (!fast) return count
  // In fast mode we aim for roughly one-quarter the tick count but never
  // less than 2 — any fewer and drying sweeps collapse into "no ticks".
  return Math.max(2, Math.round(count / 4))
}

const watercolorLayerParamsFromBrush = (
  def: import('@drawtopia/engine-core').BrushDefinition,
): Readonly<Record<string, unknown>> => {
  const authored = (def.material?.params ?? {}) as Readonly<Record<string, unknown>>
  const params: Record<string, unknown> = {
    paperId: 'cold-press-140',
    paperScale: 1.0,
    absorbency: 0.5,
    initialWetness: 0,
    paperGrainStrength: 0.5,
    paperTooth: 0,
    granulation: 0,
    pigmentDensity: 1.0,
  }
  for (const key of [
    'paperId',
    'paperScale',
    'absorbency',
    'initialWetness',
    'paperGrainStrength',
    'paperTooth',
    'granulation',
    'pigmentDensity',
  ] as const) {
    const value = authored[key]
    if (typeof value === 'string' && value.length > 0) params[key] = value
    if (typeof value === 'number' && Number.isFinite(value)) params[key] = value
  }
  return params
}

export const renderScenario = (args: RenderScenarioArgs): RenderScenarioResult => {
  const {
    engine, renderer, wetSimModule,
    paintLayerId, wetLayerId, row, basePresetBrush, rowTopY, fast, scenarioTag,
  } = args
  const diag = makeDiag()
  const rowStroke = row.stroke ?? 'scurve'
  const rowBase = row.override ? row.override(clone(basePresetBrush)) : basePresetBrush

  const tiles: RenderedTile[] = []
  for (let c = 0; c < row.tiles.length; c++) {
    const tile = row.tiles[c]!
    const cell: Cell = {
      x: PADDING + c * TILE_W,
      y: rowTopY,
      w: TILE_W - 6,
      h: TILE_H,
    }

    if (tile.underlay) {
      drawStrokeInCell({
        engine,
        layerId: paintLayerId,
        brush: rowBase,
        brushIdOverride: `${scenarioTag}-underlay-${c}`,
        cell,
        color: UNDERLAY,
        strokeShape: 'straight',
        thicknessScale: 2.0,
        diag,
        tileTag: `u${c}`,
      })
    }

    const variant = tile.mutate(clone(rowBase))
    const overlappingColors =
      tile.strokeColors && tile.strokeColors.length > 0 ? tile.strokeColors : null
    const strokeCount = overlappingColors
      ? overlappingColors.length
      : (row.strokesPerTile ?? 1)
    const targetLayerId =
      tile.targetLayerKind === 'material_raster' ? wetLayerId : paintLayerId
    if (tile.targetLayerKind === 'material_raster') {
      const layerParams = watercolorLayerParamsFromBrush(variant)
      const r = engine.setLayerMaterialParams(wetLayerId, layerParams)
      if (!r.ok && diag.errors.length < 10) {
        diag.errors.push(`${row.name}[${c}]:layerParams:${r.error.message}`)
      }
    }

    for (let s = 0; s < strokeCount; s++) {
      const sliceH = cell.h / strokeCount
      const strokeCell: Cell =
        overlappingColors || strokeCount === 1
          ? cell
          : { x: cell.x, y: cell.y + s * sliceH, w: cell.w, h: sliceH }
      const strokeColor = overlappingColors ? overlappingColors[s]! : INK
      drawStrokeInCell({
        engine,
        layerId: targetLayerId,
        brush: variant,
        brushIdOverride: `${scenarioTag}-${c}-${s}`,
        cell: strokeCell,
        color: strokeColor,
        strokeShape: rowStroke,
        diag,
        tileTag: `${row.name}[${c}]${strokeCount > 1 ? `/${s}` : ''}`,
      })
      if (
        tile.bakeBetweenColors
        && s < strokeCount - 1
        && tile.targetLayerKind === 'material_raster'
        && renderer.bakeDryWetLayer
      ) {
        renderer.bakeDryWetLayer(wetLayerId)
        wetSimModule.notifyLayerBaked(wetLayerId)
      }
    }

    if (
      tile.targetLayerKind === 'material_raster'
      && renderer.tickWetSimulation
      && renderer.bakeDryWetLayer
    ) {
      // Resolve the FULL numeric watercolor param bag from the variant's
      // material params. An earlier version enumerated a hand-picked
      // subset (bleed, dryingRate, capillaryRadius, wetness, flow) and
      // silently dropped everything else back to WATERCOLOR_DEFAULTS, so
      // any sweep of a per-tick param not in that list (edgeDarkening,
      // backrunStrength, paperScale, cellMode, ...) fed the shader the
      // same default value on every tile and the output was byte-
      // identical across the whole row.
      //
      const params = resolveWatercolorParams(
        variant.material?.params,
        watercolorLayerParamsFromBrush(variant),
      )
      const ticks = scaleTickCount(tile.tickCount, !!fast)
      for (let t = 0; t < ticks; t++) {
        renderer.tickWetSimulation(wetLayerId, 16, params)
      }
      renderer.bakeDryWetLayer(wetLayerId)
      wetSimModule.notifyLayerBaked(wetLayerId)
    }

    tiles.push({
      tileIndex: c,
      label: tile.label,
      region: cell,
      // Metrics should read from whichever layer the stroke ended up on;
      // material_raster tiles get baked into the wet layer's RGBA8.
      layerId: targetLayerId,
    })
  }

  return { tiles, diag }
}
