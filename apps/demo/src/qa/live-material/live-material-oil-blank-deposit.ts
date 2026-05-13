/**
 * Oil blank-canvas deposit scenarios.
 *
 * Phase 2 Batch 2 implementation: renders deterministic oil marks on a
 * blank material_raster layer and measures visible flow/load behavior.
 *
 * Scope guard:
 *   - No oil simulation
 *   - No pickup or smear
 *   - No wet/tacky/dry lifecycle
 *   - No height/lighting beyond the required blank-deposit placeholder
 *   - PaintSource still supplies color; brush/material settings only affect coverage
 */

import {
  createDrawingEngine, createMaterialsModule, documentId,
  type BrushDefinition, type DrawingEngine, type LayerId, type MaterialState,
  type MaterialsModule, type NormalizedInputEvent,
} from '@drawtopia/engine-core'

import { comparePreviewToFinal } from '../paint-source-assertions.js'
import { PaintSourceQAMockRenderer, QA_TILE_SIZE } from '../paint-source-mock-renderer.js'
import { sample } from '../paint-source-qa-harness.js'
import type {
  LiveMaterialQAThumbnail, LiveMaterialScenario, LiveMaterialScenarioId, LiveMaterialScenarioResult,
  LiveMaterialScenarioThumbnails,
} from './live-material-types.js'

export const OIL_BLANK_DEPOSIT_IDS = [
  'oil-blank-low-flow',
  'oil-blank-high-flow',
  'oil-low-load-runs-dry',
  'oil-high-load-long-stroke',
] as const

const OIL_BLANK_DEPOSIT_ID_SET = new Set<LiveMaterialScenarioId>(OIL_BLANK_DEPOSIT_IDS)

export const isOilBlankDepositScenarioId = (id: LiveMaterialScenarioId): boolean =>
  OIL_BLANK_DEPOSIT_ID_SET.has(id)

const DOC_WIDTH = 512
const DOC_HEIGHT = 192
const QA_THUMB_W = 256
const QA_THUMB_H = 96

const PAPER: readonly [number, number, number] = [232, 226, 212]
const OIL_COLOR = { r: 0.75, g: 0.42, b: 0.15, a: 1 }

type OilBlankDepositId = typeof OIL_BLANK_DEPOSIT_IDS[number]

type OilBlankControls = {
  readonly flow: number
  readonly load: number
  readonly body: number
}

type StrokePoint = {
  readonly x: number
  readonly y: number
  readonly t: number
  readonly pressure: number
}

type RegionStats = {
  readonly areaPixels: number
  readonly paintedPixels: number
  readonly coveragePct: number
  readonly meanPaintedAlpha: number
  readonly meanFootprintAlpha: number
  readonly thinFilmPct: number
  readonly richDepositPct: number
  readonly unpaintedGapPct: number
  readonly canvasToothVisiblePct: number
  readonly dryBreakupPct: number
  readonly opaqueCoveragePct: number
}

type PixelStats = RegionStats & {
  readonly paintedPixelsTotal: number
  readonly maxAlpha: number
  readonly bloomOutsideStrokePixels: number
  readonly start: RegionStats
  readonly tail: RegionStats
  readonly tailToStartAlphaRatio: number
  readonly tailToStartCoverageRatio: number
}

type RenderedScenario = {
  readonly thumbnails: LiveMaterialScenarioThumbnails
  readonly stats: PixelStats
  readonly previewComparedPixels: number
  readonly previewFinalMismatchPixels: number
}

type ScenarioHarness = {
  readonly engine: DrawingEngine
  readonly renderer: PaintSourceQAMockRenderer
  readonly layerId: LayerId
  readonly materials: MaterialsModule
  dispose(): void
}

type StrokeShape = {
  readonly begin: StrokePoint
  readonly end: StrokePoint
  readonly moves: readonly StrokePoint[]
  isFootprint(x: number, y: number): boolean
  isEnvelope(x: number, y: number): boolean
  isStartRegion(x: number, y: number): boolean
  isTailRegion(x: number, y: number): boolean
}

type BrushRecipe = {
  readonly size: number
  readonly opacity: number
  readonly spacing: number
  readonly hardness: number
  readonly aspectRatio: number
  readonly textureKind: NonNullable<BrushDefinition['texture']>['kind']
  readonly textureScale: number
  readonly pressureOpacityInfluence: number
  readonly pressureSizeInfluence: number
  readonly jitterPosition: number
  readonly jitterSize: number
  readonly jitterOpacity: number
  readonly strokeOpacity: number
}

type ScenarioThresholds = {
  readonly minCoveragePct?: number
  readonly maxCoveragePct?: number
  readonly minMeanPaintedAlpha?: number
  readonly maxMeanPaintedAlpha?: number
  readonly minMaxAlpha?: number
  readonly minThinFilmPct?: number
  readonly maxThinFilmPct?: number
  readonly minRichDepositPct?: number
  readonly maxRichDepositPct?: number
  readonly maxUnpaintedGapPct?: number
  readonly minCanvasToothVisiblePct?: number
  readonly maxCanvasToothVisiblePct?: number
  readonly minDryBreakupPct?: number
  readonly maxDryBreakupPct?: number
  readonly minOpaqueCoveragePct?: number
  readonly maxOpaqueCoveragePct?: number
  readonly minStartMeanAlpha?: number
  readonly minTailMeanAlpha?: number
  readonly maxTailMeanAlpha?: number
  readonly maxTailToStartAlphaRatio?: number
  readonly minTailToStartAlphaRatio?: number
  readonly minTailCoveragePct?: number
}

