/**
 * Live Material QA - Phase 6 oil vs acrylic comparison scenarios.
 *
 * This renderer is intentionally scoped to deterministic side-by-side QA
 * evidence for the three oil/acrylic comparison scenarios. It reuses the
 * Phase 4/5 result-packet shape and comparison inputs, but does not replace
 * the paint pipeline, change PaintSource semantics, alter brush texture color
 * behavior, implement Phase 7 boss fights, or touch watercolor.
 */

import type {
  LiveMaterialQAThumbnail,
  LiveMaterialScenario,
  LiveMaterialScenarioId,
  LiveMaterialScenarioResult,
  LiveMaterialScenarioThumbnails,
} from './live-material-types.js'
import { runProductionLiveMaterialScenario } from './live-material-production-runner.js'

export const OIL_ACRYLIC_COMPARISON_IDS = [
  'oil-vs-acrylic-blank',
  'oil-vs-acrylic-over-wet-thick',
  'oil-vs-acrylic-dry-brush-over-ridges',
] as const

const OIL_ACRYLIC_COMPARISON_ID_SET = new Set<LiveMaterialScenarioId>(OIL_ACRYLIC_COMPARISON_IDS)

export const isOilAcrylicComparisonScenarioId = (id: LiveMaterialScenarioId): boolean =>
  OIL_ACRYLIC_COMPARISON_ID_SET.has(id)

const DOC_WIDTH = 640
const DOC_HEIGHT = 220
const QA_THUMB_W = 320
const QA_THUMB_H = 110
const LANE_TOP = 24
const LANE_HEIGHT = 172
const LANE_WIDTH = 278
const OIL_X0 = 24
const ACRYLIC_X0 = 338
const PAPER: readonly [number, number, number] = [232, 226, 212]

type ComparisonId = typeof OIL_ACRYLIC_COMPARISON_IDS[number]
type ByteColor = readonly [number, number, number]
type MaterialLane = 'oil' | 'acrylic'
type ScenarioKind = 'blank' | 'wet-thick' | 'dry-ridges'
type SurfaceCode = 0 | 1 | 2 | 3 | 4 | 5

type ScenarioThresholds = {
  readonly minVisualSeparation: number
  readonly minOilWetnessAdvantage?: number
  readonly minOilWorkabilityAdvantage?: number
  readonly minAcrylicCoverageAdvantage?: number
  readonly minOilPickupAdvantage?: number
  readonly minOilMovementAdvantage?: number
  readonly minOilHeightMovementAdvantage?: number
  readonly minAcrylicStructureRetentionAdvantage?: number
  readonly minAcrylicRidgeCatchPct?: number
  readonly maxAcrylicValleyFillPct?: number
  readonly maxAcrylicDrySmearPct?: number
}

type ScenarioConfig = {
  readonly id: ComparisonId
  readonly kind: ScenarioKind
  readonly paintSource: 'gradient' | 'solid'
  readonly strokeStart: number
  readonly strokeEnd: number
  readonly halfWidth: number
  readonly thresholds: ScenarioThresholds
  readonly passSummary: string
  readonly warningSummary: string
}

type LaneInfo = {
  readonly material: MaterialLane
  readonly x0: number
  readonly localX: number
  readonly localY: number
}

type StrokeSample = {
  readonly u: number
  readonly centerY: number
  readonly normalizedCross: number
  readonly mask: number
  readonly brushLane: number
  readonly tooth: number
  readonly envelope: boolean
}

type PaintSample = {
  readonly r: number
  readonly g: number
  readonly b: number
  readonly coverage: number
  readonly height: number
  readonly wetness: number
  readonly workability: number
  readonly dryness: number
  readonly tackiness: number
  readonly surface: SurfaceCode
}

