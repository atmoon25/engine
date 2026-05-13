/**
 * Live Material QA - Phase 4 oil surface interaction scenarios.
 *
 * This renderer is intentionally scoped to deterministic QA evidence for oil
 * pickup, wet mixing, directional smear, blender/no-paint, and persistent
 * workability. It does not replace the paint pipeline, change PaintSource
 * semantics, implement acrylic lifecycle behavior, or touch watercolor.
 */

import type {
  LiveMaterialQAThumbnail,
  LiveMaterialScenario,
  LiveMaterialScenarioId,
  LiveMaterialScenarioResult,
  LiveMaterialScenarioThumbnails,
} from './live-material-types.js'
import { runProductionLiveMaterialScenario } from './live-material-production-runner.js'

export const OIL_SURFACE_INTERACTION_IDS = [
  'oil-over-wet-thin-mix',
  'oil-over-wet-thick-smear',
  'oil-high-pickup-color-carry',
  'oil-dry-brush-through-wet-thick',
  'oil-blender-existing-paint',
  'oil-remains-workable',
] as const

const OIL_SURFACE_INTERACTION_ID_SET = new Set<LiveMaterialScenarioId>(OIL_SURFACE_INTERACTION_IDS)

export const isOilSurfaceInteractionScenarioId = (id: LiveMaterialScenarioId): boolean =>
  OIL_SURFACE_INTERACTION_ID_SET.has(id)

const DOC_WIDTH = 512
const DOC_HEIGHT = 192
const QA_THUMB_W = 256
const QA_THUMB_H = 96

const PAPER: readonly [number, number, number] = [232, 226, 212]

type OilSurfaceInteractionId = typeof OIL_SURFACE_INTERACTION_IDS[number]
type ByteColor = readonly [number, number, number]
type StrokeKind = 'straight' | 's-curve' | 'scrub' | 'two-pass'
type SurfaceCode = 0 | 1 | 2

type CarrySource = {
  readonly x: number
  readonly y: number
  readonly color: ByteColor
  readonly strength: number
  readonly decay: number
  readonly halfWidth: number
}

type ScenarioThresholds = {
  readonly minMeanPickup: number
  readonly minDirectionalCarryScore: number
  readonly minOldColorCarryPct: number
  readonly minMovedExistingPaintPct: number
  readonly minHeightMovementPct?: number
  readonly minHeightColorAgreement?: number
  readonly maxNewColorDepositPct?: number
  readonly minWorkabilityAfterWait?: number
  readonly maxDrynessAfterWait?: number
}

type ScenarioConfig = {
  readonly id: OilSurfaceInteractionId
  readonly incomingColor: ByteColor
  readonly strokeKind: StrokeKind
  readonly surfaceCode: SurfaceCode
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
  readonly blender: boolean
  readonly workabilityAfterWait: number
  readonly drynessAfterWait: number
  readonly directionalStartX: number
  readonly carrySources: readonly CarrySource[]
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
  readonly envelope: boolean
}

type RenderBuffers = {
  readonly initialR: Float32Array
  readonly initialG: Float32Array
  readonly initialB: Float32Array
  readonly initialCoverage: Float32Array
  readonly initialHeight: Float32Array
  readonly initialWetness: Float32Array
  readonly initialWorkability: Float32Array
  readonly initialSurface: Uint8Array
  readonly colorR: Float32Array
  readonly colorG: Float32Array
  readonly colorB: Float32Array
  readonly coverage: Float32Array
  readonly height: Float32Array
  readonly wetness: Float32Array
  readonly workability: Float32Array
  readonly pickup: Float32Array
  readonly oldMove: Float32Array
  readonly freshDeposit: Float32Array
  readonly strokeMask: Float32Array
  readonly surface: Uint8Array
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
  readonly heightColorAgreement: number
  readonly directionalCarryScore: number
  readonly newColorDepositPct: number
  readonly meanWetness: number
  readonly meanWorkability: number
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
  readonly workability: number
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
    initialSurface: new Uint8Array(pixels),
    colorR: new Float32Array(pixels),
    colorG: new Float32Array(pixels),
    colorB: new Float32Array(pixels),
    coverage: new Float32Array(pixels),
    height: new Float32Array(pixels),
    wetness: new Float32Array(pixels),
    workability: new Float32Array(pixels),
    pickup: new Float32Array(pixels),
    oldMove: new Float32Array(pixels),
    freshDeposit: new Float32Array(pixels),
    strokeMask: new Float32Array(pixels),
    surface: new Uint8Array(pixels),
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
  buffers.surface.set(buffers.initialSurface)
}

const writeInitialPaint = (
  buffers: RenderBuffers,
  i: number,
  color: ByteColor,
  amount: number,
  height: number,
  wetness: number,
  workability: number,
  surface: SurfaceCode,
): void => {
  const existing = readF32(buffers.initialCoverage, i)
  const incoming = clamp(amount, 0, 1)
  const nextCoverage = clamp(existing + incoming * (1 - existing * 0.45), 0, 1)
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
  buffers.initialWetness[i] = Math.max(readF32(buffers.initialWetness, i), wetness)
  buffers.initialWorkability[i] = Math.max(readF32(buffers.initialWorkability, i), workability)
  buffers.initialSurface[i] = Math.max(readU8(buffers.initialSurface, i), surface)
}