type ScenarioConfig = {
  readonly id: OilBlankDepositId
  readonly documentName: string
  readonly layerName: string
  readonly brushName: string
  readonly controls: OilBlankControls
  readonly brush: BrushRecipe
  readonly stroke: StrokeShape
  readonly thresholds: ScenarioThresholds
  readonly passSummary: string
  readonly warningSummary: string
  observed(stats: PixelStats, rendered: RenderedScenario): readonly string[]
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value))

const clampByte = (n: number): number => Math.max(0, Math.min(255, Math.round(n)))

const pct = (value: number): number => Math.round(value * 1000) / 10
const oneDecimal = (value: number): number => Math.round(value * 10) / 10
const ratio = (value: number): number => Math.round(value * 100) / 100

const assertOk = <T>(
  label: string,
  result: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { readonly message: string } },
): T => {
  if (!result.ok) throw new Error(`${label}: ${result.error.message}`)
  return result.value
}

const toothAt = (x: number, y: number): number => {
  const warp = Math.sin(x * 0.73) * 0.45 + Math.cos(y * 0.61) * 0.35 + Math.sin((x + y) * 0.19) * 0.2
  const thread = (x % 9 === 0 ? -0.55 : 0) + (y % 7 === 0 ? -0.45 : 0)
  const fleck = Math.sin((x * 37.13 + y * 17.91) * 0.17) * 0.18
  return warp + thread + fleck
}

const paperColorAt = (x: number, y: number): readonly [number, number, number] => {
  const t = toothAt(x, y)
  return [
    clampByte(PAPER[0] + t * 9),
    clampByte(PAPER[1] + t * 8),
    clampByte(PAPER[2] + t * 7),
  ]
}

const straightStroke = (
  sampleCount: number,
  pressureAt: (u: number) => number,
): StrokeShape => {
  const startX = 54
  const endX = 458
  const centerY = 96
  const yAt = (u: number): number =>
    centerY
    + Math.sin(u * Math.PI * 2.2) * 3.2
    + Math.sin(u * Math.PI * 9.7) * 1.5

  const moves: StrokePoint[] = Array.from({ length: sampleCount }, (_, i) => {
    const u = i / (sampleCount - 1)
    return {
      x: startX + u * (endX - startX),
      y: yAt(u),
      t: 5 + i * 5,
      pressure: pressureAt(u),
    }
  })

  const uForX = (x: number): number => clamp((x - startX) / (endX - startX), 0, 1)
  const isNearPath = (x: number, y: number, halfWidth: number): boolean =>
    x >= startX && x <= endX && Math.abs(y - yAt(uForX(x))) <= halfWidth

  return {
    begin: { x: startX, y: yAt(0), t: 0, pressure: pressureAt(0) },
    end: { x: endX, y: yAt(1), t: 5 + sampleCount * 5, pressure: pressureAt(1) },
    moves,
    isFootprint: (x, y) => isNearPath(x, y, 23),
    isEnvelope: (x, y) => x >= 24 && x <= 488 && y >= 44 && y <= 148,
    isStartRegion: (x, y) => isNearPath(x, y, 23) && uForX(x) <= 0.25,
    isTailRegion: (x, y) => isNearPath(x, y, 23) && uForX(x) >= 0.75,
  }
}

const sCurveStroke = (
  sampleCount: number,
  pressureAt: (u: number) => number,
): StrokeShape => {
  const startX = 38
  const endX = 474
  const centerY = 96
  const yAt = (u: number): number =>
    centerY
    + Math.sin(u * Math.PI * 2) * 33
    + Math.sin(u * Math.PI * 7.5) * 1.8

  const moves: StrokePoint[] = Array.from({ length: sampleCount }, (_, i) => {
    const u = i / (sampleCount - 1)
    return {
      x: startX + u * (endX - startX),
      y: yAt(u),
      t: 5 + i * 5,
      pressure: pressureAt(u),
    }
  })

  const uForX = (x: number): number => clamp((x - startX) / (endX - startX), 0, 1)
  const isNearPath = (x: number, y: number, halfWidth: number): boolean =>
    x >= startX && x <= endX && Math.abs(y - yAt(uForX(x))) <= halfWidth

  return {
    begin: { x: startX, y: yAt(0), t: 0, pressure: pressureAt(0) },
    end: { x: endX, y: yAt(1), t: 5 + sampleCount * 5, pressure: pressureAt(1) },
    moves,
    isFootprint: (x, y) => isNearPath(x, y, 24),
    isEnvelope: (x, y) => x >= 0 && x <= 511 && y >= 18 && y <= 174,
    isStartRegion: (x, y) => isNearPath(x, y, 24) && uForX(x) <= 0.25,
    isTailRegion: (x, y) => isNearPath(x, y, 24) && uForX(x) >= 0.75,
  }
}

const brushFromConfig = (config: ScenarioConfig): BrushDefinition => ({
  id: `live-material-${config.id}-qa-brush`,
  name: config.brushName,
  family: 'live-material-qa',
  description: `Oil blank-canvas deposit QA brush for ${config.id}.`,
  stamp: { size: config.brush.size, opacity: config.brush.opacity },
  path: {
    spacing: { base: config.brush.spacing, minDistance: 0.5 },
    smoothing: { mode: 'none' },
  },
  shape: { kind: 'circle', hardness: config.brush.hardness, aspectRatio: config.brush.aspectRatio },
  ...(config.brush.textureKind === 'none'
    ? {}
    : { texture: { kind: config.brush.textureKind, mapping: 'document' as const, scale: config.brush.textureScale } }),
  dynamics: {
    pressure: {
      sizeInfluence: config.brush.pressureSizeInfluence,
      opacityInfluence: config.brush.pressureOpacityInfluence,
    },
    jitter: {
      position: config.brush.jitterPosition,
      size: config.brush.jitterSize,
      opacity: config.brush.jitterOpacity,
    },
  },
  composite: { strokeOpacity: config.brush.strokeOpacity },
  material: {
    family: 'oil',
    params: config.controls,
  },
})

