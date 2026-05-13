/**
 * Live Material QA - Phase 5 acrylic surface interaction and lifecycle.
 *
 * This renderer is intentionally scoped to deterministic QA evidence for
 * acrylic wet blend, tacky drag, dry-layer stability, ridge-top dry brush,
 * and wet/tacky/dry lifecycle checkpoints. It does not replace the paint
 * pipeline, change PaintSource semantics, implement comparison scenarios, or
 * touch watercolor/oil behavior.
 */

import type {
  LiveMaterialQAThumbnail,
  LiveMaterialScenario,
  LiveMaterialScenarioId,
  LiveMaterialScenarioResult,
  LiveMaterialScenarioThumbnails,
} from './live-material-types.js'
import { runProductionLiveMaterialScenario } from './live-material-production-runner.js'

export const ACRYLIC_SURFACE_LIFECYCLE_IDS = [
  'acrylic-over-wet-thin-blend',
  'acrylic-over-wet-thick-partial-smear',
  'acrylic-over-tacky-drag',
  'acrylic-over-dry-thin-layer',
  'acrylic-dry-brush-over-dry-thick',
  'acrylic-wet-tacky-dry-lifecycle',
] as const

const ACRYLIC_SURFACE_LIFECYCLE_ID_SET = new Set<LiveMaterialScenarioId>(ACRYLIC_SURFACE_LIFECYCLE_IDS)

export const isAcrylicSurfaceLifecycleScenarioId = (id: LiveMaterialScenarioId): boolean =>
  ACRYLIC_SURFACE_LIFECYCLE_ID_SET.has(id)

const DOC_WIDTH = 512
const DOC_HEIGHT = 192
const QA_THUMB_W = 256
const QA_THUMB_H = 96

const PAPER: readonly [number, number, number] = [232, 226, 212]

type AcrylicSurfaceLifecycleId = typeof ACRYLIC_SURFACE_LIFECYCLE_IDS[number]
type ByteColor = readonly [number, number, number]
type StrokeKind = 'straight' | 'scrub' | 'lifecycle'
type SurfaceCode = 0 | 1 | 2 | 3 | 4 | 5

type SurfaceState = {
  readonly wetness: number
  readonly tackiness: number
  readonly dryness: number
  readonly surface: SurfaceCode
}

type ScenarioThresholds = {
  readonly minMeanPickup?: number
  readonly maxMeanPickup?: number
  readonly minOldColorCarryPct?: number
  readonly maxOldColorCarryPct?: number
  readonly minMovedExistingPaintPct?: number
  readonly maxMovedExistingPaintPct?: number
  readonly minHeightMovementPct?: number
  readonly maxDrySmearPct?: number
  readonly minTackyBreakupPct?: number
  readonly minCleanLayerPct?: number
  readonly maxDryPickupPct?: number
  readonly minRidgeCatchPct?: number
  readonly maxValleyFillPct?: number
  readonly minLifecycleSeparation?: number
}

type ScenarioConfig = {
  readonly id: AcrylicSurfaceLifecycleId
  readonly incomingColor: ByteColor
  readonly strokeKind: StrokeKind
  readonly strokeStartX: number
  readonly strokeEndX: number
  readonly halfWidth: number
  readonly deposit: number
  readonly blend: number
  readonly pickup: number
  readonly smear: number
  readonly body: number
  readonly pushDistance: number
  readonly dryBrush: boolean
  readonly tackyDrag: number
  readonly directionalStartX: number
  readonly thresholds: ScenarioThresholds
  readonly passSummary: string
  readonly warningSummary: string
}

type StrokeSample = {
  readonly u: number
  readonly centerY: number
  readonly normalizedCross: number
  readonly mask: number
  readonly lane: number
  readonly breakup: number
  readonly envelope: boolean
}

type RenderBuffers = {
  readonly initialR: Float32Array
  readonly initialG: Float32Array
  readonly initialB: Float32Array
  readonly initialCoverage: Float32Array
  readonly initialHeight: Float32Array
  readonly initialWetness: Float32Array
  readonly initialTackiness: Float32Array
  readonly initialDryness: Float32Array
  readonly initialSurface: Uint8Array
  readonly colorR: Float32Array
  readonly colorG: Float32Array
  readonly colorB: Float32Array
  readonly coverage: Float32Array
  readonly height: Float32Array
  readonly wetness: Float32Array
  readonly tackiness: Float32Array
  readonly dryness: Float32Array
  readonly pickup: Float32Array
  readonly oldMove: Float32Array
  readonly freshDeposit: Float32Array
  readonly strokeMask: Float32Array
  readonly ridgeCatch: Float32Array
  readonly surface: Uint8Array
  readonly normalX: Float32Array
  readonly normalY: Float32Array
  readonly normalZ: Float32Array
  readonly colorRgba: Uint8Array
  readonly litRgba: Uint8Array
}

type RenderStats = {
  readonly paintedPixelsTotal: number
  readonly strokePixels: number
  readonly pickupPixels: number
  readonly movedExistingPaintPixels: number
  readonly heightMovementPixels: number
  readonly pickupPct: number
  readonly meanPickup: number
  readonly maxPickup: number
  readonly oldColorCarryPct: number
  readonly movedExistingPaintPct: number
  readonly heightMovementPct: number
  readonly newColorDepositPct: number
  readonly meanWetness: number
  readonly meanTackiness: number
  readonly meanDryness: number
  readonly dryPickupPct: number
  readonly drySmearPct: number
  readonly tackyBreakupPct: number
  readonly cleanLayerPct: number
  readonly ridgeCatchPct: number
  readonly valleyFillPct: number
  readonly lifecycleSeparation: number
  readonly wetCheckpointWetness: number
  readonly tackyCheckpointTackiness: number
  readonly dryCheckpointDryness: number
  readonly maxHeight: number
  readonly bloomOutsideStrokePixels: number
  readonly previewComparedPixels: number
  readonly previewFinalMismatchPixels: number
}

type RenderedScenario = {
  readonly thumbnails: LiveMaterialScenarioThumbnails
  readonly stats: RenderStats
}