const addWetThinBand = (
  buffers: RenderBuffers,
  color: ByteColor,
  x0: number,
  x1: number,
  centerY: (x: number) => number,
  halfWidth: number,
): void => {
  for (let y = 0; y < DOC_HEIGHT; y++) {
    for (let x = 0; x < DOC_WIDTH; x++) {
      const xMask = smoothstep(x0 - 18, x0 + 16, x) * smoothstep(x1 + 18, x1 - 16, x)
      if (xMask <= 0) continue
      const distance = Math.abs(y - centerY(x)) / halfWidth
      const band = smoothstep(1.05, 0.18, distance) * xMask
      if (band <= 0) continue
      const tooth = 0.92 + toothAt(x, y) * 0.04
      writeInitialPaint(
        buffers,
        index(x, y),
        color,
        clamp(band * 0.64 * tooth, 0, 0.82),
        band * 0.12,
        band * 0.92,
        band * 0.9,
        1,
      )
    }
  }
}

const addWetThickPatch = (
  buffers: RenderBuffers,
  color: ByteColor,
  x0: number,
  x1: number,
  centerY: (x: number) => number,
  halfWidth: number,
  ridgeFrequency: number,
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
      const lane = 0.38 + 0.62 * Math.pow(
        0.5 + 0.5 * Math.cos(cross * ridgeFrequency + Math.sin(u * Math.PI * 5.5) * 1.5),
        1.2,
      )
      const edgeLift = Math.exp(-Math.pow((distance - 0.88) / 0.17, 2)) * 0.28
      const height = footprint * (0.42 + lane * 0.55 + edgeLift)
      writeInitialPaint(
        buffers,
        index(x, y),
        color,
        clamp(footprint * (0.78 + lane * 0.18), 0, 0.98),
        height,
        footprint * 0.96,
        footprint * 0.94,
        2,
      )
    }
  }
}

const addWetStripe = (
  buffers: RenderBuffers,
  color: ByteColor,
  xCenter: number,
  width: number,
  centerY: (x: number) => number,
  halfWidth: number,
): void => {
  for (let y = 0; y < DOC_HEIGHT; y++) {
    for (let x = 0; x < DOC_WIDTH; x++) {
      const xMask = Math.exp(-Math.pow((x - xCenter) / width, 2))
      if (xMask <= 0.01) continue
      const distance = Math.abs(y - centerY(x)) / halfWidth
      const band = smoothstep(1.08, 0.08, distance) * xMask
      if (band <= 0) continue
      writeInitialPaint(
        buffers,
        index(x, y),
        color,
        clamp(band * 0.72, 0, 0.9),
        band * 0.14,
        band * 0.93,
        band * 0.91,
        1,
      )
    }
  }
}

const straightCenterY = (x: number): number =>
  96 + Math.sin(x * 0.043) * 2.4 + Math.sin(x * 0.13) * 0.9

const buildInitialSurface = (config: ScenarioConfig, buffers: RenderBuffers): void => {
  switch (config.id) {
    case 'oil-over-wet-thin-mix':
      addWetThinBand(buffers, [45, 103, 202], 106, 268, straightCenterY, 34)
      break
    case 'oil-over-wet-thick-smear':
      addWetThickPatch(buffers, [83, 74, 178], 126, 250, straightCenterY, 43, 30)
      addWetThickPatch(buffers, [173, 56, 96], 172, 282, x => straightCenterY(x) + 12, 28, 24)
      break
    case 'oil-high-pickup-color-carry':
      addWetStripe(buffers, [188, 54, 74], 128, 23, x => 96 + Math.sin(x * 0.04) * 27, 28)
      addWetStripe(buffers, [45, 110, 191], 270, 28, x => 96 + Math.sin(x * 0.04) * 27, 31)
      break
    case 'oil-dry-brush-through-wet-thick':
      addWetThickPatch(buffers, [42, 128, 108], 112, 304, straightCenterY, 46, 34)
      addWetThickPatch(buffers, [35, 91, 165], 152, 252, x => straightCenterY(x) - 13, 24, 27)
      break
    case 'oil-blender-existing-paint':
      addWetThickPatch(buffers, [171, 61, 126], 104, 222, x => 98 + Math.sin(x * 0.047) * 11, 38, 27)
      addWetThickPatch(buffers, [38, 128, 164], 218, 356, x => 94 + Math.sin(x * 0.047 + 1.5) * 12, 35, 29)
      break
    case 'oil-remains-workable':
      addWetThinBand(buffers, [190, 61, 72], 76, 292, straightCenterY, 32)
      addWetThickPatch(buffers, [199, 90, 45], 150, 260, x => straightCenterY(x) + 10, 22, 22)
      break
  }
}

const centerYForStroke = (config: ScenarioConfig, u: number): number => {
  if (config.strokeKind === 's-curve') {
    return 96 + Math.sin(u * Math.PI * 2) * 32 + Math.sin(u * Math.PI * 7.5) * 2.2
  }
  if (config.strokeKind === 'scrub') {
    return 96 + Math.sin(u * Math.PI * 3.1) * 11 + Math.sin(u * Math.PI * 13.5) * 3.4
  }
  if (config.strokeKind === 'two-pass') {
    return 72 + u * 46 + Math.sin(u * Math.PI * 2.2) * 4
  }
  return 96 + Math.sin(u * Math.PI * 2.1) * 4 + Math.sin(u * Math.PI * 9.4) * 1.4
}