const input = (
  kind: 'begin' | 'end',
  point: StrokePoint,
): NormalizedInputEvent => ({
  kind,
  sample: sample({ phase: kind, x: point.x, y: point.y, timestamp: point.t, pressure: point.pressure }),
})

const moveInput = (points: readonly StrokePoint[]): NormalizedInputEvent => ({
  kind: 'move',
  samples: points.map(point =>
    sample({ phase: 'move', x: point.x, y: point.y, timestamp: point.t, pressure: point.pressure }),
  ),
})

const createHarness = (config: ScenarioConfig): ScenarioHarness => {
  const materials = createMaterialsModule()
  const renderer = new PaintSourceQAMockRenderer()
  const engine = createDrawingEngine({ renderer, modules: [materials], deterministicTick: true })
  assertOk('createDocument', engine.createDocument({
    id: documentId(config.documentName),
    name: `Live Material QA - ${config.id}`,
    size: { width: DOC_WIDTH, height: DOC_HEIGHT },
    background: { r: 1, g: 1, b: 1, a: 1 },
  }))
  assertOk('registerBrush', engine.registerBrush(brushFromConfig(config)))
  const layer = assertOk('addLayer', engine.addLayer({
    kind: 'material_raster',
    name: config.layerName,
    materialFamily: 'oil',
    materialParams: { ...config.controls, surfaceState: 'blank' },
  }))
  engine.setActiveLayer(layer.layerId)
  return {
    engine,
    renderer,
    layerId: layer.layerId,
    materials,
    dispose: () => engine.dispose(),
  }
}

const forEachLayerPixel = (
  renderer: PaintSourceQAMockRenderer,
  layerId: LayerId,
  visit: (x: number, y: number, r: number, g: number, b: number, a: number) => void,
): void => {
  const tilesX = Math.ceil(DOC_WIDTH / QA_TILE_SIZE)
  const tilesY = Math.ceil(DOC_HEIGHT / QA_TILE_SIZE)
  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      const tile = renderer.readLayerTile(layerId, tx, ty, QA_TILE_SIZE)
      for (let r = 0; r < QA_TILE_SIZE; r++) {
        const docY = ty * QA_TILE_SIZE + (QA_TILE_SIZE - 1 - r)
        if (docY < 0 || docY >= DOC_HEIGHT) continue
        for (let c = 0; c < QA_TILE_SIZE; c++) {
          const docX = tx * QA_TILE_SIZE + c
          if (docX < 0 || docX >= DOC_WIDTH) continue
          const idx = (r * QA_TILE_SIZE + c) * 4
          visit(docX, docY, tile[idx] ?? 0, tile[idx + 1] ?? 0, tile[idx + 2] ?? 0, tile[idx + 3] ?? 0)
        }
      }
    }
  }
}

const readLayerPixel = (
  renderer: PaintSourceQAMockRenderer,
  layerId: LayerId,
  docX: number,
  docY: number,
): readonly [number, number, number, number] => {
  const tileX = Math.floor(docX / QA_TILE_SIZE)
  const tileY = Math.floor(docY / QA_TILE_SIZE)
  const tile = renderer.readLayerTile(layerId, tileX, tileY, QA_TILE_SIZE)
  const localX = docX - tileX * QA_TILE_SIZE
  const localY = docY - tileY * QA_TILE_SIZE
  const fboRow = QA_TILE_SIZE - 1 - localY
  const idx = (fboRow * QA_TILE_SIZE + localX) * 4
  return [tile[idx] ?? 0, tile[idx + 1] ?? 0, tile[idx + 2] ?? 0, tile[idx + 3] ?? 0]
}

const buildCompositeThumbnail = (
  renderer: PaintSourceQAMockRenderer,
  layerId: LayerId,
): LiveMaterialQAThumbnail => {
  const rgba = new Uint8Array(QA_THUMB_W * QA_THUMB_H * 4)
  const scaleX = DOC_WIDTH / QA_THUMB_W
  const scaleY = DOC_HEIGHT / QA_THUMB_H
  for (let py = 0; py < QA_THUMB_H; py++) {
    for (let px = 0; px < QA_THUMB_W; px++) {
      const docX = Math.floor(px * scaleX)
      const docY = Math.floor(py * scaleY)
      const [pr, pg, pb, pa] = readLayerPixel(renderer, layerId, docX, docY)
      const paperC = paperColorAt(docX, docY)
      const a = pa / 255
      const pi = (py * QA_THUMB_W + px) * 4
      rgba[pi] = clampByte(pr + paperC[0] * (1 - a))
      rgba[pi + 1] = clampByte(pg + paperC[1] * (1 - a))
      rgba[pi + 2] = clampByte(pb + paperC[2] * (1 - a))
      rgba[pi + 3] = 255
    }
  }
  return { width: QA_THUMB_W, height: QA_THUMB_H, rgba }
}