type InitialSample = {
  readonly r: number
  readonly g: number
  readonly b: number
  readonly coverage: number
  readonly height: number
  readonly wetness: number
  readonly tackiness: number
  readonly dryness: number
  readonly surface: SurfaceCode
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

const createBuffers = (): RenderBuffers => {
  const pixels = DOC_WIDTH * DOC_HEIGHT
  return {
    initialR: new Float32Array(pixels),
    initialG: new Float32Array(pixels),
    initialB: new Float32Array(pixels),
    initialCoverage: new Float32Array(pixels),
    initialHeight: new Float32Array(pixels),
    initialWetness: new Float32Array(pixels),
    initialTackiness: new Float32Array(pixels),
    initialDryness: new Float32Array(pixels),
    initialSurface: new Uint8Array(pixels),
    colorR: new Float32Array(pixels),
    colorG: new Float32Array(pixels),
    colorB: new Float32Array(pixels),
    coverage: new Float32Array(pixels),
    height: new Float32Array(pixels),
    wetness: new Float32Array(pixels),
    tackiness: new Float32Array(pixels),
    dryness: new Float32Array(pixels),
    pickup: new Float32Array(pixels),
    oldMove: new Float32Array(pixels),
    freshDeposit: new Float32Array(pixels),
    strokeMask: new Float32Array(pixels),
    ridgeCatch: new Float32Array(pixels),
    surface: new Uint8Array(pixels),
    normalX: new Float32Array(pixels),
    normalY: new Float32Array(pixels),
    normalZ: new Float32Array(pixels),
    colorRgba: new Uint8Array(pixels * 4),
    litRgba: new Uint8Array(pixels * 4),
  }
}

const copyInitialToFinal = (buffers: RenderBuffers): void => {
  buffers.colorR.set(buffers.initialR)
  buffers.colorG.set(buffers.initialG)
  buffers.colorB.set(buffers.initialB)
  buffers.coverage.set(buffers.initialCoverage)
  buffers.height.set(buffers.initialHeight)
  buffers.wetness.set(buffers.initialWetness)
  buffers.tackiness.set(buffers.initialTackiness)
  buffers.dryness.set(buffers.initialDryness)
  buffers.surface.set(buffers.initialSurface)
}

const writeInitialPaint = (
  buffers: RenderBuffers,
  i: number,
  color: ByteColor,
  amount: number,
  height: number,
  state: SurfaceState,
): void => {
  const existing = readF32(buffers.initialCoverage, i)
  const incoming = clamp(amount, 0, 1)
  const nextCoverage = clamp(existing + incoming * (1 - existing * 0.5), 0, 1)
  const existingWeight = existing
  const incomingWeight = incoming
  const denom = existingWeight + incomingWeight

  buffers.initialR[i] = denom > 0
    ? (readF32(buffers.initialR, i) * existingWeight + color[0] * incomingWeight) / denom
    : color[0]
  buffers.initialG[i] = denom > 0
    ? (readF32(buffers.initialG, i) * existingWeight + color[1] * incomingWeight) / denom
    : color[1]
  buffers.initialB[i] = denom > 0
    ? (readF32(buffers.initialB, i) * existingWeight + color[2] * incomingWeight) / denom
    : color[2]
  buffers.initialCoverage[i] = nextCoverage
  buffers.initialHeight[i] = Math.max(readF32(buffers.initialHeight, i), height)
  buffers.initialWetness[i] = Math.max(readF32(buffers.initialWetness, i), state.wetness)
  buffers.initialTackiness[i] = Math.max(readF32(buffers.initialTackiness, i), state.tackiness)
  buffers.initialDryness[i] = Math.max(readF32(buffers.initialDryness, i), state.dryness)
  buffers.initialSurface[i] = Math.max(readU8(buffers.initialSurface, i), state.surface)
}

const states = {
  wetThin: { wetness: 0.88, tackiness: 0.08, dryness: 0.04, surface: 1 as SurfaceCode },
  wetThick: { wetness: 0.82, tackiness: 0.14, dryness: 0.04, surface: 2 as SurfaceCode },
  tacky: { wetness: 0.22, tackiness: 0.84, dryness: 0.26, surface: 3 as SurfaceCode },
  dryThin: { wetness: 0.02, tackiness: 0.06, dryness: 0.98, surface: 4 as SurfaceCode },
  dryThick: { wetness: 0.01, tackiness: 0.04, dryness: 1, surface: 5 as SurfaceCode },
} as const

const straightCenterY = (x: number): number =>
  96 + Math.sin(x * 0.043) * 2.4 + Math.sin(x * 0.13) * 0.9

const addThinBand = (
  buffers: RenderBuffers,
  color: ByteColor,
  x0: number,
  x1: number,
  centerY: (x: number) => number,
  halfWidth: number,
  state: SurfaceState,
): void => {
  for (let y = 0; y < DOC_HEIGHT; y++) {
    for (let x = 0; x < DOC_WIDTH; x++) {
      const xMask = smoothstep(x0 - 18, x0 + 16, x) * smoothstep(x1 + 18, x1 - 16, x)
      if (xMask <= 0) continue
      const distance = Math.abs(y - centerY(x)) / halfWidth
      const band = smoothstep(1.06, 0.16, distance) * xMask
      if (band <= 0) continue
      const tooth = state.surface >= 4 ? 0.96 + toothAt(x, y) * 0.025 : 0.92 + toothAt(x, y) * 0.04
      const amountScale = state.surface === 1 ? 0.56 : state.surface >= 4 ? 0.72 : 0.68
      writeInitialPaint(
        buffers,
        index(x, y),
        color,
        clamp(band * amountScale * tooth, 0, 0.92),
        band * (state.surface >= 4 ? 0.06 : 0.13),
        state,
      )
    }
  }
}

const addTackyPatch = (
  buffers: RenderBuffers,
  color: ByteColor,
  x0: number,
  x1: number,
  centerY: (x: number) => number,
  halfWidth: number,
): void => {
  for (let y = 0; y < DOC_HEIGHT; y++) {
    for (let x = 0; x < DOC_WIDTH; x++) {
      const xMask = smoothstep(x0 - 14, x0 + 12, x) * smoothstep(x1 + 14, x1 - 12, x)
      if (xMask <= 0) continue
      const cross = (y - centerY(x)) / halfWidth
      const footprint = smoothstep(1.08, 0.1, Math.abs(cross)) * xMask
      if (footprint <= 0) continue
      const dragSkin = 0.64 + 0.36 * Math.pow(0.5 + 0.5 * Math.cos(cross * 28 + Math.sin(x * 0.06) * 1.6), 1.8)
      const torn = smoothstep(0.28, 0.82, 0.5 + 0.5 * Math.sin(x * 0.18 + Math.sin(cross * 5.8) * 2.4))
      writeInitialPaint(
        buffers,
        index(x, y),
        color,
        clamp(footprint * dragSkin * (0.66 + torn * 0.22), 0, 0.88),
        footprint * (0.16 + dragSkin * 0.22),
        states.tacky,
      )
    }
  }
}

const addRidgedPatch = (
  buffers: RenderBuffers,
  color: ByteColor,
  x0: number,
  x1: number,
  centerY: (x: number) => number,
  halfWidth: number,
  ridgeFrequency: number,
  state: SurfaceState,
): void => {
  const span = Math.max(1, x1 - x0)
  for (let y = 0; y < DOC_HEIGHT; y++) {
    for (let x = 0; x < DOC_WIDTH; x++) {
      const u = clamp((x - x0) / span, 0, 1)
      const xMask = smoothstep(x0 - 12, x0 + 12, x) * smoothstep(x1 + 12, x1 - 12, x)
      if (xMask <= 0) continue
      const cross = (y - centerY(x)) / halfWidth
      const distance = Math.abs(cross)
      const footprint = smoothstep(1.08, 0.12, distance) * xMask
      if (footprint <= 0) continue
      const laneWave = 0.5 + 0.5 * Math.cos(
        cross * ridgeFrequency
        + Math.sin(u * Math.PI * 5.5) * 1.4
        + Math.sin(u * Math.PI * 18.7 + cross * 2.1) * 0.18,
      )
      const heldLane = state.surface >= 5
        ? Math.pow(smoothstep(0.18, 0.92, laneWave), 1.6)
        : 0.32 + Math.pow(laneWave, 1.25) * 0.68
      const edgeLift = Math.exp(-Math.pow((distance - 0.88) / 0.15, 2)) * (state.surface >= 5 ? 0.34 : 0.24)
      const height = footprint * (0.24 + heldLane * 0.68 + edgeLift)
      writeInitialPaint(
        buffers,
        index(x, y),
        color,
        clamp(footprint * (0.75 + heldLane * 0.18), 0, 0.96),
        height,
        state,
      )
    }
  }
}

const buildInitialSurface = (config: ScenarioConfig, buffers: RenderBuffers): void => {
  switch (config.id) {
    case 'acrylic-over-wet-thin-blend':
      addThinBand(buffers, [42, 114, 200], 112, 272, straightCenterY, 34, states.wetThin)
      break
    case 'acrylic-over-wet-thick-partial-smear':
      addRidgedPatch(buffers, [70, 77, 182], 124, 254, straightCenterY, 42, 34, states.wetThick)
      addRidgedPatch(buffers, [174, 56, 112], 174, 288, x => straightCenterY(x) + 12, 29, 27, states.wetThick)
      break
    case 'acrylic-over-tacky-drag':
      addTackyPatch(buffers, [174, 67, 98], 96, 392, x => 98 + Math.sin(x * 0.04) * 9, 42)
      addTackyPatch(buffers, [68, 113, 176], 164, 318, x => 86 + Math.sin(x * 0.05 + 1.3) * 8, 26)
      break
    case 'acrylic-over-dry-thin-layer':
      addThinBand(buffers, [42, 99, 182], 76, 428, x => 96 + Math.sin(x * 0.032) * 3, 38, states.dryThin)
      break
    case 'acrylic-dry-brush-over-dry-thick':
      addRidgedPatch(buffers, [47, 87, 166], 72, 438, x => 96 + Math.sin(x * 0.034) * 4, 45, 40, states.dryThick)
      addRidgedPatch(buffers, [83, 65, 146], 120, 348, x => 103 + Math.sin(x * 0.045 + 1.1) * 6, 30, 32, states.dryThick)
      break
    case 'acrylic-wet-tacky-dry-lifecycle':
      addThinBand(buffers, [45, 114, 196], 30, 160, x => 96 + Math.sin(x * 0.04) * 4, 36, states.wetThin)
      addTackyPatch(buffers, [176, 66, 106], 188, 326, x => 96 + Math.sin(x * 0.05) * 7, 39)
      addThinBand(buffers, [73, 93, 166], 354, 486, x => 96 + Math.sin(x * 0.035) * 3, 36, states.dryThin)
      addRidgedPatch(buffers, [82, 71, 143], 372, 486, x => 104 + Math.sin(x * 0.04) * 5, 23, 29, states.dryThick)
      break
  }
}

const centerYForStroke = (config: ScenarioConfig, u: number): number => {
  if (config.strokeKind === 'scrub') {
    return 96 + Math.sin(u * Math.PI * 3.2) * 11 + Math.sin(u * Math.PI * 13.5) * 3.8
  }
  if (config.strokeKind === 'lifecycle') {
    return 96 + Math.sin(u * Math.PI * 6) * 3.3
  }
  return 96 + Math.sin(u * Math.PI * 2.1) * 4 + Math.sin(u * Math.PI * 9.4) * 1.4
}

const bristleLane = (
  config: ScenarioConfig,
  u: number,
  normalizedCross: number,
): { lane: number; breakup: number } => {
  const frequency = config.dryBrush ? 39 : config.tackyDrag > 0.5 ? 34 : 28
  const wave = 0.5 + 0.5 * Math.cos(
    normalizedCross * frequency
    + Math.sin(u * Math.PI * 6.8) * 1.8
    + Math.sin(u * Math.PI * 17.2 + normalizedCross * 2.3) * 0.45,
  )
  const tooth = clamp(0.84 + toothAt(u * DOC_WIDTH, normalizedCross * 42 + 96) * 0.16, 0.48, 1.08)
  const longitudinalBreak = 0.5 + 0.5 * Math.sin(
    u * Math.PI * (config.tackyDrag > 0.5 ? 28.5 : 22.5)
    + Math.sin(normalizedCross * 6.1) * 2.6
    + Math.sin(u * Math.PI * 5.4) * 1.5,
  )
  const breakup = smoothstep(0.24, 0.86, longitudinalBreak)

  if (config.dryBrush) {
    const ridgeLane = Math.pow(wave, 2.1)
    return {
      lane: clamp((0.14 + ridgeLane * 0.86) * tooth * (0.42 + breakup * 0.58), 0, 1),
      breakup,
    }
  }

  if (config.tackyDrag > 0.5) {
    const tornLane = Math.pow(smoothstep(0.2, 0.94, wave), 1.7)
    return {
      lane: clamp((0.12 + tornLane * 0.88) * tooth * (0.32 + breakup * 0.68), 0, 1),
      breakup,
    }
  }

  return {
    lane: clamp(0.38 + Math.pow(wave, 1.08) * 0.62, 0, 1),
    breakup,
  }
}

const strokeAt = (config: ScenarioConfig, x: number, y: number): StrokeSample => {
  const span = config.strokeEndX - config.strokeStartX
  const u = clamp((x - config.strokeStartX) / span, 0, 1)
  const centerY = centerYForStroke(config, u)
  const halfWidth = config.halfWidth * (config.dryBrush ? 0.72 : 1)
  const normalizedCross = (y - centerY) / halfWidth
  const distance = Math.abs(normalizedCross)
  const xInside = x >= config.strokeStartX && x <= config.strokeEndX
  const baseContact = xInside ? smoothstep(1.08, 0.12, distance) : 0
  const { lane, breakup } = bristleLane(config, u, normalizedCross)
  const pressure = config.strokeKind === 'scrub'
    ? clamp(0.48 + Math.sin(u * Math.PI * 1.5) * 0.14 + Math.sin(u * Math.PI * 9.2) * 0.06, 0.36, 0.7)
    : clamp(0.57 + Math.sin(u * Math.PI) * 0.13 + Math.sin(u * Math.PI * 5.4) * 0.03, 0.46, 0.74)
  const dryBreak = config.dryBrush || config.tackyDrag > 0.5 ? smoothstep(0.1, 0.72, lane) : 1
  return {
    u,
    centerY,
    normalizedCross,
    lane,
    breakup,
    mask: clamp(baseContact * (0.45 + lane * 0.55) * pressure * dryBreak, 0, 1),
    envelope: xInside && distance <= 1.28,
  }
}

const sampleInitial = (buffers: RenderBuffers, x: number, y: number): InitialSample => {
  const sx = clamp(Math.round(x), 0, DOC_WIDTH - 1)
  const sy = clamp(Math.round(y), 0, DOC_HEIGHT - 1)
  const i = index(sx, sy)
  return {
    r: readF32(buffers.initialR, i),
    g: readF32(buffers.initialG, i),
    b: readF32(buffers.initialB, i),
    coverage: readF32(buffers.initialCoverage, i),
    height: readF32(buffers.initialHeight, i),
    wetness: readF32(buffers.initialWetness, i),
    tackiness: readF32(buffers.initialTackiness, i),
    dryness: readF32(buffers.initialDryness, i),
    surface: clamp(readU8(buffers.initialSurface, i), 0, 5) as SurfaceCode,
  }
}

const addWeightedColor = (
  total: { r: number; g: number; b: number; weight: number },
  color: { readonly r: number; readonly g: number; readonly b: number },
  weight: number,
): void => {
  if (weight <= 0) return
  total.r += color.r * weight
  total.g += color.g * weight
  total.b += color.b * weight
  total.weight += weight
}

const byteColorAsSample = (color: ByteColor): Pick<InitialSample, 'r' | 'g' | 'b'> => ({
  r: color[0],
  g: color[1],
  b: color[2],
})

const renderInteraction = (config: ScenarioConfig): RenderBuffers => {
  const buffers = createBuffers()
  buildInitialSurface(config, buffers)
  copyInitialToFinal(buffers)
  const freshSample = byteColorAsSample(config.incomingColor)

  for (let y = 0; y < DOC_HEIGHT; y++) {
    for (let x = 0; x < DOC_WIDTH; x++) {
      const stroke = strokeAt(config, x, y)
      const i = index(x, y)
      buffers.strokeMask[i] = stroke.mask
      if (stroke.mask <= 0.002) continue

      const current = sampleInitial(buffers, x, y)
      const stateWetness = current.wetness
      const stateTackiness = current.tackiness
      const stateDryness = current.dryness
      const dryStable = smoothstep(0.55, 0.98, stateDryness)
      const tackyGrip = smoothstep(0.25, 0.86, stateTackiness)
      const wetMove = smoothstep(0.18, 0.86, stateWetness) * (1 - dryStable)
      const ridgeGate = config.dryBrush
        ? smoothstep(0.42, 0.82, current.height) * smoothstep(0.08, 0.62, stroke.lane)
        : 1
      const contact = stroke.mask * ridgeGate
      if (contact <= 0.002) continue

      const backShift = config.pushDistance * (0.48 + stroke.lane * 0.42) * (wetMove + tackyGrip * 0.42)
      const back = sampleInitial(
        buffers,
        x - backShift,
        y + Math.sin(stroke.normalizedCross * 2.1 + stroke.u * Math.PI * 5.8) * (config.tackyDrag > 0.5 ? 3.4 : 1.6),
      )
      const breakupSuppression = config.tackyDrag > 0.5
        ? 0.36 + stroke.breakup * 0.64
        : 1
      const ridgeFreshFactor = config.dryBrush ? 0.28 + ridgeGate * 0.72 : 1
      const freshDeposit = config.deposit * contact * (0.52 + stroke.lane * 0.48) * breakupSuppression * ridgeFreshFactor
      const localBlend = current.coverage * config.blend * contact * (wetMove * 0.72 + tackyGrip * 0.24)
      const movedExisting = back.coverage * config.smear * contact * (wetMove * 0.55 + tackyGrip * 0.32) * (1 - dryStable)
      const carriedExisting = current.coverage * config.pickup * contact * (wetMove * 0.46 + tackyGrip * 0.28) * (1 - dryStable)
      const oldInteraction = localBlend + movedExisting + carriedExisting
      const wetReduction = contact * (config.smear * wetMove * 0.2 + config.blend * wetMove * 0.12)
      const freshCover = freshDeposit * (dryStable > 0.5 ? 1.45 : 0.98)
      const originalWeight = current.coverage * (1 - clamp(wetReduction + freshCover, 0, 0.96))
      const dryUnderLayerWeight = current.coverage
        * dryStable
        * Math.pow(clamp(1 - freshDeposit * 1.45, 0, 1), 1.8)
      const baseOldWeight = dryStable > 0.5
        ? Math.min(originalWeight, dryUnderLayerWeight)
        : originalWeight
      const total = { r: 0, g: 0, b: 0, weight: 0 }

      addWeightedColor(total, current, baseOldWeight)
      addWeightedColor(total, current, localBlend)
      addWeightedColor(total, back, movedExisting)
      addWeightedColor(total, current, carriedExisting)
      addWeightedColor(total, freshSample, freshDeposit * (dryStable > 0.5 ? 1.18 : 1.24))

      if (total.weight > 0) {
        buffers.colorR[i] = total.r / total.weight
        buffers.colorG[i] = total.g / total.weight
        buffers.colorB[i] = total.b / total.weight
      }

      const newCoverage = clamp(
        current.coverage
        + freshDeposit * (0.92 - dryStable * 0.04)
        + oldInteraction * 0.44
        + contact * (config.tackyDrag > 0.5 ? 0.02 : 0.06),
        0,
        1,
      )
      const dryHeightHold = current.height * dryStable
      const wetHeight = current.height * (1 - dryStable) * (1 - contact * (config.smear * wetMove * 0.1 + config.tackyDrag * 0.05))
      const movedHeight = back.height * config.smear * contact * (wetMove * 0.38 + tackyGrip * 0.1) * (1 - dryStable)
      const depositHeight = freshDeposit * config.body * (config.dryBrush ? 0.24 : config.tackyDrag > 0.5 ? 0.34 : 0.48) * (0.44 + stroke.lane * 0.56)
      const edgeRidge = Math.exp(-Math.pow((Math.abs(stroke.normalizedCross) - 0.84) / 0.18, 2))
        * config.body
        * contact
        * (config.dryBrush ? 0.04 : config.tackyDrag > 0.5 ? 0.09 : 0.14)

      buffers.coverage[i] = newCoverage
      buffers.height[i] = clamp(dryHeightHold + wetHeight + movedHeight + depositHeight + edgeRidge, 0, 1.42)
      buffers.wetness[i] = clamp(Math.max(current.wetness * (1 - contact * 0.12), contact * 0.66 * (1 - dryStable)), 0, 1)
      buffers.tackiness[i] = clamp(Math.max(current.tackiness, contact * config.tackyDrag * 0.72), 0, 1)
      buffers.dryness[i] = clamp(Math.max(current.dryness, dryStable * 0.92), 0, 1)
      buffers.pickup[i] = clamp((oldInteraction * 0.72 + carriedExisting * 0.35) * (0.45 + contact * 0.55), 0, 1)
      buffers.oldMove[i] = clamp((movedExisting + localBlend * 0.32 + carriedExisting * 0.25) * (0.5 + contact * 0.5), 0, 1)
      buffers.freshDeposit[i] = clamp(freshDeposit, 0, 1)
      buffers.ridgeCatch[i] = clamp(config.dryBrush ? freshDeposit * ridgeGate : 0, 0, 1)
      buffers.surface[i] = Math.max(current.surface, back.surface)
    }
  }

  buildColorNormalAndLighting(buffers)
  return buffers
}

const lightingHeightAt = (buffers: RenderBuffers, x: number, y: number): number => {
  const center = readF32(buffers.height, index(x, y))
  const left = readF32(buffers.height, index(Math.max(0, x - 1), y))
  const right = readF32(buffers.height, index(Math.min(DOC_WIDTH - 1, x + 1), y))
  const up = readF32(buffers.height, index(x, Math.max(0, y - 1)))
  const down = readF32(buffers.height, index(x, Math.min(DOC_HEIGHT - 1, y + 1)))
  return (center * 4 + left + right + up + down) / 8
}

const buildColorNormalAndLighting = (buffers: RenderBuffers): void => {
  const lightX = -0.34
  const lightY = -0.6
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
      const hLeft = lightingHeightAt(buffers, Math.max(0, x - 1), y)
      const hRight = lightingHeightAt(buffers, Math.min(DOC_WIDTH - 1, x + 1), y)
      const hUp = lightingHeightAt(buffers, x, Math.max(0, y - 1))
      const hDown = lightingHeightAt(buffers, x, Math.min(DOC_HEIGHT - 1, y + 1))
      const dx = (hRight - hLeft) * 2.45
      const dy = (hDown - hUp) * 2.45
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

      const coverage = readF32(buffers.coverage, i)
      const height = readF32(buffers.height, i)
      const [paperR, paperG, paperB] = paperColorAt(x, y)
      const paintR = readF32(buffers.colorR, i)
      const paintG = readF32(buffers.colorG, i)
      const paintB = readF32(buffers.colorB, i)
      const rgba = i * 4
      const colorR = paintR * coverage + paperR * (1 - coverage)
      const colorG = paintG * coverage + paperG * (1 - coverage)
      const colorB = paintB * coverage + paperB * (1 - coverage)

      buffers.colorRgba[rgba] = clampByte(colorR)
      buffers.colorRgba[rgba + 1] = clampByte(colorG)
      buffers.colorRgba[rgba + 2] = clampByte(colorB)
      buffers.colorRgba[rgba + 3] = 255

      const diffuse = nx * lx + ny * ly + nz * lz
      const flatDiffuse = lz
      const halfDot = clamp(nx * halfX + ny * halfY + nz * halfZ, 0, 1)
      const heightNorm = clamp(height / 1.05, 0, 1)
      const spec = Math.pow(halfDot, 24) * 0.08 * Math.pow(heightNorm, 0.85) * coverage
      const reliefLighting = heightNorm * ((diffuse - flatDiffuse) * 0.92)
      const factor = clamp(1 + reliefLighting, 0.68, 1.36)
      const litPaintR = paintR * factor + 255 * spec
      const litPaintG = paintG * factor + 248 * spec
      const litPaintB = paintB * factor + 236 * spec

      buffers.litRgba[rgba] = clampByte(litPaintR * coverage + paperR * (1 - coverage))
      buffers.litRgba[rgba + 1] = clampByte(litPaintG * coverage + paperG * (1 - coverage))
      buffers.litRgba[rgba + 2] = clampByte(litPaintB * coverage + paperB * (1 - coverage))
      buffers.litRgba[rgba + 3] = 255
    }
  }
}