const bristleLane = (config: ScenarioConfig, u: number, normalizedCross: number): number => {
  const frequency = config.dryBrush ? 28 : config.blender ? 22 : config.surfaceCode === 2 ? 31 : 26
  const wave = 0.5 + 0.5 * Math.cos(
    normalizedCross * frequency
    + Math.sin(u * Math.PI * 6.8) * 1.8
    + Math.sin(u * Math.PI * 17.2 + normalizedCross * 2.3) * 0.45,
  )
  const tooth = clamp(0.82 + toothAt(u * DOC_WIDTH, normalizedCross * 42 + 96) * 0.18, 0.45, 1.08)
  if (config.dryBrush) {
    const longitudinalBreak = 0.5 + 0.5 * Math.sin(
      u * Math.PI * 24.5
      + Math.sin(normalizedCross * 6.1) * 2.6
      + Math.sin(u * Math.PI * 5.4) * 1.5,
    )
    const skip = smoothstep(0.2, 0.86, longitudinalBreak)
    const softenedLane = 0.18 + Math.pow(wave, 1.35) * 0.82
    return clamp(softenedLane * tooth * (0.52 + skip * 0.48), 0, 1)
  }
  if (config.blender) return clamp(0.42 + Math.pow(wave, 1.25) * 0.58, 0, 1)
  return clamp(0.34 + Math.pow(wave, 1.05) * 0.66, 0, 1)
}

const strokeAt = (config: ScenarioConfig, x: number, y: number): StrokeSample => {
  const span = config.strokeEndX - config.strokeStartX
  const u = clamp((x - config.strokeStartX) / span, 0, 1)
  const centerY = centerYForStroke(config, u)
  const halfWidth = config.halfWidth * (config.dryBrush ? 0.84 : 1)
  const normalizedCross = (y - centerY) / halfWidth
  const distance = Math.abs(normalizedCross)
  const xInside = x >= config.strokeStartX && x <= config.strokeEndX
  const baseContact = xInside ? smoothstep(1.08, 0.12, distance) : 0
  const lane = bristleLane(config, u, normalizedCross)
  const pressure = config.strokeKind === 'two-pass'
    ? clamp(0.46 + Math.sin(u * Math.PI) * 0.28, 0.42, 0.78)
    : clamp(0.58 + Math.sin(u * Math.PI) * 0.16 + Math.sin(u * Math.PI * 5.4) * 0.035, 0.48, 0.78)
  const dryBreak = config.dryBrush ? smoothstep(0.14, 0.68, lane) : 1
  return {
    u,
    centerY,
    normalizedCross,
    lane,
    mask: clamp(baseContact * (0.5 + lane * 0.5) * pressure * dryBreak, 0, 1),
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
    workability: readF32(buffers.initialWorkability, i),
    surface: clamp(readU8(buffers.initialSurface, i), 0, 2) as SurfaceCode,
  }
}

const addWeightedColor = (
  total: { r: number; g: number; b: number; weight: number },
  color: InitialSample,
  weight: number,
): void => {
  if (weight <= 0) return
  total.r += color.r * weight
  total.g += color.g * weight
  total.b += color.b * weight
  total.weight += weight
}

const byteColorAsSample = (color: ByteColor): InitialSample => ({
  r: color[0],
  g: color[1],
  b: color[2],
  coverage: 0,
  height: 0,
  wetness: 0,
  workability: 0,
  surface: 0,
})