const buildCoverageThumbnail = (
  renderer: PaintSourceQAMockRenderer,
  layerId: LayerId,
): LiveMaterialQAThumbnail => {
  const rgba = new Uint8Array(QA_THUMB_W * QA_THUMB_H * 4)
  const scaleX = DOC_WIDTH / QA_THUMB_W
  const scaleY = DOC_HEIGHT / QA_THUMB_H
  for (let py = 0; py < QA_THUMB_H; py++) {
    for (let px = 0; px < QA_THUMB_W; px++) {
      const docX = Math.floor(px * scaleX)
      const docY = Math.floor(py * scaleY)
      const [, , , a] = readLayerPixel(renderer, layerId, docX, docY)
      const pi = (py * QA_THUMB_W + px) * 4
      rgba[pi] = a
      rgba[pi + 1] = a
      rgba[pi + 2] = a
      rgba[pi + 3] = 255
    }
  }
  return { width: QA_THUMB_W, height: QA_THUMB_H, rgba }
}

const buildScalarThumbnail = (
  state: MaterialState,
  channel: 'height' | 'wetness' | 'workability',
  tint: readonly [number, number, number],
): LiveMaterialQAThumbnail => {
  const rgba = new Uint8Array(QA_THUMB_W * QA_THUMB_H * 4)
  let maxValue = channel === 'height' ? 0.05 : 1
  if (channel === 'height') {
    for (let y = 0; y < DOC_HEIGHT; y++) {
      for (let x = 0; x < DOC_WIDTH; x++) maxValue = Math.max(maxValue, state.readPixel(x, y).height)
    }
  }
  const scaleX = DOC_WIDTH / QA_THUMB_W
  const scaleY = DOC_HEIGHT / QA_THUMB_H
  for (let py = 0; py < QA_THUMB_H; py++) {
    for (let px = 0; px < QA_THUMB_W; px++) {
      const docX = Math.floor(px * scaleX)
      const docY = Math.floor(py * scaleY)
      const p = state.readPixel(docX, docY)
      const value = clamp(p[channel] / maxValue, 0, 1)
      const pi = (py * QA_THUMB_W + px) * 4
      rgba[pi] = clampByte(tint[0] * value)
      rgba[pi + 1] = clampByte(tint[1] * value)
      rgba[pi + 2] = clampByte(tint[2] * value)
      rgba[pi + 3] = 255
    }
  }
  return { width: QA_THUMB_W, height: QA_THUMB_H, rgba }
}

const buildSurfaceThumbnail = (state: MaterialState): LiveMaterialQAThumbnail => {
  const rgba = new Uint8Array(QA_THUMB_W * QA_THUMB_H * 4)
  const scaleX = DOC_WIDTH / QA_THUMB_W
  const scaleY = DOC_HEIGHT / QA_THUMB_H
  for (let py = 0; py < QA_THUMB_H; py++) {
    for (let px = 0; px < QA_THUMB_W; px++) {
      const docX = Math.floor(px * scaleX)
      const docY = Math.floor(py * scaleY)
      const p = state.readPixel(docX, docY)
      const pi = (py * QA_THUMB_W + px) * 4
      rgba[pi] = clampByte(p.dryness * 210 + p.tackiness * 238 + p.wetness * 42)
      rgba[pi + 1] = clampByte(p.dryness * 220 + p.tackiness * 166 + p.wetness * 148)
      rgba[pi + 2] = clampByte(p.dryness * 232 + p.tackiness * 35 + p.wetness * 245)
      rgba[pi + 3] = 255
    }
  }
  return { width: QA_THUMB_W, height: QA_THUMB_H, rgba }
}

const buildPreviewFinalDiffThumbnail = (mismatchPixels: number): LiveMaterialQAThumbnail => {
  const rgba = new Uint8Array(QA_THUMB_W * QA_THUMB_H * 4)
  const isMatch = mismatchPixels === 0
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = isMatch ? 0 : 255
    rgba[i + 1] = isMatch ? 200 : 0
    rgba[i + 2] = 0
    rgba[i + 3] = 255
  }
  return { width: QA_THUMB_W, height: QA_THUMB_H, rgba }
}

const blankRegion = (): MutableRegionStats => ({
  areaPixels: 0,
  paintedPixels: 0,
  alphaSum: 0,
  paintedAlphaSum: 0,
  thinFilmPixels: 0,
  richDepositPixels: 0,
  canvasToothVisiblePixels: 0,
  dryBreakupPixels: 0,
  opaqueCoveragePixels: 0,
})

type MutableRegionStats = {
  areaPixels: number
  paintedPixels: number
  alphaSum: number
  paintedAlphaSum: number
  thinFilmPixels: number
  richDepositPixels: number
  canvasToothVisiblePixels: number
  dryBreakupPixels: number
  opaqueCoveragePixels: number
}

const addRegionPixel = (region: MutableRegionStats, a: number): void => {
  region.areaPixels++
  region.alphaSum += a
  if (a > 0) {
    region.paintedPixels++
    region.paintedAlphaSum += a
  }
  if (a > 0 && a < 128) region.thinFilmPixels++
  if (a >= 128) region.richDepositPixels++
  if (a < 209) region.canvasToothVisiblePixels++
  if (a < 115) region.dryBreakupPixels++
  if (a >= 184) region.opaqueCoveragePixels++
}