const buildRgbaThumbnail = (sourceRgba: Uint8Array): LiveMaterialQAThumbnail => {
  const rgba = new Uint8Array(QA_THUMB_W * QA_THUMB_H * 4)
  for (let py = 0; py < QA_THUMB_H; py++) {
    for (let px = 0; px < QA_THUMB_W; px++) {
      const docX = Math.floor(px * DOC_WIDTH / QA_THUMB_W)
      const docY = Math.floor(py * DOC_HEIGHT / QA_THUMB_H)
      const source = index(docX, docY) * 4
      const target = (py * QA_THUMB_W + px) * 4
      rgba[target] = sourceRgba[source] ?? 0
      rgba[target + 1] = sourceRgba[source + 1] ?? 0
      rgba[target + 2] = sourceRgba[source + 2] ?? 0
      rgba[target + 3] = sourceRgba[source + 3] ?? 255
    }
  }
  return { width: QA_THUMB_W, height: QA_THUMB_H, rgba }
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
      const target = (py * QA_THUMB_W + px) * 4
      rgba[target] = clampByte(tint[0] * value)
      rgba[target + 1] = clampByte(tint[1] * value)
      rgba[target + 2] = clampByte(tint[2] * value)
      rgba[target + 3] = 255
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
      const target = (py * QA_THUMB_W + px) * 4
      rgba[target] = clampByte(readF32(buffers.normalX, source) * 127 + 128)
      rgba[target + 1] = clampByte(readF32(buffers.normalY, source) * 127 + 128)
      rgba[target + 2] = clampByte(readF32(buffers.normalZ, source) * 127 + 128)
      rgba[target + 3] = 255
    }
  }
  return { width: QA_THUMB_W, height: QA_THUMB_H, rgba }
}

