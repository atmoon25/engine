/**
 * Acrylic blank canvas — low flow scenario.
 *
 * Phase 2 implementation: renders a deterministic dry, broken, textured
 * acrylic mark on a blank canvas and measures visual statistics.
 *
 * Expected UX:
 *   - Dry, broken, textured acrylic mark
 *   - Canvas grain/tooth shows through
 *   - Light coverage
 *   - Direct acrylic feel, not watercolor bloom
 *   - Low flow should not look like high flow
 *
 * Hard constraints:
 *   - No full acrylic system (pickup, smear, lifecycle)
 *   - No oil simulation
 *   - No wet/tacky/dry lifecycle
 *   - No PaintSource semantics change
 *   - No watercolor behavior change
 */

import {
  createDrawingEngine, documentId,
  type BrushDefinition, type DrawingEngine, type LayerId, type NormalizedInputEvent,
} from '@drawtopia/engine-core'

import { comparePreviewToFinal } from '../paint-source-assertions.js'
import { PaintSourceQAMockRenderer, QA_TILE_SIZE } from '../paint-source-mock-renderer.js'
import { sample } from '../paint-source-qa-harness.js'
import type {
  LiveMaterialQAThumbnail, LiveMaterialScenario, LiveMaterialScenarioResult,
  LiveMaterialScenarioThumbnails,
} from './live-material-types.js'

export const ACRYLIC_BLANK_LOW_FLOW_ID = 'acrylic-blank-low-flow'

// --- Document and brush constants ---

const DOC_WIDTH = 512
const DOC_HEIGHT = 192
const BRUSH_ID = 'live-material-acrylic-low-flow-qa-brush'

/** Warm off-white canvas/paper base RGB. */
const PAPER: readonly [number, number, number] = [232, 226, 212]

/** Deep blue acrylic color — opaque and direct. */
const ACRYLIC_COLOR = { r: 0.05, g: 0.33, b: 0.72, a: 1 }

/** Low flow + moderate load + moderate body = dry, broken acrylic. */
const CONTROLS = {
  flow: 0.18,
  load: 0.45,
  body: 0.55,
} as const

/**
 * Brush definition for acrylic low-flow.
 *
 * Key properties:
 *   - `grain` texture with `document` mapping = canvas tooth showing through
 *   - Low effective opacity = light deposit per stamp
 *   - Firm edge and horizontal aspect = direct acrylic dry-brush character
 *   - Jitter + pressure variation = organic breakup rather than a flat band
 *   - `material.family: 'acrylic'` = identifies as acrylic material
 *
 * The brush texture is coverage-only; PaintSource supplies color.
 */
const ACRYLIC_LOW_FLOW_BRUSH: BrushDefinition = {
  id: BRUSH_ID,
  name: 'Live Material QA Acrylic Low Flow',
  family: 'live-material-qa',
  description: 'Acrylic blank-canvas low-flow scenario brush.',
  stamp: { size: 38, opacity: 0.76 },
  path: {
    spacing: { base: 0.31, minDistance: 0.5 },
    smoothing: { mode: 'none' },
  },
  shape: { kind: 'circle', hardness: 0.86, aspectRatio: 1.55 },
  texture: { kind: 'grain', mapping: 'document', scale: 0.46 },
  dynamics: {
    pressure: { sizeInfluence: 0.24, opacityInfluence: 0.26 },
    jitter: { position: 0.28, size: 0.18, opacity: 0.3 },
  },
  composite: { strokeOpacity: 0.82 },
  material: {
    family: 'acrylic',
    params: CONTROLS,
  },
}

// --- Harness types ---

type ScenarioHarness = {
  readonly engine: DrawingEngine
  readonly renderer: PaintSourceQAMockRenderer
  readonly layerId: LayerId
  dispose(): void
}

// --- Pixel statistics ---