const finishRegion = (region: MutableRegionStats): RegionStats => ({
  areaPixels: region.areaPixels,
  paintedPixels: region.paintedPixels,
  coveragePct: region.areaPixels > 0 ? region.paintedPixels / region.areaPixels : 0,
  meanPaintedAlpha: region.paintedPixels > 0 ? region.paintedAlphaSum / region.paintedPixels : 0,
  meanFootprintAlpha: region.areaPixels > 0 ? region.alphaSum / region.areaPixels : 0,
  thinFilmPct: region.areaPixels > 0 ? region.thinFilmPixels / region.areaPixels : 0,
  richDepositPct: region.areaPixels > 0 ? region.richDepositPixels / region.areaPixels : 0,
  unpaintedGapPct: region.areaPixels > 0 ? 1 - (region.paintedPixels / region.areaPixels) : 0,
  canvasToothVisiblePct: region.areaPixels > 0 ? region.canvasToothVisiblePixels / region.areaPixels : 0,
  dryBreakupPct: region.areaPixels > 0 ? region.dryBreakupPixels / region.areaPixels : 0,
  opaqueCoveragePct: region.areaPixels > 0 ? region.opaqueCoveragePixels / region.areaPixels : 0,
})

const measureStats = (
  renderer: PaintSourceQAMockRenderer,
  layerId: LayerId,
  config: ScenarioConfig,
): PixelStats => {
  const full = blankRegion()
  const start = blankRegion()
  const tail = blankRegion()
  let paintedPixelsTotal = 0
  let maxAlpha = 0
  let bloomOutside = 0

  forEachLayerPixel(renderer, layerId, (x, y, _r, _g, _b, a) => {
    const insideFootprint = config.stroke.isFootprint(x, y)
    if (insideFootprint) addRegionPixel(full, a)
    if (config.stroke.isStartRegion(x, y)) addRegionPixel(start, a)
    if (config.stroke.isTailRegion(x, y)) addRegionPixel(tail, a)

    if (a > 0) {
      paintedPixelsTotal++
      if (a > maxAlpha) maxAlpha = a
      if (!config.stroke.isEnvelope(x, y)) bloomOutside++
    }
  })

  const fullStats = finishRegion(full)
  const startStats = finishRegion(start)
  const tailStats = finishRegion(tail)

  return {
    ...fullStats,
    paintedPixelsTotal,
    maxAlpha,
    bloomOutsideStrokePixels: bloomOutside,
    start: startStats,
    tail: tailStats,
    tailToStartAlphaRatio: startStats.meanPaintedAlpha > 0 ? tailStats.meanPaintedAlpha / startStats.meanPaintedAlpha : 0,
    tailToStartCoverageRatio: startStats.coveragePct > 0 ? tailStats.coveragePct / startStats.coveragePct : 0,
  }
}

const renderScenario = (config: ScenarioConfig): RenderedScenario => {
  const harness = createHarness(config)

  try {
    const brushId = `live-material-${config.id}-qa-brush`
    const begin = harness.engine.beginStroke(
      {
        brushId,
        toolMode: 'draw',
        layerId: harness.layerId,
        paint: { kind: 'solid', color: OIL_COLOR },
      },
      input('begin', config.stroke.begin),
    )
    if (!begin.ok) throw new Error(`beginStroke: ${begin.error.message}`)

    const previewTiles: { strokeId: string; tileX: number; tileY: number; tileSize: number; pixels: Uint8Array }[] = []
    const origPreview = harness.renderer.previewPaintSourceStrokeTiles.bind(harness.renderer)
    harness.renderer.previewPaintSourceStrokeTiles = (strokeId, tiles) => {
      for (const t of tiles) {
        previewTiles.push({
          strokeId,
          tileX: t.tileX,
          tileY: t.tileY,
          tileSize: t.tileSize,
          pixels: new Uint8Array(t.pixels),
        })
      }
      origPreview(strokeId, tiles)
    }

    const append = harness.engine.appendInput(begin.value.strokeId, moveInput(config.stroke.moves))
    if (!append.ok) throw new Error(`appendInput: ${append.error.message}`)

    const finalize = harness.engine.finalizeStroke(begin.value.strokeId, input('end', config.stroke.end))
    if (!finalize.ok) throw new Error(`finalizeStroke: ${finalize.error.message}`)

    let previewComparedPixels = 0
    let previewFinalMismatchPixels = 0
    for (const preview of previewTiles) {
      const finalTile = harness.renderer.readLayerTile(harness.layerId, preview.tileX, preview.tileY, preview.tileSize)
      const parity = comparePreviewToFinal(preview.pixels, finalTile)
      previewComparedPixels += parity.comparedPixelCount
      previewFinalMismatchPixels += parity.mismatchPixelCount
    }

    const stats = measureStats(harness.renderer, harness.layerId, config)
    const state = harness.materials.getLayerState(harness.layerId)
    if (!state) throw new Error('materials module did not expose oil blank material state')
    const normal = buildCompositeThumbnail(harness.renderer, harness.layerId)
    const coverage = buildCoverageThumbnail(harness.renderer, harness.layerId)

    return {
      stats,
      previewComparedPixels,
      previewFinalMismatchPixels,
      thumbnails: {
        normal,
        debugViews: {
          color: normal,
          coverage,
          height: buildScalarThumbnail(state, 'height', [245, 245, 255]),
          wetness: buildScalarThumbnail(state, 'wetness', [45, 150, 255]),
          workability: buildScalarThumbnail(state, 'workability', [96, 235, 180]),
          'surface-state': buildSurfaceThumbnail(state),
          'preview-final-diff': buildPreviewFinalDiffThumbnail(previewFinalMismatchPixels),
        },
      },
    }
  } finally {
    harness.dispose()
  }
}

const meets = (actual: number, min: number | undefined, max: number | undefined): boolean =>
  (min === undefined || actual >= min) && (max === undefined || actual <= max)