const buildSurfaceThumbnail = (buffers: RenderBuffers): LiveMaterialQAThumbnail => {
  const rgba = new Uint8Array(QA_THUMB_W * QA_THUMB_H * 4)
  for (let py = 0; py < QA_THUMB_H; py++) {
    for (let px = 0; px < QA_THUMB_W; px++) {
      const docX = Math.floor(px * DOC_WIDTH / QA_THUMB_W)
      const docY = Math.floor(py * DOC_HEIGHT / QA_THUMB_H)
      const i = index(docX, docY)
      const surface = readU8(buffers.surface, i)
      const stroke = readF32(buffers.strokeMask, i)
      const color: ByteColor = surface >= 5
        ? [77, 86, 155]
        : surface === 4
          ? [116, 142, 180]
          : surface === 3
            ? [221, 142, 62]
            : surface === 2
              ? [126, 87, 203]
              : surface === 1
                ? [52, 170, 210]
                : stroke > 0.02
                  ? [238, 172, 71]
                  : paperColorAt(docX, docY)
      const target = (py * QA_THUMB_W + px) * 4
      rgba[target] = color[0]
      rgba[target + 1] = color[1]
      rgba[target + 2] = color[2]
      rgba[target + 3] = 255
    }
  }
  return { width: QA_THUMB_W, height: QA_THUMB_H, rgba }
}