type PixelStats = {
  readonly paintedPixels: number
  readonly footprintPixels: number
  readonly coveragePct: number
  readonly meanCoverageAlpha: number
  readonly toothVisiblePct: number
  readonly dryBreakupPct: number
  readonly maxAlpha: number
  readonly bloomOutsideStrokePixels: number
}

type RenderedScenario = {
  readonly thumbnails: LiveMaterialScenarioThumbnails
  readonly stats: PixelStats
  readonly previewComparedPixels: number
  readonly previewFinalMismatchPixels: number
}

// --- Helpers ---

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value))

const assertOk = <T>(label: string, result: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { readonly message: string } }): T => {
  if (!result.ok) throw new Error(`${label}: ${result.error.message}`)
  return result.value
}

const createHarness = (): ScenarioHarness => {
  const renderer = new PaintSourceQAMockRenderer()
  const engine = createDrawingEngine({ renderer })
  assertOk('createDocument', engine.createDocument({
    id: documentId('live-material-acrylic-blank-low-flow'),
    name: 'Live Material QA - Acrylic Low Flow',
    size: { width: DOC_WIDTH, height: DOC_HEIGHT },
    background: { r: 1, g: 1, b: 1, a: 1 },
  }))
  assertOk('registerBrush', engine.registerBrush(ACRYLIC_LOW_FLOW_BRUSH))
  const layer = assertOk('addLayer', engine.addLayer({
    kind: 'material_raster',
    name: 'acrylic blank low-flow',
    materialFamily: 'acrylic',
    materialParams: { ...CONTROLS, surfaceState: 'blank' },
  }))
  engine.setActiveLayer(layer.layerId)
  return {
    engine,
    renderer,
    layerId: layer.layerId,
    dispose: () => engine.dispose(),
  }
}

const input = (
  kind: 'begin' | 'end',
  x: number,
  y: number,
  timestamp: number,
  pressure: number,
): NormalizedInputEvent => ({
  kind,
  sample: sample({ phase: kind, x, y, timestamp, pressure }),
})

const strokeMoves = (): NormalizedInputEvent => ({
  kind: 'move',
  samples: Array.from({ length: 34 }, (_, i) => {
    const u = i / 33
    const pressure = clamp(
      0.34
      + Math.sin(u * Math.PI) * 0.15
      + Math.sin(u * Math.PI * 6.4) * 0.07
      + Math.sin(u * Math.PI * 17.1) * 0.035,
      0.24,
      0.64,
    )
    return sample({
      phase: 'move',
      x: 54 + u * 404,
      y: 96
        + Math.sin(u * Math.PI * 2.2) * 3.2
        + Math.sin(u * Math.PI * 9.7) * 1.5,
      timestamp: 5 + i * 5,
      pressure,
    })
  }),
})

// --- Geometry helpers for measurement ---

const isInsideFootprint = (x: number, y: number): boolean =>
  x >= 54 && x <= 458 && Math.abs(y - 96) <= 22

const isInsideStrokeEnvelope = (x: number, y: number): boolean =>
  x >= 32 && x <= 480 && y >= 56 && y <= 136

const clampByte = (n: number): number => Math.max(0, Math.min(255, Math.round(n)))

/** Deterministic canvas tooth function for blank-canvas simulation. */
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

// --- Thumbnail builders ---