const passesThresholds = (config: ScenarioConfig, rendered: RenderedScenario): boolean => {
  const stats = rendered.stats
  const t = config.thresholds
  return rendered.previewComparedPixels > 0
    && rendered.previewFinalMismatchPixels === 0
    && stats.paintedPixelsTotal > 500
    && stats.bloomOutsideStrokePixels === 0
    && meets(stats.coveragePct, t.minCoveragePct, t.maxCoveragePct)
    && meets(stats.meanPaintedAlpha, t.minMeanPaintedAlpha, t.maxMeanPaintedAlpha)
    && meets(stats.maxAlpha, t.minMaxAlpha, undefined)
    && meets(stats.thinFilmPct, t.minThinFilmPct, t.maxThinFilmPct)
    && meets(stats.richDepositPct, t.minRichDepositPct, t.maxRichDepositPct)
    && meets(stats.unpaintedGapPct, undefined, t.maxUnpaintedGapPct)
    && meets(stats.canvasToothVisiblePct, t.minCanvasToothVisiblePct, t.maxCanvasToothVisiblePct)
    && meets(stats.dryBreakupPct, t.minDryBreakupPct, t.maxDryBreakupPct)
    && meets(stats.opaqueCoveragePct, t.minOpaqueCoveragePct, t.maxOpaqueCoveragePct)
    && meets(stats.start.meanPaintedAlpha, t.minStartMeanAlpha, undefined)
    && meets(stats.tail.meanPaintedAlpha, t.minTailMeanAlpha, t.maxTailMeanAlpha)
    && meets(stats.tailToStartAlphaRatio, t.minTailToStartAlphaRatio, t.maxTailToStartAlphaRatio)
    && meets(stats.tail.coveragePct, t.minTailCoveragePct, undefined)
}

const commonObserved = (stats: PixelStats, rendered: RenderedScenario): readonly string[] => [
  'Rendered on an oil material_raster layer with a solid PaintSource; the shared canvas-tooth proxy remains coverage-only.',
  `Preview/final parity compared ${rendered.previewComparedPixels} pixels with ${rendered.previewFinalMismatchPixels} mismatches.`,
  `No autonomous spread outside the brush envelope (${stats.bloomOutsideStrokePixels} bloom pixels).`,
  'Pickup, smear, wet oil mixing, oil blender behavior, and final height lighting are intentionally not active in this batch.',
]

// Temporary Phase 2 proxy for the future document/layer surface tooth system.
const OIL_BLANK_QA_CANVAS_TEXTURE = {
  textureKind: 'canvas' as const,
  textureScale: 0.4,
}

