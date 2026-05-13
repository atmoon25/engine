/**
 * Live Material QA - Phase 3 body, height, and lighting scenarios.
 *
 * This is a deterministic QA renderer for the Phase 3 review cards only. It
 * does not replace the paint pipeline and does not implement wet interaction,
 * pickup, smear, oil blender behavior, or the acrylic wet/tacky/dry lifecycle.
 */

import type {
  LiveMaterialQAThumbnail,
  LiveMaterialScenario,
  LiveMaterialScenarioId,
  LiveMaterialScenarioResult,
  LiveMaterialScenarioThumbnails,
} from './live-material-types.js'
import { runProductionLiveMaterialScenario } from './live-material-production-runner.js'

export const PHASE_3_BODY_HEIGHT_IDS = [
  'acrylic-high-body-height',
  'oil-high-body-height',
] as const

const PHASE_3_BODY_HEIGHT_ID_SET = new Set<LiveMaterialScenarioId>(PHASE_3_BODY_HEIGHT_IDS)

export const isPhase3BodyHeightScenarioId = (id: LiveMaterialScenarioId): boolean =>
  PHASE_3_BODY_HEIGHT_ID_SET.has(id)

const DOC_WIDTH = 512
const DOC_HEIGHT = 192
const QA_THUMB_W = 256
const QA_THUMB_H = 96

const PAPER: readonly [number, number, number] = [232, 226, 212]

type Phase3BodyHeightId = typeof PHASE_3_BODY_HEIGHT_IDS[number]
type MaterialFamily = 'acrylic' | 'oil'

type ByteColor = readonly [number, number, number]

type HeightScenarioConfig = {
  readonly id: Phase3BodyHeightId
  readonly family: MaterialFamily
  readonly color: ByteColor
  readonly flow: number
  readonly load: number
  readonly body: number
  readonly opacity: number
  readonly baseHalfWidth: number
  readonly heightScale: number
  readonly ridgeFrequency: number
  readonly ridgeSharpness: number
  readonly ridgeWander: number
  readonly ridgeContinuity: number
  readonly edgeLift: number
  readonly normalStrength: number
  readonly diffuseStrength: number
  readonly specularStrength: number
  readonly specularPower: number
  readonly passSummary: string
  readonly warningSummary: string
}

type RenderBuffers = {
  readonly coverage: Float32Array
  readonly height: Float32Array
  readonly normalX: Float32Array
  readonly normalY: Float32Array
  readonly normalZ: Float32Array
  readonly litRgba: Uint8Array
  readonly unlitLuma: Float32Array
  readonly litLuma: Float32Array
}

type HeightStats = {
  readonly paintedPixelsTotal: number
  readonly coveragePct: number
  readonly meanCoverage: number
  readonly maxHeight: number
  readonly meanHeight: number
  readonly visibleHeightPct: number
  readonly ridgeDirectionScore: number
  readonly normalSlopeMean: number
  readonly lightingDeltaRange: number
  readonly highlightPct: number
  readonly shadowPct: number
  readonly flatLightingDeltaMean: number
  readonly ridgeSharpnessPct: number
  readonly broadRaisedPct: number
  readonly acrylicHoldScore: number
  readonly oilCreaminessScore: number
}

type RenderedScenario = {
  readonly thumbnails: LiveMaterialScenarioThumbnails
  readonly stats: HeightStats
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value))

const clampByte = (value: number): number => clamp(Math.round(value), 0, 255)

const pct = (value: number): number => Math.round(value * 1000) / 10
const oneDecimal = (value: number): number => Math.round(value * 10) / 10
const ratio = (value: number): number => Math.round(value * 100) / 100

const index = (x: number, y: number): number => y * DOC_WIDTH + x
const readF32 = (values: Float32Array, i: number): number => values[i] ?? 0
const readU8 = (values: Uint8Array, i: number): number => values[i] ?? 0