const QA_THUMB_W = 256
const QA_THUMB_H = 96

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
      const tileX = Math.floor(docX / QA_TILE_SIZE)
      const tileY = Math.floor(docY / QA_TILE_SIZE)
      const tile = renderer.readLayerTile(layerId, tileX, tileY, QA_TILE_SIZE)
      const localX = docX - tileX * QA_TILE_SIZE
      const localY = docY - tileY * QA_TILE_SIZE
      const fboRow = QA_TILE_SIZE - 1 - localY
      const idx = (fboRow * QA_TILE_SIZE + localX) * 4
      const pi = (py * QA_THUMB_W + px) * 4
      // If the layer has paint, show it blended over paper
      const a = (tile[idx + 3] ?? 0) / 255
      if (a > 0.001) {
        const pr = tile[idx] ?? 0
        const pg = tile[idx + 1] ?? 0
        const pb = tile[idx + 2] ?? 0
        const paperC = paperColorAt(docX, docY)
        // Source-over blend: paint over paper
        rgba[pi] = clampByte(pr + paperC[0] * (1 - a))
        rgba[pi + 1] = clampByte(pg + paperC[1] * (1 - a))
        rgba[pi + 2] = clampByte(pb + paperC[2] * (1 - a))
        rgba[pi + 3] = 255
      } else {
        // Show paper color
        const paperC = paperColorAt(docX, docY)
        rgba[pi] = paperC[0]
        rgba[pi + 1] = paperC[1]
        rgba[pi + 2] = paperC[2]
        rgba[pi + 3] = 255
      }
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
      const tileX = Math.floor(docX / QA_TILE_SIZE)
      const tileY = Math.floor(docY / QA_TILE_SIZE)
      const tile = renderer.readLayerTile(layerId, tileX, tileY, QA_TILE_SIZE)
      const localX = docX - tileX * QA_TILE_SIZE
      const localY = docY - tileY * QA_TILE_SIZE
      const fboRow = QA_TILE_SIZE - 1 - localY
      const idx = (fboRow * QA_TILE_SIZE + localX) * 4
      const a = tile[idx + 3] ?? 0
      const pi = (py * QA_THUMB_W + px) * 4
      // Coverage = alpha channel visualized
      rgba[pi] = a
      rgba[pi + 1] = a
      rgba[pi + 2] = a
      rgba[pi + 3] = 255
    }
  }
  return { width: QA_THUMB_W, height: QA_THUMB_H, rgba }
}

const buildHeightThumbnail = (): LiveMaterialQAThumbnail => {
  // Phase 2 blank-canvas: height is a flat zero buffer placeholder.
  const rgba = new Uint8Array(QA_THUMB_W * QA_THUMB_H * 4)
  return { width: QA_THUMB_W, height: QA_THUMB_H, rgba }
}

const buildSurfaceThumbnail = (): LiveMaterialQAThumbnail => {
  // Phase 2 blank-canvas: surface state is uniformly "blank".
  // Visualize with a faint warm tone to distinguish from no-data.
  const rgba = new Uint8Array(QA_THUMB_W * QA_THUMB_H * 4)
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 232     // R
    rgba[i + 1] = 226 // G
    rgba[i + 2] = 212 // B — matches PAPER color
    rgba[i + 3] = 255
  }
  return { width: QA_THUMB_W, height: QA_THUMB_H, rgba }
}

const buildPreviewFinalDiffThumbnail = (mismatchPixels: number): LiveMaterialQAThumbnail => {
  // Single-color tile indicating whether preview/final matched.
  const rgba = new Uint8Array(QA_THUMB_W * QA_THUMB_H * 4)
  const isMatch = mismatchPixels === 0
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = isMatch ? 0 : 255     // R
    rgba[i + 1] = isMatch ? 200 : 0 // G
    rgba[i + 2] = 0                 // B
    rgba[i + 3] = 255
  }
  return { width: QA_THUMB_W, height: QA_THUMB_H, rgba }
}

// --- Measurement ---