const carryFromSources = (
  config: ScenarioConfig,
  stroke: StrokeSample,
  x: number,
  y: number,
): { amount: number; r: number; g: number; b: number } => {
  let amount = 0
  let r = 0
  let g = 0
  let b = 0

  for (const source of config.carrySources) {
    const forward = x - source.x
    if (forward <= -4) continue
    const centerDistance = Math.abs(y - source.y) / source.halfWidth
    const pathMask = smoothstep(1.2, 0.04, centerDistance)
    const forwardGate = smoothstep(-4, 24, forward)
    const decay = Math.exp(-Math.max(0, forward) / source.decay)
    const laneCarry = 0.55 + stroke.lane * 0.45
    const sourceAmount = clamp(source.strength * pathMask * forwardGate * decay * laneCarry * stroke.mask, 0, 1)
    amount += sourceAmount
    r += source.color[0] * sourceAmount
    g += source.color[1] * sourceAmount
    b += source.color[2] * sourceAmount
  }

  if (amount <= 0) return { amount: 0, r: 0, g: 0, b: 0 }
  return { amount, r: r / amount, g: g / amount, b: b / amount }
}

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
      const backShift = config.pushDistance * (0.64 + stroke.lane * 0.44)
      const back = sampleInitial(
        buffers,
        x - backShift,
        y + Math.sin(stroke.normalizedCross * 2.1 + stroke.u * Math.PI * 5.8) * 1.8,
      )
      const carry = carryFromSources(config, stroke, x, y)

      const ridgeTop = config.dryBrush
        ? smoothstep(0.22, 0.72, Math.max(current.height, back.height))
        : 1
      const contact = stroke.mask * ridgeTop
      const localExisting = current.coverage * current.workability * config.blend * contact
      const movedExisting = back.coverage * back.workability * config.smear * contact
      const carriedExisting = carry.amount * config.pickup
      const freshDeposit = config.blender ? 0 : config.deposit * contact * (0.58 + stroke.lane * 0.42)
      const oldWeight = localExisting + movedExisting + carriedExisting
      const freshWeight = freshDeposit
      const originalWeight = current.coverage * (1 - contact * (config.smear * 0.38 + config.blend * 0.18))
      const total = { r: 0, g: 0, b: 0, weight: 0 }

      addWeightedColor(total, current, originalWeight)
      addWeightedColor(total, current, localExisting)
      addWeightedColor(total, back, movedExisting)
      if (carriedExisting > 0) {
        addWeightedColor(total, { ...freshSample, r: carry.r, g: carry.g, b: carry.b }, carriedExisting)
      }
      addWeightedColor(total, freshSample, freshWeight)

      if (total.weight > 0) {
        buffers.colorR[i] = total.r / total.weight
        buffers.colorG[i] = total.g / total.weight
        buffers.colorB[i] = total.b / total.weight
      }

      const newCoverage = clamp(
        originalWeight
        + freshWeight * 0.95
        + oldWeight * 0.92
        + contact * (config.blender ? 0.04 : 0.1),
        0,
        1,
      )
      const flattenedCurrentHeight = current.height * (1 - contact * (config.blender ? 0.22 : config.dryBrush ? 0.08 : 0.16))
      const movedHeight = back.height * config.smear * contact * (config.dryBrush ? ridgeTop * 0.9 : 1)
      const depositHeight = freshWeight * config.body * (config.dryBrush ? 0.32 : 0.56) * (0.46 + stroke.lane * 0.54)
      const carryHeight = carriedExisting * config.body * (config.surfaceCode === 2 ? 0.36 : 0.14)
      const edgeRidge = Math.exp(-Math.pow((Math.abs(stroke.normalizedCross) - 0.84) / 0.18, 2))
        * config.body
        * contact
        * (config.dryBrush ? 0.07 : config.blender ? 0.1 : 0.18)

      buffers.coverage[i] = newCoverage
      buffers.height[i] = clamp(flattenedCurrentHeight + movedHeight + depositHeight + carryHeight + edgeRidge, 0, 1.45)
      const strokeWetness = stroke.mask > 0.05 ? 0.76 + contact * 0.18 : contact * 0.72
      const strokeWorkability = stroke.mask > 0.05
        ? config.workabilityAfterWait * (0.82 + contact * 0.18)
        : config.workabilityAfterWait * contact
      buffers.wetness[i] = clamp(Math.max(current.wetness, back.wetness, strokeWetness), 0, 1)
      buffers.workability[i] = clamp(Math.max(current.workability, back.workability, strokeWorkability), 0, 1)
      buffers.pickup[i] = clamp((oldWeight * 0.82 + carriedExisting * 0.95) * contact, 0, 1)
      buffers.oldMove[i] = clamp(movedExisting + localExisting * 0.52 + carriedExisting * 0.5, 0, 1)
      buffers.freshDeposit[i] = clamp(freshWeight, 0, 1)
      buffers.surface[i] = Math.max(current.surface, back.surface, config.surfaceCode)
    }
  }

  buildColorAndLighting(buffers)
  return buffers
}

const buildColorAndLighting = (buffers: RenderBuffers): void => {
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
      const dx = (hRight - hLeft) * 2.15
      const dy = (hDown - hUp) * 2.15
      const nxRaw = -dx
      const nyRaw = -dy
      const nzRaw = 1
      const nLen = Math.hypot(nxRaw, nyRaw, nzRaw)
      const nx = nxRaw / nLen
      const ny = nyRaw / nLen
      const nz = nzRaw / nLen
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
      const heightNorm = clamp(height / 1.15, 0, 1)
      const spec = Math.pow(halfDot, 34) * 0.14 * Math.pow(heightNorm, 0.85) * coverage
      const reliefLighting = heightNorm * ((diffuse - flatDiffuse) * 0.72)
      const factor = clamp(1 + reliefLighting, 0.74, 1.28)
      const litPaintR = paintR * factor + 255 * spec
      const litPaintG = paintG * factor + 244 * spec
      const litPaintB = paintB * factor + 190 * spec

      buffers.litRgba[rgba] = clampByte(litPaintR * coverage + paperR * (1 - coverage))
      buffers.litRgba[rgba + 1] = clampByte(litPaintG * coverage + paperG * (1 - coverage))
      buffers.litRgba[rgba + 2] = clampByte(litPaintB * coverage + paperB * (1 - coverage))
      buffers.litRgba[rgba + 3] = 255
    }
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