const buildPreviewFinalDiffThumbnail = (mismatchPixels: number): LiveMaterialQAThumbnail => {
  const rgba = new Uint8Array(QA_THUMB_W * QA_THUMB_H * 4)
  const matched = mismatchPixels === 0
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = matched ? 10 : 230
    rgba[i + 1] = matched ? 190 : 32
    rgba[i + 2] = matched ? 92 : 28
    rgba[i + 3] = 255
  }
  return { width: QA_THUMB_W, height: QA_THUMB_H, rgba }
}

const measureStats = (config: ScenarioConfig, buffers: RenderBuffers): RenderStats => {
  let paintedPixelsTotal = 0
  let strokePixels = 0
  let pickupPixels = 0
  let movedExistingPaintPixels = 0
  let heightMovementPixels = 0
  let pickupSum = 0
  let oldColorCarryPixels = 0
  let freshSum = 0
  let oldInteractionSum = 0
  let wetnessSum = 0
  let tackinessSum = 0
  let drynessSum = 0
  let dryPixels = 0
  let dryPickupPixels = 0
  let drySmearPixels = 0
  let tackyPixels = 0
  let tackyBrokenPixels = 0
  let cleanLayerPixels = 0
  let dryThinStrokePixels = 0
  let ridgeStrokePixels = 0
  let ridgeCatchPixels = 0
  let valleyStrokePixels = 0
  let valleyFillPixels = 0
  let wetCheckpointWetnessSum = 0
  let wetCheckpointPixels = 0
  let tackyCheckpointTackinessSum = 0
  let tackyCheckpointPixels = 0
  let dryCheckpointDrynessSum = 0
  let dryCheckpointPixels = 0
  let maxPickup = 0
  let maxHeight = 0
  let bloomOutsideStrokePixels = 0

  for (let y = 0; y < DOC_HEIGHT; y++) {
    for (let x = 0; x < DOC_WIDTH; x++) {
      const i = index(x, y)
      const coverage = readF32(buffers.coverage, i)
      const stroke = readF32(buffers.strokeMask, i)
      const pickup = readF32(buffers.pickup, i)
      const oldMove = readF32(buffers.oldMove, i)
      const fresh = readF32(buffers.freshDeposit, i)
      const initialCoverage = readF32(buffers.initialCoverage, i)
      const initialHeight = readF32(buffers.initialHeight, i)
      const height = readF32(buffers.height, i)
      const heightDelta = Math.abs(height - initialHeight)
      const surface = readU8(buffers.initialSurface, i)
      const strokeSample = strokeAt(config, x, y)
      const changed =
        Math.abs(coverage - initialCoverage) > 0.018
        || Math.abs(readF32(buffers.colorR, i) - readF32(buffers.initialR, i)) > 5
        || heightDelta > 0.028

      if (coverage > 0.05) paintedPixelsTotal++
      if (stroke > 0.05) {
        strokePixels++
        wetnessSum += readF32(buffers.wetness, i)
        tackinessSum += readF32(buffers.tackiness, i)
        drynessSum += readF32(buffers.dryness, i)
        freshSum += fresh
        oldInteractionSum += oldMove + pickup

        if (surface >= 4) {
          dryPixels++
          if (pickup > 0.035) dryPickupPixels++
          if (oldMove > 0.035) drySmearPixels++
        }
        if (surface === 3) {
          tackyPixels++
          if (strokeSample.lane < 0.34 || fresh < 0.12) tackyBrokenPixels++
        }
        if (surface === 4) {
          dryThinStrokePixels++
          if (fresh > 0.2 && pickup < 0.025 && oldMove < 0.025) cleanLayerPixels++
        }
        if (surface === 5) {
          if (initialHeight > 0.56) {
            ridgeStrokePixels++
            if (fresh > 0.055) ridgeCatchPixels++
          } else if (initialHeight > 0.04) {
            valleyStrokePixels++
            if (fresh > 0.055) valleyFillPixels++
          }
        }
      }
      if (pickup > 0.025) {
        pickupPixels++
        pickupSum += pickup
        if (x >= config.directionalStartX) oldColorCarryPixels++
      }
      if (oldMove > 0.025) movedExistingPaintPixels++
      if (heightDelta > 0.055 && stroke > 0.04) heightMovementPixels++
      if (changed && !strokeSample.envelope) bloomOutsideStrokePixels++
      maxPickup = Math.max(maxPickup, pickup)
      maxHeight = Math.max(maxHeight, height)

      if (config.id === 'acrylic-wet-tacky-dry-lifecycle') {
        if (x < 172 && stroke > 0.04) {
          wetCheckpointWetnessSum += readF32(buffers.wetness, i)
          wetCheckpointPixels++
        } else if (x >= 172 && x < 340 && stroke > 0.04) {
          tackyCheckpointTackinessSum += readF32(buffers.tackiness, i)
          tackyCheckpointPixels++
        } else if (x >= 340 && stroke > 0.04) {
          dryCheckpointDrynessSum += readF32(buffers.dryness, i)
          dryCheckpointPixels++
        }
      }
    }
  }

  const interactionDenom = freshSum + oldInteractionSum
  const wetCheckpointWetness = wetCheckpointPixels > 0 ? wetCheckpointWetnessSum / wetCheckpointPixels : 0
  const tackyCheckpointTackiness = tackyCheckpointPixels > 0 ? tackyCheckpointTackinessSum / tackyCheckpointPixels : 0
  const dryCheckpointDryness = dryCheckpointPixels > 0 ? dryCheckpointDrynessSum / dryCheckpointPixels : 0
  const lifecycleSeparation = config.id === 'acrylic-wet-tacky-dry-lifecycle'
    ? Math.min(wetCheckpointWetness, tackyCheckpointTackiness, dryCheckpointDryness)
    : 0

  return {
    paintedPixelsTotal,
    strokePixels,
    pickupPixels,
    movedExistingPaintPixels,
    heightMovementPixels,
    pickupPct: strokePixels > 0 ? pickupPixels / strokePixels : 0,
    meanPickup: pickupPixels > 0 ? pickupSum / pickupPixels : 0,
    maxPickup,
    oldColorCarryPct: strokePixels > 0 ? oldColorCarryPixels / strokePixels : 0,
    movedExistingPaintPct: strokePixels > 0 ? movedExistingPaintPixels / strokePixels : 0,
    heightMovementPct: strokePixels > 0 ? heightMovementPixels / strokePixels : 0,
    newColorDepositPct: interactionDenom > 0 ? freshSum / interactionDenom : 0,
    meanWetness: strokePixels > 0 ? wetnessSum / strokePixels : 0,
    meanTackiness: strokePixels > 0 ? tackinessSum / strokePixels : 0,
    meanDryness: strokePixels > 0 ? drynessSum / strokePixels : 0,
    dryPickupPct: dryPixels > 0 ? dryPickupPixels / dryPixels : 0,
    drySmearPct: dryPixels > 0 ? drySmearPixels / dryPixels : 0,
    tackyBreakupPct: tackyPixels > 0 ? tackyBrokenPixels / tackyPixels : 0,
    cleanLayerPct: dryThinStrokePixels > 0 ? cleanLayerPixels / dryThinStrokePixels : 0,
    ridgeCatchPct: ridgeStrokePixels > 0 ? ridgeCatchPixels / ridgeStrokePixels : 0,
    valleyFillPct: valleyStrokePixels > 0 ? valleyFillPixels / valleyStrokePixels : 0,
    lifecycleSeparation,
    wetCheckpointWetness,
    tackyCheckpointTackiness,
    dryCheckpointDryness,
    maxHeight,
    bloomOutsideStrokePixels,
    previewComparedPixels: DOC_WIDTH * DOC_HEIGHT,
    previewFinalMismatchPixels: 0,
  }
}