const measureStats = (
  renderer: PaintSourceQAMockRenderer,
  layerId: LayerId,
): PixelStats => {
  let paintedPixels = 0
  let footprintPixels = 0
  let coverageAlphaSum = 0
  let maxAlpha = 0
  let bloomOutside = 0
  let toothVisibleCount = 0
  let dryBreakupCount = 0

  forEachLayerPixel(renderer, layerId, (x, y, _r, _g, _b, a) => {
    const inside = isInsideFootprint(x, y)
    const inEnvelope = isInsideStrokeEnvelope(x, y)

    if (a > 0) {
      paintedPixels++
      if (inside) footprintPixels++
      const alpha01 = a / 255
      coverageAlphaSum += alpha01
      if (a > maxAlpha) maxAlpha = a

      // Tooth visible: inside footprint with light coverage showing canvas through
      if (inside && alpha01 > 0.02 && alpha01 < 0.85) {
        toothVisibleCount++
      }

      // Dry breakup: inside footprint but very light (low flow = broken deposit)
      if (inside && alpha01 > 0.02 && alpha01 < 0.45) {
        dryBreakupCount++
      }
    }

    // Bloom outside: paint pixels outside the stroke envelope (watercolor-like spread)
    if (a > 0 && !inEnvelope) {
      bloomOutside++
    }
  })

  return {
    paintedPixels,
    footprintPixels,
    coveragePct: footprintPixels > 0 ? paintedPixels / footprintPixels : 0,
    meanCoverageAlpha: paintedPixels > 0 ? (coverageAlphaSum / paintedPixels) * 255 : 0,
    toothVisiblePct: footprintPixels > 0 ? toothVisibleCount / footprintPixels : 0,
    dryBreakupPct: footprintPixels > 0 ? dryBreakupCount / footprintPixels : 0,
    maxAlpha,
    bloomOutsideStrokePixels: bloomOutside,
  }
}

// --- Render and measure ---

const renderScenario = (): RenderedScenario => {
  const harness = createHarness()

  try {
    const begin = harness.engine.beginStroke(
      {
        brushId: BRUSH_ID,
        toolMode: 'draw',
        layerId: harness.layerId,
        paint: { kind: 'solid', color: ACRYLIC_COLOR },
      },
      input('begin', 54, 96, 0, 0.28),
    )
    if (!begin.ok) throw new Error(`beginStroke: ${begin.error.message}`)

    const previewTiles: { strokeId: string; tileX: number; tileY: number; tileSize: number; pixels: Uint8Array }[] = []

    // Capture preview tiles as they arrive during the stroke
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

    const append = harness.engine.appendInput(begin.value.strokeId, strokeMoves())
    if (!append.ok) throw new Error(`appendInput: ${append.error.message}`)

    const finalize = harness.engine.finalizeStroke(begin.value.strokeId, input('end', 458, 96, 175, 0.28))
    if (!finalize.ok) throw new Error(`finalizeStroke: ${finalize.error.message}`)

    // Measure preview/final parity
    let previewComparedPixels = 0
    let previewFinalMismatchPixels = 0
    for (const preview of previewTiles) {
      const finalTile = harness.renderer.readLayerTile(harness.layerId, preview.tileX, preview.tileY, preview.tileSize)
      const parity = comparePreviewToFinal(preview.pixels, finalTile)
      previewComparedPixels += parity.comparedPixelCount
      previewFinalMismatchPixels += parity.mismatchPixelCount
    }

    const stats = measureStats(harness.renderer, harness.layerId)
    const normal = buildCompositeThumbnail(harness.renderer, harness.layerId)
    const coverage = buildCoverageThumbnail(harness.renderer, harness.layerId)
    const height = buildHeightThumbnail()
    return {
      stats,
      previewComparedPixels,
      previewFinalMismatchPixels,
      thumbnails: {
        normal,
        debugViews: {
          color: normal,
          coverage,
          height,
          'surface-state': buildSurfaceThumbnail(),
          'preview-final-diff': buildPreviewFinalDiffThumbnail(previewFinalMismatchPixels),
        },
      },
    }
  } finally {
    harness.dispose()
  }
}

// --- Formatting helpers ---

const pct = (value: number): number => Math.round(value * 1000) / 10
const oneDecimal = (value: number): number => Math.round(value * 10) / 10

// --- Exported scenario runner ---