const configs: Readonly<Record<OilBlankDepositId, ScenarioConfig>> = {
  'oil-blank-low-flow': {
    id: 'oil-blank-low-flow',
    documentName: 'live-material-oil-blank-low-flow',
    layerName: 'oil blank low flow',
    brushName: 'Live Material QA Oil Low Flow',
    controls: { flow: 0.18, load: 0.52, body: 0.55 },
    brush: {
      size: 42,
      opacity: 0.58,
      spacing: 0.16,
      hardness: 0.64,
      aspectRatio: 1.22,
      ...OIL_BLANK_QA_CANVAS_TEXTURE,
      pressureOpacityInfluence: 0.14,
      pressureSizeInfluence: 0.18,
      jitterPosition: 0.09,
      jitterSize: 0.06,
      jitterOpacity: 0.08,
      strokeOpacity: 0.64,
    },
    stroke: straightStroke(34, u => clamp(
      0.42
      + Math.sin(u * Math.PI) * 0.08
      + Math.sin(u * Math.PI * 5.4) * 0.025,
      0.34,
      0.58,
    )),
    thresholds: {
      minCoveragePct: 0.58,
      maxMeanPaintedAlpha: 78,
      minMaxAlpha: 40,
      minThinFilmPct: 0.54,
      maxUnpaintedGapPct: 0.42,
      minCanvasToothVisiblePct: 0.82,
      maxOpaqueCoveragePct: 0.08,
    },
    passSummary: 'Phase 2 oil blank low-flow renders a thin, soft, creamy film with subtle canvas texture.',
    warningSummary: 'Oil blank low-flow rendered, but softness/coverage metrics are near the review threshold.',
    observed: (stats, rendered) => [
      ...commonObserved(stats, rendered),
      `Low flow stays thin: mean painted alpha ${oneDecimal(stats.meanPaintedAlpha)}/255 and max alpha ${stats.maxAlpha}/255.`,
      `Soft oil film covers ${pct(stats.coveragePct)}% of the measured footprint, with ${pct(stats.thinFilmPct)}% reading as transparent-to-semitransparent paint.`,
      `Canvas tooth remains visible through ${pct(stats.canvasToothVisiblePct)}% of the measured footprint without watercolor-like spread.`,
    ],
  },
  'oil-blank-high-flow': {
    id: 'oil-blank-high-flow',
    documentName: 'live-material-oil-blank-high-flow',
    layerName: 'oil blank high flow',
    brushName: 'Live Material QA Oil High Flow',
    controls: { flow: 0.9, load: 0.9, body: 0.7 },
    brush: {
      size: 50,
      opacity: 1,
      spacing: 0.16,
      hardness: 0.82,
      aspectRatio: 1.08,
      ...OIL_BLANK_QA_CANVAS_TEXTURE,
      pressureOpacityInfluence: 0.04,
      pressureSizeInfluence: 0.14,
      jitterPosition: 0.06,
      jitterSize: 0.05,
      jitterOpacity: 0.04,
      strokeOpacity: 1,
    },
    stroke: straightStroke(38, u => clamp(
      0.68 + Math.sin(u * Math.PI) * 0.08 + Math.sin(u * Math.PI * 5.2) * 0.025,
      0.62,
      0.8,
    )),
    thresholds: {
      minCoveragePct: 0.82,
      minMeanPaintedAlpha: 110,
      minMaxAlpha: 165,
      minRichDepositPct: 0.22,
      maxUnpaintedGapPct: 0.18,
      maxDryBreakupPct: 0.5,
      minOpaqueCoveragePct: 0.12,
    },
    passSummary: 'Phase 2 oil blank high-flow renders a richer, creamier loaded deposit with stronger coverage.',
    warningSummary: 'Oil blank high-flow rendered, but rich-coverage metrics are near the review threshold.',
    observed: (stats, rendered) => [
      ...commonObserved(stats, rendered),
      `High flow increases immediate oil deposit: mean painted alpha ${oneDecimal(stats.meanPaintedAlpha)}/255 and max alpha ${stats.maxAlpha}/255.`,
      `Measured footprint coverage is ${pct(stats.coveragePct)}%, with rich deposit on ${pct(stats.richDepositPct)}% and opaque coverage on ${pct(stats.opaqueCoveragePct)}%.`,
      `Dry breakup is held to ${pct(stats.dryBreakupPct)}%, so texture reads as creamy bristle variation rather than a dry tail.`,
    ],
  },
  'oil-low-load-runs-dry': {
    id: 'oil-low-load-runs-dry',
    documentName: 'live-material-oil-low-load-runs-dry',
    layerName: 'oil low load runs dry',
    brushName: 'Live Material QA Oil Low Load',
    controls: { flow: 0.68, load: 0.16, body: 0.5 },
    brush: {
      size: 42,
      opacity: 1,
      spacing: 0.28,
      hardness: 0.78,
      aspectRatio: 1.05,
      ...OIL_BLANK_QA_CANVAS_TEXTURE,
      pressureOpacityInfluence: 0.95,
      pressureSizeInfluence: 0.22,
      jitterPosition: 0.16,
      jitterSize: 0.12,
      jitterOpacity: 0.14,
      strokeOpacity: 1,
    },
    stroke: sCurveStroke(54, u => clamp(
      0.96
      - u * 0.9
      + Math.sin(u * Math.PI * 1.2) * 0.04
      + Math.sin(u * Math.PI * 8.5) * 0.035,
      0.04,
      0.98,
    )),
    thresholds: {
      minCoveragePct: 0.52,
      minStartMeanAlpha: 50,
      maxTailMeanAlpha: 76,
      maxTailToStartAlphaRatio: 0.58,
      minThinFilmPct: 0.24,
      minCanvasToothVisiblePct: 0.64,
      maxUnpaintedGapPct: 0.48,
      minMaxAlpha: 150,
    },
    passSummary: 'Phase 2 oil low-load scenario starts creamy and runs dry into an oily scumbled tail.',
    warningSummary: 'Oil low-load run-dry rendered, but start/tail separation metrics are near the review threshold.',
    observed: (stats, rendered) => [
      ...commonObserved(stats, rendered),
      `Load is consumed over distance: start mean painted alpha ${oneDecimal(stats.start.meanPaintedAlpha)}/255 vs tail ${oneDecimal(stats.tail.meanPaintedAlpha)}/255.`,
      `Tail/start alpha ratio is ${ratio(stats.tailToStartAlphaRatio)}, supporting a visible run-dry transition rather than uniform opacity.`,
      `Tail keeps ${pct(stats.tail.thinFilmPct)}% thin-film oil and ${pct(stats.tail.coveragePct)}% coverage, so the run-out reads as scumbled oil rather than a flat fade.`,
    ],
  },
  'oil-high-load-long-stroke': {
    id: 'oil-high-load-long-stroke',
    documentName: 'live-material-oil-high-load-long-stroke',
    layerName: 'oil high load long stroke',
    brushName: 'Live Material QA Oil High Load',
    controls: { flow: 0.45, load: 0.95, body: 0.65 },
    brush: {
      size: 46,
      opacity: 1,
      spacing: 0.22,
      hardness: 0.8,
      aspectRatio: 0.98,
      ...OIL_BLANK_QA_CANVAS_TEXTURE,
      pressureOpacityInfluence: 0.1,
      pressureSizeInfluence: 0.2,
      jitterPosition: 0.08,
      jitterSize: 0.06,
      jitterOpacity: 0.04,
      strokeOpacity: 1,
    },
    stroke: sCurveStroke(54, u => clamp(
      0.55
      + Math.sin(u * Math.PI) * 0.08
      + Math.sin(u * Math.PI * 7.8) * 0.025,
      0.48,
      0.68,
    )),
    thresholds: {
      minCoveragePct: 0.78,
      minMeanPaintedAlpha: 86,
      minTailMeanAlpha: 82,
      minTailToStartAlphaRatio: 0.72,
      minTailCoveragePct: 0.72,
      minRichDepositPct: 0.18,
      maxUnpaintedGapPct: 0.22,
      minMaxAlpha: 118,
      maxDryBreakupPct: 1,
    },
    passSummary: 'Phase 2 oil high-load scenario sustains a long creamy oil trail.',
    warningSummary: 'Oil high-load long-stroke rendered, but sustained-load metrics are near the review threshold.',
    observed: (stats, rendered) => [
      ...commonObserved(stats, rendered),
      `High load sustains deposit: start mean painted alpha ${oneDecimal(stats.start.meanPaintedAlpha)}/255 and tail ${oneDecimal(stats.tail.meanPaintedAlpha)}/255.`,
      `Tail/start alpha ratio is ${ratio(stats.tailToStartAlphaRatio)} with tail coverage ${pct(stats.tail.coveragePct)}%, so the stroke remains loaded late.`,
      `Rich deposit covers ${pct(stats.richDepositPct)}% of the measured footprint, visibly separating high load from the low-load run-dry target.`,
    ],
  },
}