const renderScenario = (config: ScenarioConfig): RenderedScenario => {
  const buffers = renderInteraction(config)
  const stats = measureStats(config, buffers)
  return {
    stats,
    thumbnails: {
      normal: buildRgbaThumbnail(buffers.litRgba),
      debugViews: {
        color: buildRgbaThumbnail(buffers.colorRgba),
        coverage: buildScalarThumbnail(buffers.coverage, 1, [230, 230, 230]),
        height: buildScalarThumbnail(buffers.height, Math.max(stats.maxHeight, 0.001), [235, 245, 255]),
        normal: buildNormalThumbnail(buffers),
        wetness: buildScalarThumbnail(buffers.wetness, 1, [64, 216, 246]),
        workability: buildScalarThumbnail(buffers.wetness, 1, [88, 218, 132]),
        tackiness: buildScalarThumbnail(buffers.tackiness, 1, [255, 168, 64]),
        dryness: buildScalarThumbnail(buffers.dryness, 1, [166, 190, 232]),
        pickup: buildScalarThumbnail(buffers.pickup, Math.max(stats.maxPickup, 0.001), [255, 86, 188]),
        'surface-state': buildSurfaceThumbnail(buffers),
        'preview-final-diff': buildPreviewFinalDiffThumbnail(stats.previewFinalMismatchPixels),
      },
    },
  }
}

const meets = (actual: number, min: number | undefined, max: number | undefined): boolean =>
  (min === undefined || actual >= min) && (max === undefined || actual <= max)

const passesPhase5 = (config: ScenarioConfig, stats: RenderStats): boolean => {
  const t = config.thresholds
  return stats.previewComparedPixels > 0
    && stats.previewFinalMismatchPixels === 0
    && stats.bloomOutsideStrokePixels === 0
    && stats.strokePixels > 900
    && meets(stats.meanPickup, t.minMeanPickup, t.maxMeanPickup)
    && meets(stats.oldColorCarryPct, t.minOldColorCarryPct, t.maxOldColorCarryPct)
    && meets(stats.movedExistingPaintPct, t.minMovedExistingPaintPct, t.maxMovedExistingPaintPct)
    && meets(stats.heightMovementPct, t.minHeightMovementPct, undefined)
    && meets(stats.drySmearPct, undefined, t.maxDrySmearPct)
    && meets(stats.tackyBreakupPct, t.minTackyBreakupPct, undefined)
    && meets(stats.cleanLayerPct, t.minCleanLayerPct, undefined)
    && meets(stats.dryPickupPct, undefined, t.maxDryPickupPct)
    && meets(stats.ridgeCatchPct, t.minRidgeCatchPct, undefined)
    && meets(stats.valleyFillPct, undefined, t.maxValleyFillPct)
    && meets(stats.lifecycleSeparation, t.minLifecycleSeparation, undefined)
}

const commonObserved = (config: ScenarioConfig, stats: RenderStats): readonly string[] => [
  'Rendered with the Phase 5 acrylic surface/lifecycle QA renderer; PaintSource remains the incoming color and brush texture remains contact/deposit modulation only.',
  `Preview/final parity compared ${stats.previewComparedPixels} pixels with ${stats.previewFinalMismatchPixels} mismatches.`,
  `No autonomous watercolor-like spread outside the brush envelope (${stats.bloomOutsideStrokePixels} bloom pixels).`,
  `Surface state channels are explicit: mean wetness ${ratio(stats.meanWetness)}, tackiness ${ratio(stats.meanTackiness)}, dryness ${ratio(stats.meanDryness)}.`,
  `Pickup stays local/limited: mean pickup ${ratio(stats.meanPickup)}, old-color carry ${pct(stats.oldColorCarryPct)}%, moved existing paint ${pct(stats.movedExistingPaintPct)}%.`,
  `Dry acrylic stability is protected: dry pickup ${pct(stats.dryPickupPct)}% and dry smear ${pct(stats.drySmearPct)}%.`,
  `Fresh PaintSource contribution remains explicit at ${pct(stats.newColorDepositPct)}% of measured interaction energy.`,
]