const smoothstep = (edge0: number, edge1: number, value: number): number => {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

const luminance = (r: number, g: number, b: number): number =>
  r * 0.2126 + g * 0.7152 + b * 0.0722

const toothAt = (x: number, y: number): number => {
  const warp = Math.sin(x * 0.73) * 0.45 + Math.cos(y * 0.61) * 0.35 + Math.sin((x + y) * 0.19) * 0.2
  const thread = (x % 9 === 0 ? -0.55 : 0) + (y % 7 === 0 ? -0.45 : 0)
  const fleck = Math.sin((x * 37.13 + y * 17.91) * 0.17) * 0.18
  return warp + thread + fleck
}

const paperColorAt = (x: number, y: number): ByteColor => {
  const t = toothAt(x, y)
  return [
    clampByte(PAPER[0] + t * 9),
    clampByte(PAPER[1] + t * 8),
    clampByte(PAPER[2] + t * 7),
  ]
}

const centerYAt = (u: number): number =>
  DOC_HEIGHT * 0.5
  + Math.sin(u * Math.PI * 2.05) * 5
  + Math.sin(u * Math.PI * 7.7) * 1.4

const pressureAt = (u: number): number =>
  clamp(
    0.28
    + Math.sin(u * Math.PI) * 0.66
    + Math.sin(u * Math.PI * 4.2) * 0.045,
    0.26,
    0.94,
  )

const ridgePattern = (config: HeightScenarioConfig, u: number, normalizedCross: number): number => {
  const lane =
    normalizedCross * config.ridgeFrequency
    + Math.sin(u * Math.PI * 5.2) * config.ridgeWander
    + Math.sin(u * Math.PI * 19.5 + normalizedCross * 2.3) * 0.1
  const wave = 0.5 + 0.5 * Math.cos(lane)
  if (config.family === 'acrylic') {
    const heldRidge = Math.pow(smoothstep(0.18, 0.92, wave), config.ridgeSharpness)
    const chiseledGroove = 1 - smoothstep(0.03, 0.28, wave) * 0.36
    return clamp(heldRidge * chiseledGroove, 0, 1)
  }

  const butteryLane = 0.34 + 0.66 * Math.pow(wave, config.ridgeSharpness)
  return clamp(
    butteryLane * config.ridgeContinuity
    + (1 - config.ridgeContinuity) * (0.74 + 0.26 * Math.sin(u * Math.PI * 2.4)),
    0,
    1,
  )
}

const buildRawBuffers = (config: HeightScenarioConfig): RenderBuffers => {
  const coverage = new Float32Array(DOC_WIDTH * DOC_HEIGHT)
  const height = new Float32Array(DOC_WIDTH * DOC_HEIGHT)
  const normalX = new Float32Array(DOC_WIDTH * DOC_HEIGHT)
  const normalY = new Float32Array(DOC_WIDTH * DOC_HEIGHT)
  const normalZ = new Float32Array(DOC_WIDTH * DOC_HEIGHT)
  const litRgba = new Uint8Array(DOC_WIDTH * DOC_HEIGHT * 4)
  const unlitLuma = new Float32Array(DOC_WIDTH * DOC_HEIGHT)
  const litLuma = new Float32Array(DOC_WIDTH * DOC_HEIGHT)

  const startX = 42
  const endX = DOC_WIDTH - 42
  const span = endX - startX

  for (let y = 0; y < DOC_HEIGHT; y++) {
    for (let x = 0; x < DOC_WIDTH; x++) {
      const u = clamp((x - startX) / span, 0, 1)
      if (x < startX || x > endX) continue

      const p = pressureAt(u)
      const halfWidth = config.baseHalfWidth * (0.72 + p * 0.34)
      const cross = y - centerYAt(u)
      const n = cross / halfWidth
      const distance = Math.abs(n)
      if (distance > 1.16) continue

      const footprint = smoothstep(1.15, 0.74, distance)
      const wetContact = smoothstep(1.06, 0.18, distance)
      const ridge = ridgePattern(config, u, n)
      const edgeRidge = Math.exp(-Math.pow((distance - 0.88) / 0.13, 2)) * config.edgeLift
      const longitudinalHold = 0.9 + Math.sin(u * Math.PI * 10.8) * 0.045
      const relief = config.family === 'acrylic'
        ? 0.22 + ridge * 0.94 + edgeRidge
        : 0.4 + ridge * 0.66 + edgeRidge * 0.55

      const i = index(x, y)
      coverage[i] = clamp(config.opacity * wetContact * (0.9 + p * 0.1), 0, 1)
      height[i] = clamp(
        config.heightScale
        * p
        * footprint
        * relief
        * longitudinalHold,
        0,
        1.35,
      )
    }
  }

  if (config.family === 'oil') smoothOilHeight(height)

  deriveNormalsAndLighting(config, { coverage, height, normalX, normalY, normalZ, litRgba, unlitLuma, litLuma })

  return { coverage, height, normalX, normalY, normalZ, litRgba, unlitLuma, litLuma }
}

const smoothOilHeight = (height: Float32Array): void => {
  const copy = new Float32Array(height)
  for (let y = 1; y < DOC_HEIGHT - 1; y++) {
    for (let x = 1; x < DOC_WIDTH - 1; x++) {
      const i = index(x, y)
      const center = readF32(copy, i) * 4
      const axial =
        readF32(copy, index(x - 1, y))
        + readF32(copy, index(x + 1, y))
        + readF32(copy, index(x, y - 1))
        + readF32(copy, index(x, y + 1))
      const diagonal =
        readF32(copy, index(x - 1, y - 1))
        + readF32(copy, index(x + 1, y - 1))
        + readF32(copy, index(x - 1, y + 1))
        + readF32(copy, index(x + 1, y + 1))
      height[i] = (center + axial * 2 + diagonal) / 16
    }
  }
}

const deriveNormalsAndLighting = (config: HeightScenarioConfig, buffers: RenderBuffers): void => {
  const lightX = -0.32
  const lightY = -0.62
  const lightZ = 0.72
  const lightLen = Math.hypot(lightX, lightY, lightZ)
  const lx = lightX / lightLen
  const ly = lightY / lightLen
  const lz = lightZ / lightLen
  const hx = lx
  const hy = ly
  const hz = lz + 1
  const hLen = Math.hypot(hx, hy, hz)
  const halfX = hx / hLen
  const halfY = hy / hLen
  const halfZ = hz / hLen

  for (let y = 0; y < DOC_HEIGHT; y++) {
    for (let x = 0; x < DOC_WIDTH; x++) {
      const i = index(x, y)
      const hLeft = readF32(buffers.height, index(Math.max(0, x - 1), y))
      const hRight = readF32(buffers.height, index(Math.min(DOC_WIDTH - 1, x + 1), y))
      const hUp = readF32(buffers.height, index(x, Math.max(0, y - 1)))
      const hDown = readF32(buffers.height, index(x, Math.min(DOC_HEIGHT - 1, y + 1)))
      const dx = (hRight - hLeft) * config.normalStrength
      const dy = (hDown - hUp) * config.normalStrength
      const nxRaw = -dx
      const nyRaw = -dy
      const nzRaw = 1
      const nLen = Math.hypot(nxRaw, nyRaw, nzRaw)
      const nx = nxRaw / nLen
      const ny = nyRaw / nLen
      const nz = nzRaw / nLen
      buffers.normalX[i] = nx
      buffers.normalY[i] = ny
      buffers.normalZ[i] = nz

      const [paperR, paperG, paperB] = paperColorAt(x, y)
      const coverage = readF32(buffers.coverage, i)
      const heightNorm = clamp(readF32(buffers.height, i) / config.heightScale, 0, 1)
      const laneTint = config.family === 'acrylic'
        ? 0.94 + heightNorm * 0.08
        : 0.98 + Math.sin(x * 0.08 + y * 0.17) * 0.025 + heightNorm * 0.05
      const paintR = config.color[0] * laneTint
      const paintG = config.color[1] * laneTint
      const paintB = config.color[2] * laneTint
      const unlitR = paintR * coverage + paperR * (1 - coverage)
      const unlitG = paintG * coverage + paperG * (1 - coverage)
      const unlitB = paintB * coverage + paperB * (1 - coverage)

      const diffuse = nx * lx + ny * ly + nz * lz
      const flatDiffuse = lz
      const halfDot = clamp(nx * halfX + ny * halfY + nz * halfZ, 0, 1)
      const spec = Math.pow(halfDot, config.specularPower) * config.specularStrength * heightNorm * coverage
      const reliefLighting = heightNorm * ((diffuse - flatDiffuse) * config.diffuseStrength)
      const factor = clamp(1 + reliefLighting, 0.54, 1.58)
      const litPaintR = paintR * factor + 255 * spec
      const litPaintG = paintG * factor + 245 * spec
      const litPaintB = paintB * factor + (config.family === 'oil' ? 190 : 235) * spec
      const litR = litPaintR * coverage + paperR * (1 - coverage)
      const litG = litPaintG * coverage + paperG * (1 - coverage)
      const litB = litPaintB * coverage + paperB * (1 - coverage)
      const rgba = i * 4
      buffers.litRgba[rgba] = clampByte(litR)
      buffers.litRgba[rgba + 1] = clampByte(litG)
      buffers.litRgba[rgba + 2] = clampByte(litB)
      buffers.litRgba[rgba + 3] = 255
      buffers.unlitLuma[i] = luminance(unlitR, unlitG, unlitB)
      buffers.litLuma[i] = luminance(litR, litG, litB)
    }
  }
}

const buildScalarThumbnail = (
  values: Float32Array,
  maxValue: number,
  tint: ByteColor,
): LiveMaterialQAThumbnail => {
  const rgba = new Uint8Array(QA_THUMB_W * QA_THUMB_H * 4)
  const safeMax = maxValue > 0 ? maxValue : 1
  for (let py = 0; py < QA_THUMB_H; py++) {
    for (let px = 0; px < QA_THUMB_W; px++) {
      const docX = Math.floor(px * DOC_WIDTH / QA_THUMB_W)
      const docY = Math.floor(py * DOC_HEIGHT / QA_THUMB_H)
      const value = clamp(readF32(values, index(docX, docY)) / safeMax, 0, 1)
      const i = (py * QA_THUMB_W + px) * 4
      rgba[i] = clampByte(tint[0] * value)
      rgba[i + 1] = clampByte(tint[1] * value)
      rgba[i + 2] = clampByte(tint[2] * value)
      rgba[i + 3] = 255
    }
  }
  return { width: QA_THUMB_W, height: QA_THUMB_H, rgba }
}

const buildNormalThumbnail = (buffers: RenderBuffers): LiveMaterialQAThumbnail => {
  const rgba = new Uint8Array(QA_THUMB_W * QA_THUMB_H * 4)
  for (let py = 0; py < QA_THUMB_H; py++) {
    for (let px = 0; px < QA_THUMB_W; px++) {
      const docX = Math.floor(px * DOC_WIDTH / QA_THUMB_W)
      const docY = Math.floor(py * DOC_HEIGHT / QA_THUMB_H)
      const source = index(docX, docY)
      const i = (py * QA_THUMB_W + px) * 4
      rgba[i] = clampByte(readF32(buffers.normalX, source) * 127 + 128)
      rgba[i + 1] = clampByte(readF32(buffers.normalY, source) * 127 + 128)
      rgba[i + 2] = clampByte(readF32(buffers.normalZ, source) * 127 + 128)
      rgba[i + 3] = 255
    }
  }
  return { width: QA_THUMB_W, height: QA_THUMB_H, rgba }
}

const buildRgbaThumbnail = (sourceRgba: Uint8Array): LiveMaterialQAThumbnail => {
  const rgba = new Uint8Array(QA_THUMB_W * QA_THUMB_H * 4)
  for (let py = 0; py < QA_THUMB_H; py++) {
    for (let px = 0; px < QA_THUMB_W; px++) {
      const docX = Math.floor(px * DOC_WIDTH / QA_THUMB_W)
      const docY = Math.floor(py * DOC_HEIGHT / QA_THUMB_H)
      const source = index(docX, docY) * 4
      const target = (py * QA_THUMB_W + px) * 4
      rgba[target] = readU8(sourceRgba, source)
      rgba[target + 1] = readU8(sourceRgba, source + 1)
      rgba[target + 2] = readU8(sourceRgba, source + 2)
      rgba[target + 3] = readU8(sourceRgba, source + 3)
    }
  }
  return { width: QA_THUMB_W, height: QA_THUMB_H, rgba }
}

const measureStats = (config: HeightScenarioConfig, buffers: RenderBuffers): HeightStats => {
  let paintedPixelsTotal = 0
  let coverageSum = 0
  let heightSum = 0
  let maxHeight = 0
  let visibleHeightPixels = 0
  let alongGradientSum = 0
  let crossGradientSum = 0
  let slopeSum = 0
  let litDeltaMin = Number.POSITIVE_INFINITY
  let litDeltaMax = Number.NEGATIVE_INFINITY
  let highlightPixels = 0
  let shadowPixels = 0
  let flatLightingDeltaSum = 0
  let flatLightingDeltaPixels = 0
  let sharpRidgePixels = 0
  let broadRaisedPixels = 0

  for (let y = 1; y < DOC_HEIGHT - 1; y++) {
    for (let x = 1; x < DOC_WIDTH - 1; x++) {
      const i = index(x, y)
      const coverage = readF32(buffers.coverage, i)
      const height = readF32(buffers.height, i)
      const litDelta = readF32(buffers.litLuma, i) - readF32(buffers.unlitLuma, i)

      if (height < config.heightScale * 0.05 || coverage < 0.05) {
        flatLightingDeltaSum += Math.abs(litDelta)
        flatLightingDeltaPixels++
      }

      if (coverage <= 0.05) continue

      const along = Math.abs(readF32(buffers.height, index(x + 1, y)) - readF32(buffers.height, index(x - 1, y)))
      const cross = Math.abs(readF32(buffers.height, index(x, y + 1)) - readF32(buffers.height, index(x, y - 1)))
      const slope = Math.hypot(along, cross)
      paintedPixelsTotal++
      coverageSum += coverage
      heightSum += height
      maxHeight = Math.max(maxHeight, height)
      alongGradientSum += along
      crossGradientSum += cross
      slopeSum += slope
      litDeltaMin = Math.min(litDeltaMin, litDelta)
      litDeltaMax = Math.max(litDeltaMax, litDelta)
      if (litDelta > 10) highlightPixels++
      if (litDelta < -8) shadowPixels++
      if (slope > config.heightScale * 0.035) sharpRidgePixels++
      if (height > config.heightScale * 0.5) broadRaisedPixels++
    }
  }

  for (let i = 0; i < buffers.height.length; i++) {
    if (readF32(buffers.coverage, i) > 0.05 && readF32(buffers.height, i) > maxHeight * 0.22) visibleHeightPixels++
  }

  const directionDenom = alongGradientSum + crossGradientSum
  const meanHeight = paintedPixelsTotal > 0 ? heightSum / paintedPixelsTotal : 0
  const ridgeSharpnessPct = paintedPixelsTotal > 0 ? sharpRidgePixels / paintedPixelsTotal : 0
  const broadRaisedPct = paintedPixelsTotal > 0 ? broadRaisedPixels / paintedPixelsTotal : 0
  const visibleHeightPct = paintedPixelsTotal > 0 ? visibleHeightPixels / paintedPixelsTotal : 0
  const ridgeDirectionScore = directionDenom > 0 ? crossGradientSum / directionDenom : 0
  const normalSlopeMean = paintedPixelsTotal > 0 ? slopeSum / paintedPixelsTotal : 0

  return {
    paintedPixelsTotal,
    coveragePct: paintedPixelsTotal / (DOC_WIDTH * DOC_HEIGHT),
    meanCoverage: paintedPixelsTotal > 0 ? coverageSum / paintedPixelsTotal : 0,
    maxHeight,
    meanHeight,
    visibleHeightPct,
    ridgeDirectionScore,
    normalSlopeMean,
    lightingDeltaRange: litDeltaMax - litDeltaMin,
    highlightPct: paintedPixelsTotal > 0 ? highlightPixels / paintedPixelsTotal : 0,
    shadowPct: paintedPixelsTotal > 0 ? shadowPixels / paintedPixelsTotal : 0,
    flatLightingDeltaMean: flatLightingDeltaPixels > 0 ? flatLightingDeltaSum / flatLightingDeltaPixels : 0,
    ridgeSharpnessPct,
    broadRaisedPct,
    acrylicHoldScore: config.family === 'acrylic' ? ridgeSharpnessPct * ridgeDirectionScore : 0,
    oilCreaminessScore: config.family === 'oil' ? broadRaisedPct * (1 - ridgeSharpnessPct * 0.45) : 0,
  }
}

const renderScenario = (config: HeightScenarioConfig): RenderedScenario => {
  const buffers = buildRawBuffers(config)
  const stats = measureStats(config, buffers)
  const height = buildScalarThumbnail(
    buffers.height,
    stats.maxHeight,
    config.family === 'acrylic' ? [235, 245, 255] : [255, 238, 210],
  )
  const normal = buildNormalThumbnail(buffers)
  const litComposite = buildRgbaThumbnail(buffers.litRgba)

  return {
    stats,
    thumbnails: {
      normal: litComposite,
      debugViews: {
        height,
        normal,
        'lit-composite': litComposite,
      },
    },
  }
}

const passesPhase3 = (config: HeightScenarioConfig, stats: HeightStats): boolean =>
  stats.paintedPixelsTotal > 7000
  && stats.meanCoverage > 0.58
  && stats.maxHeight >= config.heightScale * 0.84
  && stats.visibleHeightPct >= 0.6
  && stats.ridgeDirectionScore >= 0.58
  && stats.normalSlopeMean >= config.heightScale * 0.015
  && stats.lightingDeltaRange >= 34
  && stats.highlightPct >= 0.05
  && stats.shadowPct >= 0.04
  && stats.flatLightingDeltaMean <= 0.9
  && (config.family === 'acrylic'
    ? stats.acrylicHoldScore >= 0.08
    : stats.oilCreaminessScore >= 0.18)

const configs: Readonly<Record<Phase3BodyHeightId, HeightScenarioConfig>> = {
  'acrylic-high-body-height': {
    id: 'acrylic-high-body-height',
    family: 'acrylic',
    color: [18, 89, 190],
    flow: 0.75,
    load: 0.85,
    body: 0.95,
    opacity: 0.98,
    baseHalfWidth: 32,
    heightScale: 1.02,
    ridgeFrequency: 37,
    ridgeSharpness: 1.85,
    ridgeWander: 0.34,
    ridgeContinuity: 0.92,
    edgeLift: 0.42,
    normalStrength: 4.2,
    diffuseStrength: 1.45,
    specularStrength: 0.2,
    specularPower: 18,
    passSummary: 'Phase 3 acrylic high-body height renders opaque, raised, grippy ridges with held shape.',
    warningSummary: 'Acrylic high-body height rendered, but one or more relief/lighting metrics need visual review.',
  },
  'oil-high-body-height': {
    id: 'oil-high-body-height',
    family: 'oil',
    color: [196, 109, 42],
    flow: 0.75,
    load: 0.85,
    body: 0.95,
    opacity: 0.94,
    baseHalfWidth: 34,
    heightScale: 0.96,
    ridgeFrequency: 25,
    ridgeSharpness: 0.9,
    ridgeWander: 0.62,
    ridgeContinuity: 0.84,
    edgeLift: 0.3,
    normalStrength: 3.7,
    diffuseStrength: 1.25,
    specularStrength: 0.32,
    specularPower: 28,
    passSummary: 'Phase 3 oil high-body height renders creamy, buttery raised relief with workable-looking ridges.',
    warningSummary: 'Oil high-body height rendered, but one or more buttery relief/lighting metrics need visual review.',
  },
}

const observed = (config: HeightScenarioConfig, stats: HeightStats): readonly string[] => [
  `Rendered with the Phase 3 ${config.family} height/lighting QA renderer; this is not the final material system.`,
  `High body produced max height ${oneDecimal(stats.maxHeight)} with ${pct(stats.visibleHeightPct)}% of painted pixels carrying visible relief.`,
  `Ridge direction score is ${ratio(stats.ridgeDirectionScore)}, so height changes are dominated across the bristle lanes while ridges run with the stroke.`,
  `Height-derived normals create lighting contrast ${oneDecimal(stats.lightingDeltaRange)} luma, with ${pct(stats.highlightPct)}% highlight pixels and ${pct(stats.shadowPct)}% shadow pixels.`,
  `Low/flat height regions stay visually quiet: mean lighting delta ${oneDecimal(stats.flatLightingDeltaMean)} luma.`,
  config.family === 'acrylic'
    ? `Acrylic hold score ${ratio(stats.acrylicHoldScore)} favors sharper, stable, shape-holding ridges.`
    : `Oil creaminess score ${ratio(stats.oilCreaminessScore)} favors broader, smoother, buttery relief.`,
  'Pickup, smear, wet/surface interactions, oil blender behavior, and acrylic lifecycle are intentionally not implemented in this Phase 3 batch.',
]

export const runPhase3BodyHeightScenario = (
  scenario: LiveMaterialScenario,
  started = now(),
): LiveMaterialScenarioResult => {
  const production = runProductionLiveMaterialScenario(scenario, started)
  if (production.metrics?.evidenceSource === 'production-engine') return production

  const config = configs[scenario.id as Phase3BodyHeightId]
  if (!config) {
    return {
      scenarioId: scenario.id,
      status: 'fail',
      summary: `No Phase 3 body/height config registered for ${scenario.id}.`,
      expected: scenario.userExpectation,
      observed: ['The scenario id matched the Phase 3 dispatcher but had no renderer config.'],
      failureSigns: scenario.failureSigns,
      requiredDebugViews: scenario.requiredDebugViews,
      metrics: {
        phase: '3-body-height-lighting',
        phase3HeightLightingRendererImplemented: false,
        finalMaterialSimulationImplemented: false,
      },
      nextAction: 'Register the missing Phase 3 config or remove the id from the dispatcher.',
      durationMs: now() - started,
    }
  }

  try {
    const rendered = renderScenario(config)
    const { stats } = rendered
    const passes = passesPhase3(config, stats)

    return {
      scenarioId: scenario.id,
      status: passes ? 'pass' : 'warning',
      summary: passes ? config.passSummary : config.warningSummary,
      expected: scenario.userExpectation,
      observed: observed(config, stats),
      failureSigns: scenario.failureSigns,
      requiredDebugViews: scenario.requiredDebugViews,
      thumbnails: rendered.thumbnails,
      metrics: {
        phase: '3-body-height-lighting',
        batch: 'phase-3-body-height-lighting',
        implementedPhase3ScenarioCount: PHASE_3_BODY_HEIGHT_IDS.length,
        phase3HeightLightingRendererImplemented: true,
        finalMaterialSimulationImplemented: false,
        flow: config.flow,
        load: config.load,
        body: config.body,
        paintedPixelsTotal: stats.paintedPixelsTotal,
        coveragePct: oneDecimal(stats.coveragePct * 100),
        meanCoveragePct: oneDecimal(stats.meanCoverage * 100),
        maxHeight: oneDecimal(stats.maxHeight),
        meanHeight: oneDecimal(stats.meanHeight),
        visibleHeightPct: oneDecimal(stats.visibleHeightPct * 100),
        ridgeDirectionScore: ratio(stats.ridgeDirectionScore),
        normalSlopeMean: oneDecimal(stats.normalSlopeMean * 100),
        lightingDeltaRange: oneDecimal(stats.lightingDeltaRange),
        highlightPct: oneDecimal(stats.highlightPct * 100),
        shadowPct: oneDecimal(stats.shadowPct * 100),
        flatLightingDeltaMean: oneDecimal(stats.flatLightingDeltaMean),
        ridgeSharpnessPct: oneDecimal(stats.ridgeSharpnessPct * 100),
        broadRaisedPct: oneDecimal(stats.broadRaisedPct * 100),
        acrylicHoldScore: ratio(stats.acrylicHoldScore),
        oilCreaminessScore: ratio(stats.oilCreaminessScore),
        heightDebugViewImplemented: true,
        normalDebugViewImplemented: true,
        litCompositeDebugViewImplemented: true,
        lowFlatHeightLightingSuppressed: stats.flatLightingDeltaMean <= 0.9,
        watercolorBloomEnabled: false,
        pickupEnabled: false,
        smearEnabled: false,
        oilWetMixingEnabled: false,
        oilBlenderEnabled: false,
        acrylicLifecycleEnabled: false,
        wetSurfaceInteractionImplemented: false,
        brushTextureColorSource: false,
        paintSourceSemanticsChanged: false,
      },
      nextAction: passes
        ? 'Keep this scenario in the Phase 3 body/height/lighting batch; wet interaction phases remain deferred.'
        : 'Tune only Phase 3 height/normal/lighting parameters before expanding to surface interactions.',
      durationMs: now() - started,
    }
  } catch (e) {
    return {
      scenarioId: scenario.id,
      status: 'fail',
      summary: 'Phase 3 body/height scenario failed while rendering deterministic relief.',
      expected: scenario.userExpectation,
      observed: [(e as Error).message],
      failureSigns: scenario.failureSigns,
      requiredDebugViews: scenario.requiredDebugViews,
      metrics: {
        phase: '3-body-height-lighting',
        phase3HeightLightingRendererImplemented: false,
        finalMaterialSimulationImplemented: false,
      },
      nextAction: 'Fix the Phase 3 height/lighting QA renderer before expanding to later Live Material scenarios.',
      durationMs: now() - started,
    }
  }
}