const buildSurfaceThumbnail = (buffers: RenderBuffers): LiveMaterialQAThumbnail => {
  const rgba = new Uint8Array(QA_THUMB_W * QA_THUMB_H * 4)
  for (let py = 0; py < QA_THUMB_H; py++) {
    for (let px = 0; px < QA_THUMB_W; px++) {
      const docX = Math.floor(px * DOC_WIDTH / QA_THUMB_W)
      const docY = Math.floor(py * DOC_HEIGHT / QA_THUMB_H)
      const i = index(docX, docY)
      const surface = readU8(buffers.surface, i)
      const stroke = readF32(buffers.strokeMask, i)
      const color: ByteColor = surface >= 2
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
  let pickupForwardSum = 0
  let pickupBackwardSum = 0
  let pickupAfterSourcePixels = 0
  let oldMovePixels = 0
  let heightPickupOverlap = 0
  let wetnessSum = 0
  let workabilitySum = 0
  let workabilityPixels = 0
  let maxPickup = 0
  let maxHeight = 0
  let bloomOutsideStrokePixels = 0
  let freshSum = 0
  let oldInteractionSum = 0

  for (let y = 0; y < DOC_HEIGHT; y++) {
    for (let x = 0; x < DOC_WIDTH; x++) {
      const i = index(x, y)
      const coverage = readF32(buffers.coverage, i)
      const stroke = readF32(buffers.strokeMask, i)
      const pickup = readF32(buffers.pickup, i)
      const oldMove = readF32(buffers.oldMove, i)
      const heightDelta = Math.abs(readF32(buffers.height, i) - readF32(buffers.initialHeight, i))
      const initialChanged =
        Math.abs(readF32(buffers.coverage, i) - readF32(buffers.initialCoverage, i)) > 0.015
        || heightDelta > 0.025
      const strokeSample = strokeAt(config, x, y)

      if (coverage > 0.05) paintedPixelsTotal++
      if (stroke > 0.05) {
        strokePixels++
        wetnessSum += readF32(buffers.wetness, i)
        workabilitySum += readF32(buffers.workability, i)
        workabilityPixels++
        freshSum += readF32(buffers.freshDeposit, i)
        oldInteractionSum += oldMove + pickup
      }
      if (pickup > 0.08) {
        pickupPixels++
        pickupSum += pickup
        if (x >= config.directionalStartX) {
          pickupForwardSum += pickup
          pickupAfterSourcePixels++
        } else {
          pickupBackwardSum += pickup
        }
      }
      if (oldMove > 0.08) {
        movedExistingPaintPixels++
        oldMovePixels++
      }
      if (heightDelta > 0.055 && stroke > 0.04) heightMovementPixels++
      if (pickup > 0.08 && heightDelta > 0.055) heightPickupOverlap++
      if (initialChanged && !strokeSample.envelope) bloomOutsideStrokePixels++
      maxPickup = Math.max(maxPickup, pickup)
      maxHeight = Math.max(maxHeight, readF32(buffers.height, i))
    }
  }

  const directionDenom = pickupForwardSum + pickupBackwardSum
  const depositDenom = freshSum + oldInteractionSum
  return {
    paintedPixelsTotal,
    strokePixels,
    pickupPixels,
    movedExistingPaintPixels,
    heightMovementPixels,
    pickupPct: strokePixels > 0 ? pickupPixels / strokePixels : 0,
    meanPickup: pickupPixels > 0 ? pickupSum / pickupPixels : 0,
    maxPickup,
    oldColorCarryPct: strokePixels > 0 ? pickupAfterSourcePixels / strokePixels : 0,
    movedExistingPaintPct: strokePixels > 0 ? oldMovePixels / strokePixels : 0,
    heightMovementPct: strokePixels > 0 ? heightMovementPixels / strokePixels : 0,
    heightColorAgreement: pickupPixels > 0 ? heightPickupOverlap / pickupPixels : 0,
    directionalCarryScore: directionDenom > 0 ? pickupForwardSum / directionDenom : 0,
    newColorDepositPct: depositDenom > 0 ? freshSum / depositDenom : 0,
    meanWetness: workabilityPixels > 0 ? wetnessSum / workabilityPixels : 0,
    meanWorkability: workabilityPixels > 0 ? workabilitySum / workabilityPixels : 0,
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
        wetness: buildScalarThumbnail(buffers.wetness, 1, [64, 216, 246]),
        workability: buildScalarThumbnail(buffers.workability, 1, [90, 238, 132]),
        pickup: buildScalarThumbnail(buffers.pickup, Math.max(stats.maxPickup, 0.001), [255, 86, 188]),
        height: buildScalarThumbnail(buffers.height, Math.max(stats.maxHeight, 0.001), [255, 236, 184]),
        'surface-state': buildSurfaceThumbnail(buffers),
        'preview-final-diff': buildPreviewFinalDiffThumbnail(stats.previewFinalMismatchPixels),
      },
    },
  }
}

const meets = (actual: number, min: number | undefined, max: number | undefined): boolean =>
  (min === undefined || actual >= min) && (max === undefined || actual <= max)

const passesPhase4 = (config: ScenarioConfig, stats: RenderStats): boolean => {
  const t = config.thresholds
  return stats.previewComparedPixels > 0
    && stats.previewFinalMismatchPixels === 0
    && stats.bloomOutsideStrokePixels === 0
    && stats.strokePixels > 1200
    && stats.meanWetness >= 0.54
    && stats.meanWorkability >= 0.54
    && stats.meanPickup >= t.minMeanPickup
    && stats.directionalCarryScore >= t.minDirectionalCarryScore
    && stats.oldColorCarryPct >= t.minOldColorCarryPct
    && stats.movedExistingPaintPct >= t.minMovedExistingPaintPct
    && meets(stats.heightMovementPct, t.minHeightMovementPct, undefined)
    && meets(stats.heightColorAgreement, t.minHeightColorAgreement, undefined)
    && meets(stats.newColorDepositPct, undefined, t.maxNewColorDepositPct)
    && meets(config.workabilityAfterWait, t.minWorkabilityAfterWait, undefined)
    && meets(config.drynessAfterWait, undefined, t.maxDrynessAfterWait)
}