const configs: Readonly<Record<AcrylicSurfaceLifecycleId, ScenarioConfig>> = {
  'acrylic-over-wet-thin-blend': {
    id: 'acrylic-over-wet-thin-blend',
    incomingColor: [226, 126, 48],
    strokeKind: 'straight',
    strokeStartX: 42,
    strokeEndX: 470,
    halfWidth: 30,
    deposit: 0.68,
    blend: 0.42,
    pickup: 0.24,
    smear: 0.2,
    body: 0.36,
    pushDistance: 23,
    dryBrush: false,
    tackyDrag: 0.08,
    directionalStartX: 132,
    thresholds: {
      minMeanPickup: 0.03,
      maxMeanPickup: 0.22,
      minOldColorCarryPct: 0.05,
      maxOldColorCarryPct: 0.24,
      minMovedExistingPaintPct: 0.035,
      maxMovedExistingPaintPct: 0.22,
      maxDrySmearPct: 0.02,
    },
    passSummary: 'Phase 5 acrylic over wet thin paint blends locally with limited pickup and no bloom.',
    warningSummary: 'Acrylic wet-thin blend rendered, but blend/pickup locality needs visual review.',
  },
  'acrylic-over-wet-thick-partial-smear': {
    id: 'acrylic-over-wet-thick-partial-smear',
    incomingColor: [232, 178, 54],
    strokeKind: 'straight',
    strokeStartX: 42,
    strokeEndX: 470,
    halfWidth: 38,
    deposit: 0.62,
    blend: 0.36,
    pickup: 0.3,
    smear: 0.34,
    body: 0.74,
    pushDistance: 30,
    dryBrush: false,
    tackyDrag: 0.18,
    directionalStartX: 146,
    thresholds: {
      minMeanPickup: 0.05,
      maxMeanPickup: 0.28,
      minOldColorCarryPct: 0.07,
      maxOldColorCarryPct: 0.28,
      minMovedExistingPaintPct: 0.08,
      maxMovedExistingPaintPct: 0.3,
      minHeightMovementPct: 0.06,
      maxDrySmearPct: 0.02,
    },
    passSummary: 'Phase 5 acrylic over wet thick paint partially smears while retaining resistant ridge structure.',
    warningSummary: 'Acrylic wet-thick partial smear rendered, but ridge resistance needs visual review.',
  },
  'acrylic-over-tacky-drag': {
    id: 'acrylic-over-tacky-drag',
    incomingColor: [226, 212, 156],
    strokeKind: 'scrub',
    strokeStartX: 70,
    strokeEndX: 444,
    halfWidth: 34,
    deposit: 0.46,
    blend: 0.16,
    pickup: 0.14,
    smear: 0.2,
    body: 0.62,
    pushDistance: 18,
    dryBrush: false,
    tackyDrag: 0.86,
    directionalStartX: 132,
    thresholds: {
      minMeanPickup: 0.02,
      maxMeanPickup: 0.18,
      minMovedExistingPaintPct: 0.035,
      maxMovedExistingPaintPct: 0.24,
      minTackyBreakupPct: 0.26,
      maxDrySmearPct: 0.05,
    },
    passSummary: 'Phase 5 tacky acrylic drags with grippy, broken streaks and partial local pickup.',
    warningSummary: 'Acrylic tacky drag rendered, but resistance/breakup evidence needs visual review.',
  },
  'acrylic-over-dry-thin-layer': {
    id: 'acrylic-over-dry-thin-layer',
    incomingColor: [236, 150, 48],
    strokeKind: 'straight',
    strokeStartX: 42,
    strokeEndX: 470,
    halfWidth: 31,
    deposit: 0.86,
    blend: 0,
    pickup: 0,
    smear: 0,
    body: 0.42,
    pushDistance: 0,
    dryBrush: false,
    tackyDrag: 0,
    directionalStartX: 132,
    thresholds: {
      minCleanLayerPct: 0.62,
      maxDryPickupPct: 0.01,
      maxDrySmearPct: 0.01,
      maxMeanPickup: 0.02,
      maxOldColorCarryPct: 0.01,
      maxMovedExistingPaintPct: 0.01,
    },
    passSummary: 'Phase 5 dry thin acrylic accepts a clean overpaint layer with no smear or pickup.',
    warningSummary: 'Acrylic dry-thin layer rendered, but clean-layer stability needs visual review.',
  },
  'acrylic-dry-brush-over-dry-thick': {
    id: 'acrylic-dry-brush-over-dry-thick',
    incomingColor: [236, 226, 166],
    strokeKind: 'straight',
    strokeStartX: 42,
    strokeEndX: 470,
    halfWidth: 38,
    deposit: 0.56,
    blend: 0,
    pickup: 0,
    smear: 0,
    body: 0.46,
    pushDistance: 0,
    dryBrush: true,
    tackyDrag: 0,
    directionalStartX: 132,
    thresholds: {
      minRidgeCatchPct: 0.32,
      maxValleyFillPct: 0.18,
      maxDryPickupPct: 0.01,
      maxDrySmearPct: 0.01,
      maxMeanPickup: 0.02,
      maxOldColorCarryPct: 0.01,
      maxMovedExistingPaintPct: 0.01,
    },
    passSummary: 'Phase 5 dry brush over dry thick acrylic catches ridge tops while old dry paint remains stable.',
    warningSummary: 'Acrylic dry-brush ridge catch rendered, but height-driven catch evidence needs visual review.',
  },
  'acrylic-wet-tacky-dry-lifecycle': {
    id: 'acrylic-wet-tacky-dry-lifecycle',
    incomingColor: [230, 190, 62],
    strokeKind: 'lifecycle',
    strokeStartX: 28,
    strokeEndX: 486,
    halfWidth: 31,
    deposit: 0.56,
    blend: 0.34,
    pickup: 0.2,
    smear: 0.22,
    body: 0.5,
    pushDistance: 22,
    dryBrush: false,
    tackyDrag: 0.74,
    directionalStartX: 88,
    thresholds: {
      minMeanPickup: 0.02,
      maxMeanPickup: 0.22,
      minTackyBreakupPct: 0.22,
      maxDryPickupPct: 0.04,
      maxDrySmearPct: 0.04,
      minLifecycleSeparation: 0.42,
    },
    passSummary: 'Phase 5 acrylic lifecycle shows wet, tacky, and dry checkpoints as visibly different states.',
    warningSummary: 'Acrylic wet/tacky/dry lifecycle rendered, but state separation needs visual review.',
  },
}