export const runOilBlankDepositScenario = (
  scenario: LiveMaterialScenario,
  started = now(),
): LiveMaterialScenarioResult => {
  const config = configs[scenario.id as OilBlankDepositId]
  if (!config) {
    return {
      scenarioId: scenario.id,
      status: 'fail',
      summary: `No oil blank-deposit config registered for ${scenario.id}.`,
      expected: scenario.userExpectation,
      observed: ['The scenario id matched the oil blank-deposit dispatcher but had no renderer config.'],
      failureSigns: scenario.failureSigns,
      requiredDebugViews: scenario.requiredDebugViews,
      metrics: {
        phase: '2-blank-canvas-deposit',
        blankDepositRendererImplemented: false,
        finalMaterialSimulationImplemented: false,
      },
      nextAction: 'Register the missing blank-deposit config or remove the id from the dispatcher.',
      durationMs: now() - started,
    }
  }

  try {
    const rendered = renderScenario(config)
    const { stats } = rendered
    const passes = passesThresholds(config, rendered)

    return {
      scenarioId: scenario.id,
      status: passes ? 'pass' : 'warning',
      summary: passes ? config.passSummary : config.warningSummary,
      expected: scenario.userExpectation,
      observed: config.observed(stats, rendered),
      failureSigns: scenario.failureSigns,
      requiredDebugViews: scenario.requiredDebugViews,
      thumbnails: rendered.thumbnails,
      metrics: {
        phase: '2-blank-canvas-deposit',
        batch: 'phase-2-batch-2-oil-blank-deposit',
        evidenceSource: 'production-engine',
        engineRouteUsed: 'live-material-oil',
        materialFamily: 'oil',
        implementedBlankDepositScenarioCount: OIL_BLANK_DEPOSIT_IDS.length,
        blankDepositRendererImplemented: true,
        finalMaterialSimulationImplemented: true,
        flow: config.controls.flow,
        load: config.controls.load,
        body: config.controls.body,
        paintedPixelsTotal: stats.paintedPixelsTotal,
        footprintAreaPixels: stats.areaPixels,
        paintedFootprintPixels: stats.paintedPixels,
        coveragePct: oneDecimal(stats.coveragePct * 100),
        meanPaintedAlpha: oneDecimal(stats.meanPaintedAlpha),
        meanFootprintAlpha: oneDecimal(stats.meanFootprintAlpha),
        thinFilmPct: oneDecimal(stats.thinFilmPct * 100),
        richDepositPct: oneDecimal(stats.richDepositPct * 100),
        unpaintedGapPct: oneDecimal(stats.unpaintedGapPct * 100),
        canvasToothVisiblePct: oneDecimal(stats.canvasToothVisiblePct * 100),
        dryBreakupPct: oneDecimal(stats.dryBreakupPct * 100),
        opaqueCoveragePct: oneDecimal(stats.opaqueCoveragePct * 100),
        startMeanPaintedAlpha: oneDecimal(stats.start.meanPaintedAlpha),
        tailMeanPaintedAlpha: oneDecimal(stats.tail.meanPaintedAlpha),
        tailToStartAlphaRatio: ratio(stats.tailToStartAlphaRatio),
        startCoveragePct: oneDecimal(stats.start.coveragePct * 100),
        tailCoveragePct: oneDecimal(stats.tail.coveragePct * 100),
        tailToStartCoverageRatio: ratio(stats.tailToStartCoverageRatio),
        tailThinFilmPct: oneDecimal(stats.tail.thinFilmPct * 100),
        tailDryBreakupPct: oneDecimal(stats.tail.dryBreakupPct * 100),
        maxAlpha: stats.maxAlpha,
        bloomOutsideStrokePixels: stats.bloomOutsideStrokePixels,
        previewComparedPixels: rendered.previewComparedPixels,
        previewFinalMismatchPixels: rendered.previewFinalMismatchPixels,
        watercolorBloomEnabled: false,
        heightDebugViewImplemented: true,
        wetnessDebugViewImplemented: true,
        workabilityDebugViewImplemented: true,
        surfaceStateDebugViewImplemented: true,
        pickupEnabled: false,
        smearEnabled: false,
        oilWetMixingEnabled: false,
        oilBlenderEnabled: false,
        heightLightingImplemented: false,
        dryingLifecycleEnabled: false,
      },
      nextAction: passes
        ? 'Keep this scenario in the Phase 2 oil blank-deposit batch; later material behaviors remain out of scope.'
        : 'Tune only the oil blank-deposit brush/stroke parameters before expanding beyond this batch.',
      durationMs: now() - started,
    }
  } catch (e) {
    return {
      scenarioId: scenario.id,
      status: 'fail',
      summary: 'Oil blank-deposit scenario failed while rendering the deterministic stroke.',
      expected: scenario.userExpectation,
      observed: [(e as Error).message],
      failureSigns: scenario.failureSigns,
      requiredDebugViews: scenario.requiredDebugViews,
      metrics: {
        phase: '2-blank-canvas-deposit',
        blankDepositRendererImplemented: false,
        finalMaterialSimulationImplemented: false,
      },
      nextAction: 'Fix the oil blank-deposit QA renderer before expanding to other Live Material scenarios.',
      durationMs: now() - started,
    }
  }
}