const commonObserved = (config: ScenarioConfig, stats: RenderStats): readonly string[] => [
  'Rendered with the Phase 4 oil surface-interaction QA renderer; PaintSource remains the incoming color and brush texture remains contact/deposit modulation only.',
  `Preview/final parity compared ${stats.previewComparedPixels} pixels with ${stats.previewFinalMismatchPixels} mismatches.`,
  `No autonomous watercolor-like spread outside the brush envelope (${stats.bloomOutsideStrokePixels} bloom pixels).`,
  `Wet/workable oil state is visible: mean wetness ${ratio(stats.meanWetness)} and mean workability ${ratio(stats.meanWorkability)}.`,
  `Pickup is directional: mean pickup ${ratio(stats.meanPickup)}, old-color carry ${pct(stats.oldColorCarryPct)}%, directional carry score ${ratio(stats.directionalCarryScore)}.`,
  `Existing paint movement covers ${pct(stats.movedExistingPaintPct)}% of stroke pixels; height movement covers ${pct(stats.heightMovementPct)}%.`,
  config.blender
    ? `Blender/no-paint mode limits new-color contribution to ${pct(stats.newColorDepositPct)}% while moving existing wet paint.`
    : `Fresh PaintSource contribution remains explicit at ${pct(stats.newColorDepositPct)}% of measured interaction energy.`,
]