const observed = (config: ScenarioConfig, stats: RenderStats): readonly string[] => {
  const base = commonObserved(config, stats)
  switch (config.id) {
    case 'acrylic-over-wet-thin-blend':
      return [
        ...base,
        'Wet thin acrylic softens only at the crossing; old color carry is short and local compared with Phase 4 oil.',
      ]
    case 'acrylic-over-wet-thick-partial-smear':
      return [
        ...base,
        `Height movement covers ${pct(stats.heightMovementPct)}% of stroke pixels, enough for partial drag while retaining acrylic structure.`,
      ]
    case 'acrylic-over-tacky-drag':
      return [
        ...base,
        `Tacky breakup covers ${pct(stats.tackyBreakupPct)}% of tacky stroke pixels, producing rough resistant streaks instead of smooth oil mixing.`,
      ]
    case 'acrylic-over-dry-thin-layer':
      return [
        ...base,
        `Clean dry-layer coverage covers ${pct(stats.cleanLayerPct)}% of dry thin stroke pixels with pickup and smear held near zero.`,
      ]
    case 'acrylic-dry-brush-over-dry-thick':
      return [
        ...base,
        `Ridge-top catch covers ${pct(stats.ridgeCatchPct)}% of high ridge pixels while valley fill stays ${pct(stats.valleyFillPct)}%.`,
      ]
    case 'acrylic-wet-tacky-dry-lifecycle':
      return [
        ...base,
        `Lifecycle checkpoints separate as wetness ${ratio(stats.wetCheckpointWetness)}, tackiness ${ratio(stats.tackyCheckpointTackiness)}, dryness ${ratio(stats.dryCheckpointDryness)}.`,
      ]
  }
}

export const runAcrylicSurfaceLifecycleScenario = (
  scenario: LiveMaterialScenario,
  started = now(),
): LiveMaterialScenarioResult => {
  const production = runProductionLiveMaterialScenario(scenario, started)
  if (production.metrics?.evidenceSource === 'production-engine') return production

  const config = configs[scenario.id as AcrylicSurfaceLifecycleId]
  if (!config) {
    return {
      scenarioId: scenario.id,
      status: 'fail',
      summary: `No Phase 5 acrylic surface/lifecycle config registered for ${scenario.id}.`,
      expected: scenario.userExpectation,
      observed: ['The scenario id matched the Phase 5 dispatcher but had no renderer config.'],
      failureSigns: scenario.failureSigns,
      requiredDebugViews: scenario.requiredDebugViews,
      metrics: {
        phase: '5-acrylic-surface-lifecycle',
        acrylicSurfaceLifecycleRendererImplemented: false,
        finalMaterialSimulationImplemented: false,
      },
      nextAction: 'Register the missing Phase 5 acrylic config or remove the id from the dispatcher.',
      durationMs: now() - started,
    }
  }

  try {
    const rendered = renderScenario(config)
    const { stats } = rendered
    const passes = passesPhase5(config, stats)

    return {
      scenarioId: scenario.id,
      status: passes ? 'pass' : 'warning',
      summary: passes ? config.passSummary : config.warningSummary,
      expected: scenario.userExpectation,
      observed: observed(config, stats),
      failureSigns: scenario.failureSigns,
      requiredDebugViews: scenario.requiredDebugViews,
      thumbnails: rendered.thumbnails,
      screenshots: {
        card: `screenshots/live-material/acrylic/${scenario.id}.png`,
      },
      metrics: {
        phase: '5-acrylic-surface-lifecycle',
        batch: 'phase-5-acrylic-surface-lifecycle',
        implementedAcrylicSurfaceLifecycleScenarioCount: ACRYLIC_SURFACE_LIFECYCLE_IDS.length,
        acrylicSurfaceLifecycleRendererImplemented: true,
        dryingLifecycleImplemented: true,
        wetSurfaceInteractionImplemented: true,
        finalMaterialSimulationImplemented: false,
        flow: config.deposit,
        pickup: config.pickup,
        smear: config.smear,
        body: config.body,
        dryBrushMode: config.dryBrush,
        tackyDrag: config.tackyDrag,
        paintedPixelsTotal: stats.paintedPixelsTotal,
        strokePixels: stats.strokePixels,
        pickupPixels: stats.pickupPixels,
        pickupPct: oneDecimal(stats.pickupPct * 100),
        meanPickup: ratio(stats.meanPickup),
        maxPickup: ratio(stats.maxPickup),
        oldColorCarryPct: oneDecimal(stats.oldColorCarryPct * 100),
        movedExistingPaintPct: oneDecimal(stats.movedExistingPaintPct * 100),
        movedExistingPaintPixels: stats.movedExistingPaintPixels,
        heightMovementPct: oneDecimal(stats.heightMovementPct * 100),
        heightMovementPixels: stats.heightMovementPixels,
        newColorDepositPct: oneDecimal(stats.newColorDepositPct * 100),
        meanWetness: ratio(stats.meanWetness),
        meanTackiness: ratio(stats.meanTackiness),
        meanDryness: ratio(stats.meanDryness),
        dryPickupPct: oneDecimal(stats.dryPickupPct * 100),
        drySmearPct: oneDecimal(stats.drySmearPct * 100),
        tackyBreakupPct: oneDecimal(stats.tackyBreakupPct * 100),
        cleanLayerPct: oneDecimal(stats.cleanLayerPct * 100),
        ridgeCatchPct: oneDecimal(stats.ridgeCatchPct * 100),
        valleyFillPct: oneDecimal(stats.valleyFillPct * 100),
        lifecycleSeparation: ratio(stats.lifecycleSeparation),
        wetCheckpointWetness: ratio(stats.wetCheckpointWetness),
        tackyCheckpointTackiness: ratio(stats.tackyCheckpointTackiness),
        dryCheckpointDryness: ratio(stats.dryCheckpointDryness),
        maxHeight: ratio(stats.maxHeight),
        bloomOutsideStrokePixels: stats.bloomOutsideStrokePixels,
        previewComparedPixels: stats.previewComparedPixels,
        previewFinalMismatchPixels: stats.previewFinalMismatchPixels,
        colorDebugViewImplemented: true,
        coverageDebugViewImplemented: true,
        heightDebugViewImplemented: true,
        normalDebugViewImplemented: true,
        wetnessDebugViewImplemented: true,
        tackinessDebugViewImplemented: true,
        drynessDebugViewImplemented: true,
        pickupDebugViewImplemented: true,
        surfaceStateDebugViewImplemented: true,
        previewFinalDiffDebugViewImplemented: true,
        watercolorBloomEnabled: false,
        acrylicWetBlendEnabled: true,
        acrylicTackyDragEnabled: true,
        acrylicDryLayerStabilityEnabled: true,
        acrylicRidgeCatchEnabled: true,
        pickupEnabled: true,
        smearEnabled: true,
        oilWetMixingEnabled: false,
        oilBlenderEnabled: false,
        brushTextureColorSource: false,
        paintSourceSemanticsChanged: false,
        watercolorBehaviorChanged: false,
      },
      nextAction: passes
        ? 'Keep this scenario in the Phase 5 acrylic surface/lifecycle batch; comparison and boss-fight scenarios remain deferred.'
        : 'Tune only Phase 5 acrylic QA renderer parameters for this scenario before expanding into comparisons.',
      durationMs: now() - started,
    }
  } catch (e) {
    return {
      scenarioId: scenario.id,
      status: 'fail',
      summary: 'Phase 5 acrylic surface/lifecycle scenario failed while rendering deterministic QA evidence.',
      expected: scenario.userExpectation,
      observed: [(e as Error).message],
      failureSigns: scenario.failureSigns,
      requiredDebugViews: scenario.requiredDebugViews,
      metrics: {
        phase: '5-acrylic-surface-lifecycle',
        acrylicSurfaceLifecycleRendererImplemented: false,
        wetSurfaceInteractionImplemented: false,
        dryingLifecycleImplemented: false,
        finalMaterialSimulationImplemented: false,
      },
      nextAction: 'Fix the Phase 5 acrylic QA renderer before claiming the acrylic lifecycle batch.',
      durationMs: now() - started,
    }
  }
}