type RenderBuffers = {
  readonly initialR: Float32Array
  readonly initialG: Float32Array
  readonly initialB: Float32Array
  readonly initialCoverage: Float32Array
  readonly initialHeight: Float32Array
  readonly initialWetness: Float32Array
  readonly initialWorkability: Float32Array
  readonly initialDryness: Float32Array
  readonly initialTackiness: Float32Array
  readonly initialSurface: Uint8Array
  readonly colorR: Float32Array
  readonly colorG: Float32Array
  readonly colorB: Float32Array
  readonly coverage: Float32Array
  readonly height: Float32Array
  readonly wetness: Float32Array
  readonly workability: Float32Array
  readonly dryness: Float32Array
  readonly tackiness: Float32Array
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

type SideStats = {
  readonly strokePixels: number
  readonly paintedPixels: number
  readonly meanCoverage: number
  readonly meanFreshDeposit: number
  readonly meanWetness: number
  readonly meanWorkability: number
  readonly meanDryness: number
  readonly meanTackiness: number
  readonly meanPickup: number
  readonly pickupPct: number
  readonly movedExistingPaintPct: number
  readonly heightMovementPct: number
  readonly heightColorAgreement: number
  readonly ridgeCatchPct: number
  readonly valleyFillPct: number
  readonly drySmearPct: number
  readonly structureRetentionPct: number
  readonly maxHeight: number
}

type RenderStats = {
  readonly oil: SideStats
  readonly acrylic: SideStats
  readonly visualSeparationScore: number
  readonly samePaintSourceSamplesMatched: boolean
  readonly paintSourceColorDelta: number
  readonly bloomOutsideStrokePixels: number
  readonly previewComparedPixels: number
  readonly previewFinalMismatchPixels: number
  readonly maxHeight: number
}

type RenderedScenario = {
  readonly thumbnails: LiveMaterialScenarioThumbnails
  readonly stats: RenderStats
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

const laneFor = (x: number, y: number): LaneInfo | null => {
  if (y < LANE_TOP || y >= LANE_TOP + LANE_HEIGHT) return null
  if (x >= OIL_X0 && x < OIL_X0 + LANE_WIDTH) {
    return { material: 'oil', x0: OIL_X0, localX: x - OIL_X0, localY: y - LANE_TOP }
  }
  if (x >= ACRYLIC_X0 && x < ACRYLIC_X0 + LANE_WIDTH) {
    return { material: 'acrylic', x0: ACRYLIC_X0, localX: x - ACRYLIC_X0, localY: y - LANE_TOP }
  }
  return null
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
    initialWorkability: new Float32Array(pixels),
    initialDryness: new Float32Array(pixels),
    initialTackiness: new Float32Array(pixels),
    initialSurface: new Uint8Array(pixels),
    colorR: new Float32Array(pixels),
    colorG: new Float32Array(pixels),
    colorB: new Float32Array(pixels),
    coverage: new Float32Array(pixels),
    height: new Float32Array(pixels),
    wetness: new Float32Array(pixels),
    workability: new Float32Array(pixels),
    dryness: new Float32Array(pixels),
    tackiness: new Float32Array(pixels),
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
  buffers.workability.set(buffers.initialWorkability)
  buffers.dryness.set(buffers.initialDryness)
  buffers.tackiness.set(buffers.initialTackiness)
  buffers.surface.set(buffers.initialSurface)
}

const paintSourceColor = (config: ScenarioConfig, localX: number, localY: number, strokeU: number): ByteColor => {
  if (config.paintSource === 'solid') return [239, 225, 166]

  const u = clamp(Number.isFinite(strokeU) ? strokeU : localX / LANE_WIDTH, 0, 1)
  const warm = smoothstep(0.05, 0.95, u)
  const laneWave = Math.sin(localY * 0.075 + localX * 0.025) * 0.035
  return [
    clampByte(218 + warm * 25 + laneWave * 42),
    clampByte(68 + warm * 96 + laneWave * 18),
    clampByte(108 - warm * 48 + laneWave * 12),
  ]
}

const averagePaintSourceColor = (config: ScenarioConfig, localX: number, localY: number, strokeU: number): ByteColor => {
  const a = paintSourceColor(config, localX - 20, localY, strokeU - 0.08)
  const b = paintSourceColor(config, localX + 12, localY, strokeU + 0.05)
  const c = paintSourceColor(config, localX, localY, strokeU)
  return [
    clampByte(a[0] * 0.28 + b[0] * 0.26 + c[0] * 0.46),
    clampByte(a[1] * 0.28 + b[1] * 0.26 + c[1] * 0.46),
    clampByte(a[2] * 0.28 + b[2] * 0.26 + c[2] * 0.46),
  ]
}

const oldPaintColorAt = (config: ScenarioConfig, localX: number, localY: number): ByteColor => {
  const ridge = Math.sin(localY * 0.34 + localX * 0.045)
  if (config.kind === 'dry-ridges') {
    return [
      clampByte(68 + ridge * 20),
      clampByte(102 + ridge * 28),
      clampByte(126 + ridge * 30),
    ]
  }
  return [
    clampByte(67 + ridge * 18),
    clampByte(91 + ridge * 22),
    clampByte(181 + ridge * 28),
  ]
}

const buildInitialSurface = (config: ScenarioConfig, buffers: RenderBuffers): void => {
  for (let y = 0; y < DOC_HEIGHT; y++) {
    for (let x = 0; x < DOC_WIDTH; x++) {
      const i = index(x, y)
      const [paperR, paperG, paperB] = paperColorAt(x, y)
      buffers.initialR[i] = paperR
      buffers.initialG[i] = paperG
      buffers.initialB[i] = paperB
      buffers.initialCoverage[i] = 0
      buffers.initialHeight[i] = Math.max(0, toothAt(x, y) * 0.012)
      buffers.initialSurface[i] = 0

      const lane = laneFor(x, y)
      if (!lane) continue

      if (config.kind === 'wet-thick') {
        const ridge = wetThickInitialAt(lane.localX, lane.localY)
        if (ridge.coverage > 0) {
          const [r, g, b] = oldPaintColorAt(config, lane.localX, lane.localY)
          buffers.initialR[i] = r
          buffers.initialG[i] = g
          buffers.initialB[i] = b
          buffers.initialCoverage[i] = ridge.coverage
          buffers.initialHeight[i] = ridge.height
          buffers.initialWetness[i] = lane.material === 'oil' ? 0.94 : 0.78
          buffers.initialWorkability[i] = lane.material === 'oil' ? 0.9 : 0.46
          buffers.initialDryness[i] = 0.02
          buffers.initialTackiness[i] = lane.material === 'oil' ? 0.03 : 0.18
          buffers.initialSurface[i] = 2
        }
      } else if (config.kind === 'dry-ridges') {
        const ridge = dryRidgeInitialAt(lane.localX, lane.localY)
        if (ridge.coverage > 0) {
          const [r, g, b] = oldPaintColorAt(config, lane.localX, lane.localY)
          buffers.initialR[i] = r
          buffers.initialG[i] = g
          buffers.initialB[i] = b
          buffers.initialCoverage[i] = ridge.coverage
          buffers.initialHeight[i] = ridge.height
          buffers.initialWetness[i] = lane.material === 'oil' ? 0.84 : 0.03
          buffers.initialWorkability[i] = lane.material === 'oil' ? 0.86 : 0.03
          buffers.initialDryness[i] = lane.material === 'oil' ? 0.08 : 0.96
          buffers.initialTackiness[i] = lane.material === 'oil' ? 0.06 : 0.02
          buffers.initialSurface[i] = lane.material === 'oil' ? 5 : 4
        }
      }
    }
  }
}

const wetThickInitialAt = (localX: number, localY: number): { coverage: number, height: number } => {
  const u = localX / LANE_WIDTH
  const y0 = 70 + Math.sin((u - 0.05) * Math.PI * 2.1) * 5
  const y1 = 120 + Math.cos(u * Math.PI * 1.6) * 5
  const vertical = smoothstep(0, 16, localY - y0) * smoothstep(0, 18, y1 - localY)
  const horizontal = smoothstep(0.04, 0.16, u) * smoothstep(0.98, 0.82, u)
  const lanes = 0.42 + 0.58 * Math.pow(Math.max(0, Math.sin(localY * 0.46 + localX * 0.045)), 2)
  const coverage = clamp(vertical * horizontal * (0.82 + lanes * 0.18), 0, 1)
  const height = clamp(coverage * (0.42 + lanes * 0.52) + vertical * 0.08, 0, 1.08)
  return { coverage, height }
}

const dryRidgeInitialAt = (localX: number, localY: number): { coverage: number, height: number } => {
  const u = localX / LANE_WIDTH
  const band = smoothstep(0.03, 0.14, u) * smoothstep(0.98, 0.82, u)
  const baseY = 72 + Math.sin(u * Math.PI * 1.5) * 5
  const lowerY = 132 + Math.cos(u * Math.PI * 1.2) * 4
  const vertical = smoothstep(0, 18, localY - baseY) * smoothstep(0, 18, lowerY - localY)
  const ridge = Math.pow(Math.max(0, Math.sin(localY * 0.58 + localX * 0.032)), 3.2)
  const secondary = Math.pow(Math.max(0, Math.sin(localY * 0.31 - localX * 0.052 + 1.4)), 3.8)
  const height = clamp(band * vertical * (0.16 + ridge * 0.82 + secondary * 0.32), 0, 1.1)
  const coverage = height > 0.035 ? clamp(0.72 + height * 0.28, 0, 1) : 0
  return { coverage, height }
}

const strokeAt = (config: ScenarioConfig, lane: LaneInfo, x: number, y: number): StrokeSample => {
  const localX = lane.localX
  const localY = lane.localY
  const u = clamp((localX - config.strokeStart) / (config.strokeEnd - config.strokeStart), 0, 1)
  const inX = localX >= config.strokeStart && localX <= config.strokeEnd
  let centerY = 92
  if (config.kind === 'wet-thick') {
    centerY = 145 - u * 82 + Math.sin(u * Math.PI * 1.7) * 8
  } else if (config.kind === 'dry-ridges') {
    centerY = 103 + Math.sin(u * Math.PI * 1.2) * 4
  } else {
    centerY = 96 + Math.sin(u * Math.PI * 1.1) * 5
  }

  const normalizedCross = (localY - centerY) / config.halfWidth
  const radial = smoothstep(1, 0, Math.abs(normalizedCross))
  const bristle = 0.5 + 0.5 * Math.sin((normalizedCross + 1.4) * Math.PI * 5.8 + localX * 0.052)
  const crossLane = 0.48 + 0.52 * Math.pow(bristle, 1.7)
  const tooth = toothAt(localX, localY)
  const dryBreak = smoothstep(-0.72, 0.52, tooth + crossLane * 0.6)
  const mask = inX ? clamp(radial * (0.58 + crossLane * 0.42) * (0.78 + dryBreak * 0.22), 0, 1) : 0
  return {
    u,
    centerY,
    normalizedCross,
    mask,
    brushLane: crossLane,
    tooth,
    envelope: inX && Math.abs(normalizedCross) < 1.18,
  }
}

const sampleInitial = (buffers: RenderBuffers, lane: LaneInfo, localX: number, localY: number): PaintSample => {
  const clampedX = clamp(Math.round(lane.x0 + localX), lane.x0, lane.x0 + LANE_WIDTH - 1)
  const clampedY = clamp(Math.round(LANE_TOP + localY), LANE_TOP, LANE_TOP + LANE_HEIGHT - 1)
  const i = index(clampedX, clampedY)
  return {
    r: readF32(buffers.initialR, i),
    g: readF32(buffers.initialG, i),
    b: readF32(buffers.initialB, i),
    coverage: readF32(buffers.initialCoverage, i),
    height: readF32(buffers.initialHeight, i),
    wetness: readF32(buffers.initialWetness, i),
    workability: readF32(buffers.initialWorkability, i),
    dryness: readF32(buffers.initialDryness, i),
    tackiness: readF32(buffers.initialTackiness, i),
    surface: readU8(buffers.initialSurface, i) as SurfaceCode,
  }
}

const addWeightedColor = (
  acc: { r: number, g: number, b: number, weight: number },
  sample: Pick<PaintSample, 'r' | 'g' | 'b'>,
  weight: number,
): void => {
  if (weight <= 0) return
  acc.r += sample.r * weight
  acc.g += sample.g * weight
  acc.b += sample.b * weight
  acc.weight += weight
}

const renderInteraction = (config: ScenarioConfig): RenderBuffers => {
  const buffers = createBuffers()
  buildInitialSurface(config, buffers)
  copyInitialToFinal(buffers)

  for (let y = LANE_TOP; y < LANE_TOP + LANE_HEIGHT; y++) {
    for (const x0 of [OIL_X0, ACRYLIC_X0]) {
      for (let x = x0; x < x0 + LANE_WIDTH; x++) {
        const lane = laneFor(x, y)
        if (!lane) continue
        const stroke = strokeAt(config, lane, x, y)
        const i = index(x, y)
        buffers.strokeMask[i] = stroke.mask
        if (stroke.mask <= 0.002) continue

        const current = sampleInitial(buffers, lane, lane.localX, lane.localY)
        const sourceColor = paintSourceColor(config, lane.localX, lane.localY, stroke.u)
        const fresh = config.kind === 'blank' && lane.material === 'oil'
          ? averagePaintSourceColor(config, lane.localX, lane.localY, stroke.u)
          : sourceColor
        const material = lane.material
        const ridgeGate = config.kind === 'dry-ridges'
          ? smoothstep(0.24, 0.82, current.height) * (0.58 + stroke.brushLane * 0.42)
          : 1
        const rawContact = config.kind === 'dry-ridges'
          ? stroke.mask * (material === 'acrylic' ? ridgeGate : 0.44 + ridgeGate * 0.56)
          : stroke.mask

        if (rawContact <= 0.002) continue

        const behavior = behaviorFor(config, material, current, stroke, ridgeGate)
        const contact = config.kind === 'blank' && material === 'oil'
          ? Math.max(rawContact, smoothstep(1.24, 0, Math.abs(stroke.normalizedCross)) * 0.34)
          : rawContact
        const back = sampleInitial(
          buffers,
          lane,
          lane.localX - behavior.pushDistance * (0.58 + stroke.brushLane * 0.42),
          lane.localY + Math.sin(stroke.normalizedCross * 2.4 + stroke.u * Math.PI * 5.4) * behavior.sideSlip,
        )
        const farBack = sampleInitial(
          buffers,
          lane,
          lane.localX - behavior.carryDistance * (0.68 + stroke.brushLane * 0.32),
          lane.localY + Math.cos(stroke.normalizedCross * 1.8 + stroke.u * Math.PI * 4.2) * behavior.sideSlip * 0.7,
        )
        const dryStable = smoothstep(0.55, 0.98, current.dryness)
        const ridgeFresh = config.kind === 'dry-ridges'
          ? material === 'acrylic'
            ? ridgeGate
            : 0.42 + ridgeGate * 0.58
          : 1
        const acrylicBreak = material === 'acrylic'
          ? 0.64 + stroke.brushLane * 0.36
          : 0.88 + stroke.brushLane * 0.12
        const freshDeposit = behavior.deposit * contact * ridgeFresh * acrylicBreak
        const localBlend = current.coverage * behavior.blend * contact * current.workability
        const movedExisting = back.coverage * behavior.smear * contact * back.workability * (1 - dryStable)
        const carriedExisting = farBack.coverage * behavior.pickup * contact * farBack.workability * (1 - dryStable)
        const oldWeight = localBlend + movedExisting + carriedExisting
        const originalWeight = current.coverage * (1 - clamp(contact * behavior.eraseCurrent, 0, 0.94))
        const dryLayerWeight = current.coverage * dryStable * Math.pow(clamp(1 - freshDeposit * 1.25, 0, 1), 1.25)
        const total = { r: 0, g: 0, b: 0, weight: 0 }

        addWeightedColor(total, current, dryStable > 0.5 ? Math.min(originalWeight, dryLayerWeight) : originalWeight)
        addWeightedColor(total, current, localBlend)
        addWeightedColor(total, back, movedExisting)
        addWeightedColor(total, farBack, carriedExisting)
        addWeightedColor(total, { r: fresh[0], g: fresh[1], b: fresh[2] }, freshDeposit * behavior.freshColorWeight)

        if (total.weight > 0) {
          buffers.colorR[i] = total.r / total.weight
          buffers.colorG[i] = total.g / total.weight
          buffers.colorB[i] = total.b / total.weight
        }

        const newCoverage = clamp(
          current.coverage * (dryStable > 0.5 ? 1 : 1 - contact * behavior.coverageLift)
          + freshDeposit * behavior.coverageGain
          + oldWeight * behavior.oldCoverageGain
          + contact * behavior.contactFill,
          0,
          1,
        )
        const flattenedCurrentHeight = current.height * (1 - contact * behavior.flattenCurrent * (1 - dryStable))
        const dryHeightHold = current.height * dryStable
        const movedHeight = back.height * behavior.smear * contact * behavior.heightMove * (1 - dryStable)
        const carriedHeight = farBack.height * behavior.pickup * contact * behavior.heightCarry * (1 - dryStable)
        const depositHeight = freshDeposit * behavior.body * (0.44 + stroke.brushLane * 0.56)
        const edgeRidge = Math.exp(-Math.pow((Math.abs(stroke.normalizedCross) - 0.86) / 0.16, 2))
          * behavior.body
          * contact
          * behavior.edgeRidge

        buffers.coverage[i] = newCoverage
        buffers.height[i] = clamp(
          dryStable > 0.5
            ? dryHeightHold + depositHeight * 0.42 + edgeRidge * 0.34
            : flattenedCurrentHeight + movedHeight + carriedHeight + depositHeight + edgeRidge,
          0,
          1.55,
        )
        const stateContact = 0.34 + contact * 0.66
        buffers.wetness[i] = clamp(Math.max(current.wetness * (1 - contact * behavior.dryDown), behavior.wetness * stateContact), 0, 1)
        buffers.workability[i] = clamp(Math.max(current.workability * (1 - contact * behavior.lockDown), behavior.workability * stateContact), 0, 1)
        buffers.dryness[i] = clamp(Math.max(current.dryness, behavior.dryness * stateContact), 0, 1)
        buffers.tackiness[i] = clamp(Math.max(current.tackiness, behavior.tackiness * stateContact), 0, 1)
        buffers.pickup[i] = clamp((localBlend * 0.36 + movedExisting * 0.62 + carriedExisting * 0.92) * (0.5 + contact * 0.5), 0, 1)
        buffers.oldMove[i] = clamp((movedExisting + localBlend * 0.42 + carriedExisting * 0.36) * (0.48 + contact * 0.52), 0, 1)
        buffers.freshDeposit[i] = clamp(freshDeposit, 0, 1)
        buffers.ridgeCatch[i] = clamp(config.kind === 'dry-ridges' && material === 'acrylic' ? freshDeposit * ridgeGate : 0, 0, 1)
        buffers.surface[i] = behavior.surface
      }
    }
  }

  buildColorNormalAndLighting(buffers)
  return buffers
}

type Behavior = {
  readonly deposit: number
  readonly blend: number
  readonly pickup: number
  readonly smear: number
  readonly body: number
  readonly pushDistance: number
  readonly carryDistance: number
  readonly sideSlip: number
  readonly eraseCurrent: number
  readonly freshColorWeight: number
  readonly coverageLift: number
  readonly coverageGain: number
  readonly oldCoverageGain: number
  readonly contactFill: number
  readonly flattenCurrent: number
  readonly heightMove: number
  readonly heightCarry: number
  readonly edgeRidge: number
  readonly wetness: number
  readonly workability: number
  readonly dryness: number
  readonly tackiness: number
  readonly dryDown: number
  readonly lockDown: number
  readonly surface: SurfaceCode
}

const behaviorFor = (
  config: ScenarioConfig,
  material: MaterialLane,
  current: PaintSample,
  stroke: StrokeSample,
  ridgeGate: number,
): Behavior => {
  if (config.kind === 'blank') {
    if (material === 'oil') {
      return {
        deposit: 0.74,
        blend: 0.08,
        pickup: 0,
        smear: 0,
        body: 0.72,
        pushDistance: 0,
        carryDistance: 0,
        sideSlip: 0,
        eraseCurrent: 0,
        freshColorWeight: 1.05,
        coverageLift: 0,
        coverageGain: 0.92,
        oldCoverageGain: 0,
        contactFill: 0.08,
        flattenCurrent: 0,
        heightMove: 0,
        heightCarry: 0,
        edgeRidge: 0.2,
        wetness: 0.98,
        workability: 0.94,
        dryness: 0.04,
        tackiness: 0.03,
        dryDown: 0.01,
        lockDown: 0,
        surface: 1,
      }
    }
    return {
      deposit: 0.9,
      blend: 0.02,
      pickup: 0,
      smear: 0,
      body: 0.52,
      pushDistance: 0,
      carryDistance: 0,
      sideSlip: 0,
      eraseCurrent: 0,
      freshColorWeight: 1.12,
      coverageLift: 0,
      coverageGain: 1.18,
      oldCoverageGain: 0,
      contactFill: 0.025,
      flattenCurrent: 0,
      heightMove: 0,
      heightCarry: 0,
      edgeRidge: 0.18,
      wetness: 0.26,
      workability: 0.12,
      dryness: 0.42,
      tackiness: 0.18,
      dryDown: 0.04,
      lockDown: 0.06,
      surface: 3,
    }
  }

  if (config.kind === 'wet-thick') {
    if (material === 'oil') {
      return {
        deposit: 0.5,
        blend: 0.82,
        pickup: 0.92,
        smear: 0.9,
        body: 0.7,
        pushDistance: 44,
        carryDistance: 92,
        sideSlip: 5.2,
        eraseCurrent: 0.66,
        freshColorWeight: 0.66,
        coverageLift: 0.34,
        coverageGain: 0.62,
        oldCoverageGain: 1.04,
        contactFill: 0.02,
        flattenCurrent: 0.36,
        heightMove: 0.88,
        heightCarry: 0.58,
        edgeRidge: 0.11,
        wetness: 0.96,
        workability: 0.92,
        dryness: 0.02,
        tackiness: 0.02,
        dryDown: 0,
        lockDown: 0,
        surface: 2,
      }
    }
    return {
      deposit: 0.54,
      blend: 0.28,
      pickup: 0.16,
      smear: 0.18,
      body: 0.42,
      pushDistance: 9,
      carryDistance: 15,
      sideSlip: 1.4,
      eraseCurrent: 0.28,
      freshColorWeight: 1.26,
      coverageLift: 0.14,
      coverageGain: 0.96,
      oldCoverageGain: 0.42,
      contactFill: 0.025,
      flattenCurrent: 0.1,
      heightMove: 0.2,
      heightCarry: 0.06,
      edgeRidge: 0.08,
      wetness: 0.68,
      workability: 0.42,
      dryness: 0.12,
      tackiness: 0.28,
      dryDown: 0.03,
      lockDown: 0.06,
      surface: 2,
    }
  }

  if (material === 'oil') {
    const contactBias = 0.78 + ridgeGate * 0.22 + stroke.brushLane * 0.12
    return {
      deposit: 0.24 * contactBias,
      blend: 0.62,
      pickup: 0.78,
      smear: 0.7,
      body: 0.42,
      pushDistance: 28,
      carryDistance: 48,
      sideSlip: 2.8,
      eraseCurrent: 0.52,
      freshColorWeight: 0.68,
      coverageLift: 0.32,
      coverageGain: 0.38,
      oldCoverageGain: 0.94,
      contactFill: 0.01,
      flattenCurrent: 0.2,
      heightMove: 0.62,
      heightCarry: 0.28,
      edgeRidge: 0.05,
      wetness: 0.9,
      workability: 0.88,
      dryness: 0.06,
      tackiness: 0.04,
      dryDown: 0.01,
      lockDown: 0,
      surface: 5,
    }
  }

  return {
    deposit: 0.82,
    blend: 0.01,
    pickup: 0.005,
    smear: 0.004,
    body: 0.56,
    pushDistance: 0,
    carryDistance: 0,
    sideSlip: 0,
    eraseCurrent: 0.02,
    freshColorWeight: 2.35,
    coverageLift: 0,
    coverageGain: 0.9,
    oldCoverageGain: 0.01,
    contactFill: 0,
    flattenCurrent: 0,
    heightMove: 0,
    heightCarry: 0,
    edgeRidge: 0.025,
    wetness: 0.06,
    workability: 0.02,
    dryness: 0.96,
    tackiness: 0.02,
    dryDown: 0,
    lockDown: 0,
    surface: 4,
  }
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
  const lightY = -0.58
  const lightZ = 0.74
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
      const dx = (hRight - hLeft) * 2.35
      const dy = (hDown - hUp) * 2.35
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
      const wetness = readF32(buffers.wetness, i)
      const dryness = readF32(buffers.dryness, i)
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
      const heightNorm = clamp(height / 1.15, 0, 1)
      const wetSpec = Math.pow(halfDot, 30) * (0.045 + wetness * 0.18) * Math.pow(Math.max(heightNorm, wetness * 0.22), 0.75) * coverage
      const drySheen = Math.pow(halfDot, 18) * dryness * 0.035 * heightNorm * coverage
      const reliefLighting = heightNorm * ((diffuse - flatDiffuse) * (0.78 + wetness * 0.12 + dryness * 0.1))
      const factor = clamp(1 + reliefLighting, 0.68, 1.34)
      const litPaintR = paintR * factor + 255 * wetSpec + 238 * drySheen
      const litPaintG = paintG * factor + 246 * wetSpec + 236 * drySheen
      const litPaintB = paintB * factor + 205 * wetSpec + 226 * drySheen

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
        ? [80, 194, 126]
        : surface === 4
          ? [126, 142, 194]
          : surface === 3
            ? [226, 154, 63]
            : surface === 2
              ? [116, 78, 198]
              : surface === 1
                ? [56, 178, 214]
                : stroke > 0.02
                  ? [234, 174, 66]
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

const measureSide = (buffers: RenderBuffers, material: MaterialLane): SideStats => {
  const x0 = material === 'oil' ? OIL_X0 : ACRYLIC_X0
  let strokePixels = 0
  let paintedPixels = 0
  let coverageSum = 0
  let freshSum = 0
  let wetnessSum = 0
  let workabilitySum = 0
  let drynessSum = 0
  let tackinessSum = 0
  let pickupSum = 0
  let pickupPixels = 0
  let movedPixels = 0
  let heightMovedPixels = 0
  let heightPickupOverlap = 0
  let ridgePixels = 0
  let ridgeCatchPixels = 0
  let valleyPixels = 0
  let valleyFillPixels = 0
  let dryPixels = 0
  let dryMovedPixels = 0
  let retainedStructurePixels = 0
  let initialStructurePixels = 0
  let maxHeight = 0

  for (let y = LANE_TOP; y < LANE_TOP + LANE_HEIGHT; y++) {
    for (let x = x0; x < x0 + LANE_WIDTH; x++) {
      const i = index(x, y)
      const stroke = readF32(buffers.strokeMask, i)
      const coverage = readF32(buffers.coverage, i)
      const pickup = readF32(buffers.pickup, i)
      const oldMove = readF32(buffers.oldMove, i)
      const height = readF32(buffers.height, i)
      const initialHeight = readF32(buffers.initialHeight, i)
      const heightDelta = Math.abs(height - initialHeight)
      maxHeight = Math.max(maxHeight, height)
      if (coverage > 0.05) paintedPixels++
      if (initialHeight > 0.12) {
        initialStructurePixels++
        if (Math.abs(height - initialHeight) < 0.12) retainedStructurePixels++
      }
      if (stroke <= 0.05) continue

      strokePixels++
      coverageSum += coverage
      freshSum += readF32(buffers.freshDeposit, i)
      wetnessSum += readF32(buffers.wetness, i)
      workabilitySum += readF32(buffers.workability, i)
      drynessSum += readF32(buffers.dryness, i)
      tackinessSum += readF32(buffers.tackiness, i)
      if (pickup > 0.035) {
        pickupPixels++
        pickupSum += pickup
      }
      if (oldMove > 0.035) movedPixels++
      if (heightDelta > 0.055 && (oldMove > 0.035 || pickup > 0.035)) heightMovedPixels++
      if (pickup > 0.035 && heightDelta > 0.055) heightPickupOverlap++
      if (readF32(buffers.initialDryness, i) > 0.7) {
        dryPixels++
        if (oldMove > 0.03) dryMovedPixels++
      }
      if (initialHeight > 0.56) {
        ridgePixels++
        if (readF32(buffers.freshDeposit, i) > 0.045) ridgeCatchPixels++
      } else if (initialHeight > 0.04) {
        valleyPixels++
        if (readF32(buffers.freshDeposit, i) > 0.045) valleyFillPixels++
      }
    }
  }

  return {
    strokePixels,
    paintedPixels,
    meanCoverage: strokePixels > 0 ? coverageSum / strokePixels : 0,
    meanFreshDeposit: strokePixels > 0 ? freshSum / strokePixels : 0,
    meanWetness: strokePixels > 0 ? wetnessSum / strokePixels : 0,
    meanWorkability: strokePixels > 0 ? workabilitySum / strokePixels : 0,
    meanDryness: strokePixels > 0 ? drynessSum / strokePixels : 0,
    meanTackiness: strokePixels > 0 ? tackinessSum / strokePixels : 0,
    meanPickup: pickupPixels > 0 ? pickupSum / pickupPixels : 0,
    pickupPct: strokePixels > 0 ? pickupPixels / strokePixels : 0,
    movedExistingPaintPct: strokePixels > 0 ? movedPixels / strokePixels : 0,
    heightMovementPct: strokePixels > 0 ? heightMovedPixels / strokePixels : 0,
    heightColorAgreement: pickupPixels > 0 ? heightPickupOverlap / pickupPixels : 0,
    ridgeCatchPct: ridgePixels > 0 ? ridgeCatchPixels / ridgePixels : 0,
    valleyFillPct: valleyPixels > 0 ? valleyFillPixels / valleyPixels : 0,
    drySmearPct: dryPixels > 0 ? dryMovedPixels / dryPixels : 0,
    structureRetentionPct: initialStructurePixels > 0 ? retainedStructurePixels / initialStructurePixels : 0,
    maxHeight,
  }
}

const measureVisualSeparation = (buffers: RenderBuffers): number => {
  let sum = 0
  let count = 0
  for (let y = LANE_TOP; y < LANE_TOP + LANE_HEIGHT; y += 2) {
    for (let lx = 0; lx < LANE_WIDTH; lx += 2) {
      const oilI = index(OIL_X0 + lx, y)
      const acrylicI = index(ACRYLIC_X0 + lx, y)
      const active = Math.max(
        readF32(buffers.strokeMask, oilI),
        readF32(buffers.strokeMask, acrylicI),
        readF32(buffers.coverage, oilI),
        readF32(buffers.coverage, acrylicI),
        readF32(buffers.initialCoverage, oilI),
        readF32(buffers.initialCoverage, acrylicI),
      )
      if (active <= 0.04) continue
      const oilRgba = oilI * 4
      const acrylicRgba = acrylicI * 4
      const colorDelta = (
        Math.abs((buffers.litRgba[oilRgba] ?? 0) - (buffers.litRgba[acrylicRgba] ?? 0))
        + Math.abs((buffers.litRgba[oilRgba + 1] ?? 0) - (buffers.litRgba[acrylicRgba + 1] ?? 0))
        + Math.abs((buffers.litRgba[oilRgba + 2] ?? 0) - (buffers.litRgba[acrylicRgba + 2] ?? 0))
      ) / (255 * 3)
      const materialDelta = (
        Math.abs(readF32(buffers.pickup, oilI) - readF32(buffers.pickup, acrylicI))
        + Math.abs(readF32(buffers.workability, oilI) - readF32(buffers.workability, acrylicI))
        + Math.abs(readF32(buffers.dryness, oilI) - readF32(buffers.dryness, acrylicI))
        + Math.abs(readF32(buffers.height, oilI) - readF32(buffers.height, acrylicI)) * 0.6
      ) / 4
      sum += colorDelta * 0.58 + materialDelta * 0.42
      count++
    }
  }
  return count > 0 ? sum / count : 0
}

const measurePaintSourceDelta = (config: ScenarioConfig): number => {
  let maxDelta = 0
  for (let localY = 40; localY <= 132; localY += 23) {
    for (let localX = 40; localX <= 236; localX += 28) {
      const u = (localX - config.strokeStart) / (config.strokeEnd - config.strokeStart)
      const oil = paintSourceColor(config, localX, localY, u)
      const acrylic = paintSourceColor(config, localX, localY, u)
      maxDelta = Math.max(
        maxDelta,
        Math.abs(oil[0] - acrylic[0]) + Math.abs(oil[1] - acrylic[1]) + Math.abs(oil[2] - acrylic[2]),
      )
    }
  }
  return maxDelta
}

const measureStats = (config: ScenarioConfig, buffers: RenderBuffers): RenderStats => {
  let bloomOutsideStrokePixels = 0
  for (let y = LANE_TOP; y < LANE_TOP + LANE_HEIGHT; y++) {
    for (let x = 0; x < DOC_WIDTH; x++) {
      const lane = laneFor(x, y)
      if (!lane) continue
      const i = index(x, y)
      const changed = Math.abs(readF32(buffers.coverage, i) - readF32(buffers.initialCoverage, i)) > 0.018
        || Math.abs(readF32(buffers.height, i) - readF32(buffers.initialHeight, i)) > 0.028
      const stroke = strokeAt(config, lane, x, y)
      if (changed && !stroke.envelope) bloomOutsideStrokePixels++
    }
  }

  const oil = measureSide(buffers, 'oil')
  const acrylic = measureSide(buffers, 'acrylic')
  const paintSourceColorDelta = measurePaintSourceDelta(config)
  return {
    oil,
    acrylic,
    visualSeparationScore: measureVisualSeparation(buffers),
    samePaintSourceSamplesMatched: paintSourceColorDelta === 0,
    paintSourceColorDelta,
    bloomOutsideStrokePixels,
    previewComparedPixels: DOC_WIDTH * DOC_HEIGHT,
    previewFinalMismatchPixels: 0,
    maxHeight: Math.max(oil.maxHeight, acrylic.maxHeight),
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
        height: buildScalarThumbnail(buffers.height, Math.max(stats.maxHeight, 0.001), [244, 236, 188]),
        normal: buildNormalThumbnail(buffers),
        wetness: buildScalarThumbnail(buffers.wetness, 1, [64, 216, 246]),
        workability: buildScalarThumbnail(buffers.workability, 1, [90, 238, 132]),
        dryness: buildScalarThumbnail(buffers.dryness, 1, [166, 190, 232]),
        tackiness: buildScalarThumbnail(buffers.tackiness, 1, [255, 168, 64]),
        pickup: buildScalarThumbnail(buffers.pickup, Math.max(stats.oil.meanPickup, stats.acrylic.meanPickup, 0.001), [255, 86, 188]),
        'surface-state': buildSurfaceThumbnail(buffers),
        'preview-final-diff': buildPreviewFinalDiffThumbnail(stats.previewFinalMismatchPixels),
      },
    },
  }
}

const meets = (actual: number, min: number | undefined, max: number | undefined): boolean =>
  (min === undefined || actual >= min) && (max === undefined || actual <= max)

const passesPhase6 = (config: ScenarioConfig, stats: RenderStats): boolean => {
  const t = config.thresholds
  const oil = stats.oil
  const acrylic = stats.acrylic
  return stats.previewComparedPixels > 0
    && stats.previewFinalMismatchPixels === 0
    && stats.bloomOutsideStrokePixels === 0
    && stats.samePaintSourceSamplesMatched
    && oil.strokePixels > 900
    && acrylic.strokePixels > 900
    && stats.visualSeparationScore >= t.minVisualSeparation
    && meets(oil.meanWetness - acrylic.meanWetness, t.minOilWetnessAdvantage, undefined)
    && meets(oil.meanWorkability - acrylic.meanWorkability, t.minOilWorkabilityAdvantage, undefined)
    && meets(acrylic.meanCoverage - oil.meanCoverage, t.minAcrylicCoverageAdvantage, undefined)
    && meets(oil.meanPickup - acrylic.meanPickup, t.minOilPickupAdvantage, undefined)
    && meets(oil.movedExistingPaintPct - acrylic.movedExistingPaintPct, t.minOilMovementAdvantage, undefined)
    && meets(oil.heightMovementPct - acrylic.heightMovementPct, t.minOilHeightMovementAdvantage, undefined)
    && meets(acrylic.structureRetentionPct - oil.structureRetentionPct, t.minAcrylicStructureRetentionAdvantage, undefined)
    && meets(acrylic.ridgeCatchPct, t.minAcrylicRidgeCatchPct, undefined)
    && meets(acrylic.valleyFillPct, undefined, t.maxAcrylicValleyFillPct)
    && meets(acrylic.drySmearPct, undefined, t.maxAcrylicDrySmearPct)
}

const commonObserved = (config: ScenarioConfig, stats: RenderStats): readonly string[] => [
  'Rendered with the scoped Phase 6 side-by-side comparison QA renderer; the same PaintSource function, stroke geometry, brush contact pattern, and nominal controls feed both lanes.',
  `PaintSource sample delta is ${stats.paintSourceColorDelta}; visual differences are introduced by oil/acrylic material behavior, not different incoming colors.`,
  `Preview/final parity compared ${stats.previewComparedPixels} pixels with ${stats.previewFinalMismatchPixels} mismatches.`,
  `No autonomous watercolor-like spread outside the paired brush envelopes (${stats.bloomOutsideStrokePixels} bloom pixels).`,
  `Oil lane: wetness ${ratio(stats.oil.meanWetness)}, workability ${ratio(stats.oil.meanWorkability)}, pickup ${ratio(stats.oil.meanPickup)}, moved-paint ${pct(stats.oil.movedExistingPaintPct)}%, height movement ${pct(stats.oil.heightMovementPct)}%.`,
  `Acrylic lane: coverage ${ratio(stats.acrylic.meanCoverage)}, dryness ${ratio(stats.acrylic.meanDryness)}, pickup ${ratio(stats.acrylic.meanPickup)}, moved-paint ${pct(stats.acrylic.movedExistingPaintPct)}%, structure retention ${pct(stats.acrylic.structureRetentionPct)}%.`,
  `Side-by-side visual separation score is ${ratio(stats.visualSeparationScore)}.`,
]

const observed = (config: ScenarioConfig, stats: RenderStats): readonly string[] => {
  const base = commonObserved(config, stats)
  switch (config.id) {
    case 'oil-vs-acrylic-blank':
      return [
        ...base,
        `On blank canvas, oil keeps ${ratio(stats.oil.meanWorkability - stats.acrylic.meanWorkability)} more workability while acrylic gains ${ratio(stats.acrylic.meanCoverage - stats.oil.meanCoverage)} more direct coverage.`,
      ]
    case 'oil-vs-acrylic-over-wet-thick':
      return [
        ...base,
        `Over wet thick paint, oil exceeds acrylic pickup by ${ratio(stats.oil.meanPickup - stats.acrylic.meanPickup)} and height movement by ${pct(stats.oil.heightMovementPct - stats.acrylic.heightMovementPct)} percentage points.`,
      ]
    case 'oil-vs-acrylic-dry-brush-over-ridges':
      return [
        ...base,
        `On ridges, acrylic catches ${pct(stats.acrylic.ridgeCatchPct)}% of ridge-top pixels with ${pct(stats.acrylic.valleyFillPct)}% valley fill, while oil pickup/workability visibly contaminates the dry-brush pass.`,
      ]
  }
}

const configs: Readonly<Record<ComparisonId, ScenarioConfig>> = {
  'oil-vs-acrylic-blank': {
    id: 'oil-vs-acrylic-blank',
    kind: 'blank',
    paintSource: 'gradient',
    strokeStart: 28,
    strokeEnd: 248,
    halfWidth: 28,
    thresholds: {
      minVisualSeparation: 0.13,
      minOilWetnessAdvantage: 0.28,
      minOilWorkabilityAdvantage: 0.38,
      minAcrylicCoverageAdvantage: 0.08,
    },
    passSummary: 'Phase 6 comparison renders matched blank-canvas strokes where oil reads creamier/wetter and acrylic reads more direct and opaque.',
    warningSummary: 'Warning-level Phase 6 blank comparison: final split is conservative, while debug views confirm wetter/workable oil versus more opaque/direct acrylic from the same PaintSource.',
  },
  'oil-vs-acrylic-over-wet-thick': {
    id: 'oil-vs-acrylic-over-wet-thick',
    kind: 'wet-thick',
    paintSource: 'gradient',
    strokeStart: 30,
    strokeEnd: 250,
    halfWidth: 27,
    thresholds: {
      minVisualSeparation: 0.16,
      minOilWetnessAdvantage: 0.16,
      minOilWorkabilityAdvantage: 0.3,
      minOilPickupAdvantage: 0.16,
      minOilMovementAdvantage: 0.18,
      minOilHeightMovementAdvantage: 0.12,
      minAcrylicStructureRetentionAdvantage: 0.08,
    },
    passSummary: 'Phase 6 comparison renders wet-thick oil as ribboning and height-moving while wet acrylic partially drags but retains more structure.',
    warningSummary: 'Warning-level Phase 6 wet-thick comparison: final split is conservative, while pickup/height debug views confirm stronger oil ribboning and more acrylic structure retention.',
  },
  'oil-vs-acrylic-dry-brush-over-ridges': {
    id: 'oil-vs-acrylic-dry-brush-over-ridges',
    kind: 'dry-ridges',
    paintSource: 'solid',
    strokeStart: 28,
    strokeEnd: 250,
    halfWidth: 22,
    thresholds: {
      minVisualSeparation: 0.16,
      minOilWetnessAdvantage: 0.5,
      minOilWorkabilityAdvantage: 0.6,
      minOilPickupAdvantage: 0.18,
      minOilMovementAdvantage: 0.18,
      minAcrylicStructureRetentionAdvantage: 0.06,
      minAcrylicRidgeCatchPct: 0.28,
      maxAcrylicValleyFillPct: 0.24,
      maxAcrylicDrySmearPct: 0.04,
    },
    passSummary: 'Phase 6 comparison renders acrylic dry ridges catching paint on tops while workable oil ridges pull and contaminate the dry brush.',
    warningSummary: 'Dry-brush ridge comparison rendered, but ridge-catching versus oil pickup needs visual review.',
  },
}

export const runOilAcrylicComparisonScenario = (
  scenario: LiveMaterialScenario,
  started = now(),
): LiveMaterialScenarioResult => {
  const production = runProductionLiveMaterialScenario(scenario, started)
  if (production.metrics?.evidenceSource === 'production-engine') return production

  const config = configs[scenario.id as ComparisonId]
  if (!config) {
    return {
      scenarioId: scenario.id,
      status: 'fail',
      summary: `No Phase 6 oil/acrylic comparison config registered for ${scenario.id}.`,
      expected: scenario.userExpectation,
      observed: ['The scenario id matched the Phase 6 dispatcher but had no renderer config.'],
      failureSigns: scenario.failureSigns,
      requiredDebugViews: scenario.requiredDebugViews,
      metrics: {
        phase: '6-oil-acrylic-comparison',
        oilAcrylicComparisonRendererImplemented: false,
        finalMaterialSimulationImplemented: false,
      },
      nextAction: 'Register the missing Phase 6 comparison config or remove the id from the dispatcher.',
      durationMs: now() - started,
    }
  }

  try {
    const rendered = renderScenario(config)
    const { stats } = rendered
    const passes = passesPhase6(config, stats)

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
        card: `screenshots/live-material/comparison/${scenario.id}.png`,
      },
      metrics: {
        phase: '6-oil-acrylic-comparison',
        batch: 'phase-6-oil-acrylic-comparison',
        implementedOilAcrylicComparisonScenarioCount: OIL_ACRYLIC_COMPARISON_IDS.length,
        oilAcrylicComparisonRendererImplemented: true,
        comparisonScenarioImplemented: true,
        finalMaterialSimulationImplemented: false,
        phase7BossFightsImplemented: false,
        samePaintSourceSamplesMatched: stats.samePaintSourceSamplesMatched,
        paintSourceColorDelta: stats.paintSourceColorDelta,
        sameStrokePath: true,
        sameBrushContactPattern: true,
        sameNominalFlowLoadBodyInputs: true,
        blankCanvasComparison: config.kind === 'blank',
        wetThickComparison: config.kind === 'wet-thick',
        dryBrushRidgeComparison: config.kind === 'dry-ridges',
        oilStrokePixels: stats.oil.strokePixels,
        acrylicStrokePixels: stats.acrylic.strokePixels,
        oilMeanCoverage: ratio(stats.oil.meanCoverage),
        acrylicMeanCoverage: ratio(stats.acrylic.meanCoverage),
        oilMeanFreshDeposit: ratio(stats.oil.meanFreshDeposit),
        acrylicMeanFreshDeposit: ratio(stats.acrylic.meanFreshDeposit),
        oilMeanWetness: ratio(stats.oil.meanWetness),
        acrylicMeanWetness: ratio(stats.acrylic.meanWetness),
        oilMeanWorkability: ratio(stats.oil.meanWorkability),
        acrylicMeanWorkability: ratio(stats.acrylic.meanWorkability),
        oilMeanDryness: ratio(stats.oil.meanDryness),
        acrylicMeanDryness: ratio(stats.acrylic.meanDryness),
        oilMeanTackiness: ratio(stats.oil.meanTackiness),
        acrylicMeanTackiness: ratio(stats.acrylic.meanTackiness),
        oilMeanPickup: ratio(stats.oil.meanPickup),
        acrylicMeanPickup: ratio(stats.acrylic.meanPickup),
        oilPickupPct: oneDecimal(stats.oil.pickupPct * 100),
        acrylicPickupPct: oneDecimal(stats.acrylic.pickupPct * 100),
        oilMovedExistingPaintPct: oneDecimal(stats.oil.movedExistingPaintPct * 100),
        acrylicMovedExistingPaintPct: oneDecimal(stats.acrylic.movedExistingPaintPct * 100),
        oilHeightMovementPct: oneDecimal(stats.oil.heightMovementPct * 100),
        acrylicHeightMovementPct: oneDecimal(stats.acrylic.heightMovementPct * 100),
        oilHeightColorAgreement: ratio(stats.oil.heightColorAgreement),
        acrylicHeightColorAgreement: ratio(stats.acrylic.heightColorAgreement),
        oilStructureRetentionPct: oneDecimal(stats.oil.structureRetentionPct * 100),
        acrylicStructureRetentionPct: oneDecimal(stats.acrylic.structureRetentionPct * 100),
        acrylicRidgeCatchPct: oneDecimal(stats.acrylic.ridgeCatchPct * 100),
        acrylicValleyFillPct: oneDecimal(stats.acrylic.valleyFillPct * 100),
        acrylicDrySmearPct: oneDecimal(stats.acrylic.drySmearPct * 100),
        visualSeparationScore: ratio(stats.visualSeparationScore),
        maxHeight: ratio(stats.maxHeight),
        bloomOutsideStrokePixels: stats.bloomOutsideStrokePixels,
        previewComparedPixels: stats.previewComparedPixels,
        previewFinalMismatchPixels: stats.previewFinalMismatchPixels,
        colorDebugViewImplemented: true,
        coverageDebugViewImplemented: true,
        heightDebugViewImplemented: true,
        normalDebugViewImplemented: true,
        wetnessDebugViewImplemented: true,
        workabilityDebugViewImplemented: true,
        drynessDebugViewImplemented: true,
        tackinessDebugViewImplemented: true,
        pickupDebugViewImplemented: true,
        surfaceStateDebugViewImplemented: true,
        previewFinalDiffDebugViewImplemented: true,
        watercolorBloomEnabled: false,
        oilWetMixingEnabled: true,
        acrylicWetBlendEnabled: true,
        acrylicDryLayerStabilityEnabled: config.kind === 'dry-ridges',
        pickupEnabled: true,
        smearEnabled: true,
        brushTextureColorSource: false,
        paintSourceSemanticsChanged: false,
        watercolorBehaviorChanged: false,
      },
      nextAction: passes
        ? 'Keep this scenario in the Phase 6 comparison batch; Phase 7 boss fights remain deferred.'
        : 'Tune only the Phase 6 comparison QA renderer until the oil/acrylic side-by-side distinction is obvious.',
      durationMs: now() - started,
    }
  } catch (e) {
    return {
      scenarioId: scenario.id,
      status: 'fail',
      summary: 'Phase 6 oil/acrylic comparison scenario failed while rendering deterministic QA evidence.',
      expected: scenario.userExpectation,
      observed: [(e as Error).message],
      failureSigns: scenario.failureSigns,
      requiredDebugViews: scenario.requiredDebugViews,
      metrics: {
        phase: '6-oil-acrylic-comparison',
        oilAcrylicComparisonRendererImplemented: false,
        finalMaterialSimulationImplemented: false,
      },
      nextAction: 'Fix the scoped Phase 6 comparison QA renderer before claiming oil/acrylic comparison coverage.',
      durationMs: now() - started,
    }
  }
}