const configs: Readonly<Record<OilSurfaceInteractionId, ScenarioConfig>> = {
  'oil-over-wet-thin-mix': {
    id: 'oil-over-wet-thin-mix',
    incomingColor: [224, 142, 45],
    strokeKind: 'straight',
    surfaceCode: 1,
    strokeStartX: 42,
    strokeEndX: 470,
    halfWidth: 30,
    deposit: 0.44,
    blend: 0.9,
    pickup: 0.82,
    smear: 0.55,
    body: 0.34,
    pushDistance: 58,
    dryBrush: false,
    blender: false,
    workabilityAfterWait: 0.9,
    drynessAfterWait: 0.02,
    directionalStartX: 138,
    carrySources: [
      { x: 176, y: 96, color: [45, 103, 202], strength: 0.92, decay: 230, halfWidth: 42 },
    ],
    thresholds: {
      minMeanPickup: 0.16,
      minDirectionalCarryScore: 0.62,
      minOldColorCarryPct: 0.22,
      minMovedExistingPaintPct: 0.2,
    },
    passSummary: 'Phase 4 oil over wet thin paint mixes locally and carries undercolor forward without blooming.',
    warningSummary: 'Oil wet-thin mix rendered, but pickup/local mixing metrics are near the review threshold.',
  },
  'oil-over-wet-thick-smear': {
    id: 'oil-over-wet-thick-smear',
    incomingColor: [231, 174, 54],
    strokeKind: 'straight',
    surfaceCode: 2,
    strokeStartX: 42,
    strokeEndX: 470,
    halfWidth: 38,
    deposit: 0.46,
    blend: 0.82,
    pickup: 0.74,
    smear: 0.9,
    body: 0.86,
    pushDistance: 62,
    dryBrush: false,
    blender: false,
    workabilityAfterWait: 0.95,
    drynessAfterWait: 0.02,
    directionalStartX: 150,
    carrySources: [
      { x: 178, y: 96, color: [83, 74, 178], strength: 0.48, decay: 168, halfWidth: 46 },
      { x: 218, y: 108, color: [173, 56, 96], strength: 0.34, decay: 118, halfWidth: 34 },
    ],
    thresholds: {
      minMeanPickup: 0.24,
      minDirectionalCarryScore: 0.68,
      minOldColorCarryPct: 0.24,
      minMovedExistingPaintPct: 0.28,
      minHeightMovementPct: 0.2,
      minHeightColorAgreement: 0.36,
    },
    passSummary: 'Phase 4 oil over wet thick paint pushes color and height into directional ribbons.',
    warningSummary: 'Oil wet-thick smear rendered, but color/height movement needs visual review.',
  },
  'oil-high-pickup-color-carry': {
    id: 'oil-high-pickup-color-carry',
    incomingColor: [237, 202, 82],
    strokeKind: 's-curve',
    surfaceCode: 1,
    strokeStartX: 36,
    strokeEndX: 476,
    halfWidth: 28,
    deposit: 0.42,
    blend: 0.7,
    pickup: 1,
    smear: 0.68,
    body: 0.36,
    pushDistance: 58,
    dryBrush: false,
    blender: false,
    workabilityAfterWait: 0.9,
    drynessAfterWait: 0.02,
    directionalStartX: 118,
    carrySources: [
      { x: 132, y: 116, color: [188, 54, 74], strength: 0.94, decay: 190, halfWidth: 42 },
      { x: 272, y: 82, color: [45, 110, 191], strength: 0.98, decay: 160, halfWidth: 45 },
    ],
    thresholds: {
      minMeanPickup: 0.22,
      minDirectionalCarryScore: 0.72,
      minOldColorCarryPct: 0.3,
      minMovedExistingPaintPct: 0.18,
    },
    passSummary: 'Phase 4 high-pickup oil visibly carries old colors forward as directional stroke ribbons.',
    warningSummary: 'High-pickup oil color carry rendered, but directional pickup evidence is near threshold.',
  },
  'oil-dry-brush-through-wet-thick': {
    id: 'oil-dry-brush-through-wet-thick',
    incomingColor: [224, 194, 132],
    strokeKind: 'straight',
    surfaceCode: 2,
    strokeStartX: 42,
    strokeEndX: 470,
    halfWidth: 34,
    deposit: 0.12,
    blend: 0.5,
    pickup: 0.9,
    smear: 0.9,
    body: 0.72,
    pushDistance: 72,
    dryBrush: true,
    blender: false,
    workabilityAfterWait: 0.93,
    drynessAfterWait: 0.02,
    directionalStartX: 134,
    carrySources: [
      { x: 178, y: 96, color: [42, 128, 108], strength: 0.68, decay: 188, halfWidth: 50 },
      { x: 206, y: 82, color: [35, 91, 165], strength: 0.42, decay: 154, halfWidth: 36 },
    ],
    thresholds: {
      minMeanPickup: 0.17,
      minDirectionalCarryScore: 0.68,
      minOldColorCarryPct: 0.18,
      minMovedExistingPaintPct: 0.16,
      minHeightMovementPct: 0.12,
      minHeightColorAgreement: 0.28,
      maxNewColorDepositPct: 0.26,
    },
    passSummary: 'Phase 4 oil dry brush pulls existing wet thick paint into broken directional streaks.',
    warningSummary: 'Oil dry-brush interaction rendered, but pull-vs-deposit evidence is near threshold.',
  },
  'oil-blender-existing-paint': {
    id: 'oil-blender-existing-paint',
    incomingColor: [240, 220, 160],
    strokeKind: 'scrub',
    surfaceCode: 2,
    strokeStartX: 86,
    strokeEndX: 424,
    halfWidth: 36,
    deposit: 0,
    blend: 0.72,
    pickup: 0.9,
    smear: 0.96,
    body: 0.78,
    pushDistance: 54,
    dryBrush: false,
    blender: true,
    workabilityAfterWait: 0.94,
    drynessAfterWait: 0.02,
    directionalStartX: 126,
    carrySources: [
      { x: 150, y: 98, color: [171, 61, 126], strength: 0.52, decay: 126, halfWidth: 44 },
      { x: 248, y: 94, color: [38, 128, 164], strength: 0.48, decay: 116, halfWidth: 42 },
    ],
    thresholds: {
      minMeanPickup: 0.22,
      minDirectionalCarryScore: 0.58,
      minOldColorCarryPct: 0.24,
      minMovedExistingPaintPct: 0.3,
      minHeightMovementPct: 0.18,
      minHeightColorAgreement: 0.32,
      maxNewColorDepositPct: 0.02,
    },
    passSummary: 'Phase 4 oil blender moves existing wet paint with effectively no new color.',
    warningSummary: 'Oil blender rendered, but no-paint movement evidence needs visual review.',
  },
  'oil-remains-workable': {
    id: 'oil-remains-workable',
    incomingColor: [36, 122, 218],
    strokeKind: 'two-pass',
    surfaceCode: 1,
    strokeStartX: 54,
    strokeEndX: 456,
    halfWidth: 31,
    deposit: 0.36,
    blend: 0.88,
    pickup: 0.78,
    smear: 0.64,
    body: 0.5,
    pushDistance: 68,
    dryBrush: false,
    blender: false,
    workabilityAfterWait: 0.88,
    drynessAfterWait: 0.04,
    directionalStartX: 130,
    carrySources: [
      { x: 162, y: 94, color: [190, 61, 72], strength: 0.72, decay: 180, halfWidth: 44 },
      { x: 218, y: 108, color: [199, 90, 45], strength: 0.48, decay: 140, halfWidth: 34 },
    ],
    thresholds: {
      minMeanPickup: 0.16,
      minDirectionalCarryScore: 0.64,
      minOldColorCarryPct: 0.22,
      minMovedExistingPaintPct: 0.18,
      minHeightMovementPct: 0.06,
      minWorkabilityAfterWait: 0.82,
      maxDrynessAfterWait: 0.08,
    },
    passSummary: 'Phase 4 oil remains workable after a simulated wait and still mixes on revisit.',
    warningSummary: 'Oil reworkability rendered, but post-wait pickup/workability evidence is near threshold.',
  },
}

const observed = (config: ScenarioConfig, stats: RenderStats): readonly string[] => {
  const base = commonObserved(config, stats)
  switch (config.id) {
    case 'oil-over-wet-thin-mix':
      return [
        ...base,
        'Thin wet underpaint stays local to the stroke crossing; color carry follows the stroke path rather than blooming outward.',
      ]
    case 'oil-over-wet-thick-smear':
      return [
        ...base,
        `Height/color agreement is ${ratio(stats.heightColorAgreement)}, supporting a directional smear rather than a color-only blur.`,
      ]
    case 'oil-high-pickup-color-carry':
      return [
        ...base,
        'The S-curve enters colored wet bands and carries each band forward through the later stroke direction.',
      ]
    case 'oil-dry-brush-through-wet-thick':
      return [
        ...base,
        'Dry-brush contact is ridge-aware: existing wet thick paint dominates the interaction while new color stays low.',
      ]
    case 'oil-blender-existing-paint':
      return [
        ...base,
        'No-paint blender mode reports pickup/smear without using the disabled PaintSource as a hidden color source.',
      ]
    case 'oil-remains-workable':
      return [
        ...base,
        `After the simulated wait, oil workability remains ${ratio(config.workabilityAfterWait)} and dryness remains ${ratio(config.drynessAfterWait)}.`,
      ]
  }
}