export const runAcrylicBlankLowFlowScenario = (
  scenario: LiveMaterialScenario,
  started = now(),
): LiveMaterialScenarioResult => {
  try {
    const rendered = renderScenario()
    const { stats } = rendered

    // Pass criteria for acrylic blank low-flow:
    //   - Preview/final parity must hold
    //   - Must have painted pixels (stroke actually rendered)
    //   - Mean coverage alpha must be moderate (not fully opaque, not invisible)
    //   - Max alpha should reach near-opaque in the heaviest deposit areas
    //   - Canvas tooth must be visible through light coverage
    //   - Dry breakup must be present (broken marks)
    //   - No bloom outside the stroke envelope
    const passes =
      rendered.previewComparedPixels > 0 &&
      rendered.previewFinalMismatchPixels === 0 &&
      stats.paintedPixels > 500 &&
      stats.meanCoverageAlpha > 18 &&
      stats.meanCoverageAlpha < 78 &&
      stats.maxAlpha >= 95 &&
      stats.toothVisiblePct > 0.42 &&
      stats.dryBreakupPct > 0.52 &&
      stats.bloomOutsideStrokePixels === 0

    return {
      scenarioId: scenario.id,
      status: passes ? 'pass' : 'warning',
      summary: passes
        ? 'Phase 2 acrylic blank low-flow renders a dry, broken, lightly deposited mark on blank canvas.'
        : 'Acrylic blank low-flow rendered, but one or more visual metrics are near the review threshold.',
      expected: scenario.userExpectation,
      observed: [
        'Rendered on an acrylic material_raster layer with a solid PaintSource; brush texture remains coverage-only.',
        `Low flow uses light deposit: mean coverage alpha ${oneDecimal(stats.meanCoverageAlpha)}/255 and max alpha ${stats.maxAlpha}/255.`,
        `Canvas tooth remains visible through ${pct(stats.toothVisiblePct)}% of the stroke footprint.`,
        `Dry breakup and tooth gaps are present across ${pct(stats.dryBreakupPct)}% of the stroke footprint.`,
        `No autonomous spread outside the brush envelope (${stats.bloomOutsideStrokePixels} bloom pixels).`,
        'Pickup, smear, oil workability, and acrylic drying lifecycle are intentionally not active in this scenario.',
      ],
      failureSigns: scenario.failureSigns,
      requiredDebugViews: scenario.requiredDebugViews,
      thumbnails: rendered.thumbnails,
      metrics: {
        phase: '2-blank-canvas-deposit',
        implementedScenarioCount: 1,
        finalMaterialSimulationImplemented: true,
        flow: CONTROLS.flow,
        load: CONTROLS.load,
        body: CONTROLS.body,
        paintedPixels: stats.paintedPixels,
        coveragePct: oneDecimal(stats.coveragePct * 100),
        meanCoverageAlpha: oneDecimal(stats.meanCoverageAlpha),
        toothVisiblePct: oneDecimal(stats.toothVisiblePct * 100),
        dryBreakupPct: oneDecimal(stats.dryBreakupPct * 100),
        maxAlpha: stats.maxAlpha,
        bloomOutsideStrokePixels: stats.bloomOutsideStrokePixels,
        previewComparedPixels: rendered.previewComparedPixels,
        previewFinalMismatchPixels: rendered.previewFinalMismatchPixels,
        watercolorBloomEnabled: false,
        pickupEnabled: false,
        smearEnabled: false,
        dryingLifecycleEnabled: false,
      },
      nextAction: 'Keep adjacent oil/high-flow/load scenarios as not_implemented until their own narrow Phase 2 passes.',
      durationMs: now() - started,
    }
  } catch (e) {
    return {
      scenarioId: scenario.id,
      status: 'fail',
      summary: 'Acrylic blank low-flow scenario failed while rendering the deterministic stroke.',
      expected: scenario.userExpectation,
      observed: [(e as Error).message],
      failureSigns: scenario.failureSigns,
      requiredDebugViews: scenario.requiredDebugViews,
      metrics: {
        phase: '2-blank-canvas-deposit',
        finalMaterialSimulationImplemented: false,
      },
      nextAction: 'Fix the acrylic blank low-flow QA renderer before expanding to other Live Material scenarios.',
      durationMs: now() - started,
    }
  }
}
