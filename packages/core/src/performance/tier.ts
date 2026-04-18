import { clamp } from '../util/math.js'

export type PerformanceTier = 'high' | 'medium' | 'low'

export type RendererGPUInfo = {
  readonly vendor?: string
  readonly renderer?: string
  readonly maxTextureSize?: number
}

export type TierSignals = {
  readonly hardwareConcurrency?: number
  readonly deviceMemoryGB?: number
  readonly gpu?: RendererGPUInfo
}

const SOFTWARE_HINTS = [
  'swiftshader',
  'software',
  'llvmpipe',
  'mesa offscreen',
]

const LOW_GPU_HINTS = [
  'adreno 3',
  'adreno 4',
  'mali-4',
  'mali-5',
  'mali-6',
  'mali-7',
  'intel(r) hd graphics',
  'intel hd graphics',
]

const HIGH_GPU_HINTS = [
  'apple m',
  'apple a1',
  'rtx',
  'radeon pro',
  'radeon rx',
  'arc ',
]

const lower = (value: string | undefined): string => (value ?? '').toLowerCase()

const matches = (haystack: string, needles: readonly string[]): boolean =>
  needles.some(n => haystack.includes(n))

/**
 * Classify device tier from a bundle of signals. Conservative by default —
 * when in doubt we pick `medium` so most devices get a reasonable experience.
 */
export const classifyTier = (signals: TierSignals): PerformanceTier => {
  const gpuString = `${lower(signals.gpu?.vendor)} ${lower(signals.gpu?.renderer)}`

  if (matches(gpuString, SOFTWARE_HINTS)) return 'low'

  const cores = signals.hardwareConcurrency ?? 0
  const memory = signals.deviceMemoryGB ?? 0
  const maxTex = signals.gpu?.maxTextureSize ?? 0

  if (matches(gpuString, LOW_GPU_HINTS)) return 'low'
  if (cores > 0 && cores <= 2) return 'low'
  if (memory > 0 && memory <= 2) return 'low'
  if (maxTex > 0 && maxTex < 4096) return 'low'

  if (matches(gpuString, HIGH_GPU_HINTS)) return 'high'
  if (cores >= 8 && memory >= 8 && maxTex >= 8192) return 'high'
  if (cores >= 8 && maxTex >= 8192 && memory === 0) return 'high'

  return 'medium'
}

export type FrameTimingResult = {
  readonly averageFrameMs: number
  readonly sampledFrames: number
}

/**
 * Tier score in [0,1] derived from measured frame time.
 * 16ms → 1.0 (high), 33ms → 0.5, 50ms+ → 0 (low).
 */
export const frameTimingScore = (timing: FrameTimingResult): number => {
  if (timing.sampledFrames <= 0) return 0.5
  const avg = timing.averageFrameMs
  if (avg <= 16) return 1
  if (avg >= 50) return 0
  return clamp(1 - (avg - 16) / 34, 0, 1)
}

export const tierFromScore = (score: number): PerformanceTier => {
  if (score >= 0.75) return 'high'
  if (score >= 0.35) return 'medium'
  return 'low'
}