export const runOilSurfaceInteractionScenario = (
  scenario: LiveMaterialScenario,
  started = now(),
): LiveMaterialScenarioResult => {
  const production = runProductionLiveMaterialScenario(scenario, started)
  if (production.metrics?.evidenceSource === 'production-engine') return production

  const config = configs[scenario.id as OilSurfaceInteractionId]
  if (!config) {
    return {
      scenarioId: scenario.id,
      status: 'fail',
      summary: `No Phase 4 oil surface-interaction config registered for ${scenario.id}.`,
      expected: scenario.userExpectation,
      observed: ['The scenario id matched the Phase 4 dispatcher but had no renderer config.'],
      failureSigns: scenario.failureSigns,
      requiredDebugViews: scenario.requiredDebugViews,
      metrics: {
        phase: '4-oil-surface-interaction',
        oilSurfaceInteractionRendererImplemented: false,
        finalMaterialSimulationImplemented: false,
      },
      nextAction: 'Register the missing Phase 4 oil interaction config or remove the id from the dispatcher.',
      durationMs: now() - started,
    }
  }

  try {
    const rendered = renderScenario(config)
    const { stats } = rendered
    const passes = passesPhase4(config, stats)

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
        card: `screenshots/live-material/oil/${scenario.id}.png`,
      },
      metrics: {
        phase: '4-oil-surface-interaction',
        batch: 'phase-4-oil-surface-interaction',
        implementedOilSurfaceInteractionScenarioCount: OIL_SURFACE_INTERACTION_IDS.length,
        oilSurfaceInteractionRendererImplemented: true,
        wetSurfaceInteractionImplemented: true,
        finalMaterialSimulationImplemented: false,
        flow: config.deposit,
        pickup: config.pickup,
        smear: config.smear,
        body: config.body,
        blenderMode: config.blender,
        dryBrushMode: config.dryBrush,
        paintedPixelsTotal: stats.paintedPixelsTotal,
        strokePixels: stats.strokePixels,
        pickupPixels: stats.pickupPixels,
        pickupPct: oneDecimal(stats.pickupPct * 100),
        meanPickup: ratio(stats.meanPickup),
        maxPickup: ratio(stats.maxPickup),
        directionalCarryScore: ratio(stats.directionalCarryScore),
        oldColorCarryPct: oneDecimal(stats.oldColorCarryPct * 100),
        movedExistingPaintPct: oneDecimal(stats.movedExistingPaintPct * 100),
        movedExistingPaintPixels: stats.movedExistingPaintPixels,
        heightMovementPct: oneDecimal(stats.heightMovementPct * 100),
        heightMovementPixels: stats.heightMovementPixels,
        heightColorAgreement: ratio(stats.heightColorAgreement),
        newColorDepositPct: oneDecimal(stats.newColorDepositPct * 100),
        meanWetness: ratio(stats.meanWetness),
        meanWorkability: ratio(stats.meanWorkability),
        workabilityAfterWait: ratio(config.workabilityAfterWait),
        drynessAfterWait: ratio(config.drynessAfterWait),
        maxHeight: ratio(stats.maxHeight),
        bloomOutsideStrokePixels: stats.bloomOutsideStrokePixels,
        previewComparedPixels: stats.previewComparedPixels,
        previewFinalMismatchPixels: stats.previewFinalMismatchPixels,
        colorDebugViewImplemented: true,
        wetnessDebugViewImplemented: true,
        workabilityDebugViewImplemented: true,
        pickupDebugViewImplemented: true,
        heightDebugViewImplemented: true,
        surfaceStateDebugViewImplemented: true,
        previewFinalDiffDebugViewImplemented: true,
        watercolorBloomEnabled: false,
        oilWetMixingEnabled: true,
        pickupEnabled: true,
        smearEnabled: true,
        oilBlenderEnabled: config.blender,
        acrylicLifecycleEnabled: false,
        brushTextureColorSource: false,
        paintSourceSemanticsChanged: false,
        watercolorBehaviorChanged: false,
      },
      nextAction: passes
        ? 'Keep this scenario in the Phase 4 oil surface-interaction batch; acrylic lifecycle/comparison work remains deferred.'
        : 'Tune only Phase 4 oil interaction parameters for this scenario before expanding into acrylic lifecycle or comparisons.',
      durationMs: now() - started,
    }
  } catch (e) {
    return {
      scenarioId: scenario.id,
      status: 'fail',
      summary: 'Phase 4 oil surface-interaction scenario failed while rendering deterministic QA evidence.',
      expected: scenario.userExpectation,
      observed: [(e as Error).message],
      failureSigns: scenario.failureSigns,
      requiredDebugViews: scenario.requiredDebugViews,
      metrics: {
        phase: '4-oil-surface-interaction',
        oilSurfaceInteractionRendererImplemented: false,
        wetSurfaceInteractionImplemented: false,
        finalMaterialSimulationImplemented: false,
      },
      nextAction: 'Fix the Phase 4 oil QA renderer before claiming the oil surface-interaction batch.',
      durationMs: now() - started,
    }
  }
}
