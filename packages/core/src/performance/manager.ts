import {
  type PerformanceTier, type RendererGPUInfo, type TierSignals,
  classifyTier, frameTimingScore, tierFromScore,
} from './tier.js'
import { featuresForTier, type TierFeatureSet } from './features.js'

export type PerformanceManagerOptions = {
  /** Optional override — force a specific tier and skip detection. */
  readonly forcedTier?: PerformanceTier
  /** Override auto-detected signals (useful for tests / hosts). */
  readonly signals?: Partial<TierSignals>
  /**
   * Frame ms above which degradation kicks in. Defaults to 33ms (~30fps).
   */
  readonly degradationFrameMs?: number
  /**
   * Frame ms below which consecutive frames count toward recovery.
   * Defaults to 20ms (~50fps).
   */
  readonly recoveryFrameMs?: number
  /**
   * How many consecutive fast frames restore degraded features. Default 3.
   */
  readonly recoveryFrameCount?: number
}

export type DegradationState = {
  readonly active: boolean
  readonly averageFrameMs: number
}

export type PerformanceManagerListener = (tier: PerformanceTier) => void
export type DegradationListener = (state: DegradationState) => void

export type PerformanceManager = {
  getTier(): PerformanceTier
  /**
   * Tier-aware feature set. When degradation is active, returns the
   * degraded feature set (tighter spacing, no textures, no jitter, smaller
   * batches) regardless of the underlying tier.
   */
  getFeatures(): TierFeatureSet
  /** Underlying tier feature set ignoring current degradation state. */
  getBaseFeatures(): TierFeatureSet
  isDegraded(): boolean
  getDegradationState(): DegradationState
  setTier(tier: PerformanceTier): void
  /**
   * Toggle automatic tier-downgrade and slow-frame degradation. When
   * `false`, `recordFrameTime` ignores incoming deltas (so a hitchy
   * stroke can't strip textures or jitter mid-session) and any current
   * degraded state is cleared. Re-enabling resumes the auto pipeline
   * and re-evaluates degradation on subsequent frames. Useful for
   * debugging / authoring sessions where the user wants the
   * declared brush behavior to remain stable regardless of frame
   * timing.
   */
  setAutoTier(enabled: boolean): void
  /** Read the current auto-tier flag. Defaults to `true`. */
  isAutoTier(): boolean
  setGPUInfo(gpu: RendererGPUInfo): void
  recordFrameTime(deltaMs: number): void
  subscribe(listener: PerformanceManagerListener): () => void
  subscribeDegradation(listener: DegradationListener): () => void
  dispose(): void
}

const FRAME_WINDOW = 60
/** Lock tier for this many frames after a change to avoid flapping. */
const CHANGE_COOLDOWN_FRAMES = 30
const DEFAULT_DEGRADATION_MS = 33
const DEFAULT_RECOVERY_MS = 20
const DEFAULT_RECOVERY_FRAMES = 3

type MutableSignals = {
  hardwareConcurrency?: number
  deviceMemoryGB?: number
  gpu?: RendererGPUInfo
}

const detectSignals = (override: Partial<TierSignals> | undefined): MutableSignals => {
  const g = globalThis as unknown as {
    navigator?: {
      hardwareConcurrency?: number
      deviceMemory?: number
    }
  }
  const out: MutableSignals = {}
  const hc = override?.hardwareConcurrency ?? g.navigator?.hardwareConcurrency
  if (hc !== undefined) out.hardwareConcurrency = hc
  const mem = override?.deviceMemoryGB ?? g.navigator?.deviceMemory
  if (mem !== undefined) out.deviceMemoryGB = mem
  if (override?.gpu !== undefined) out.gpu = override.gpu
  return out
}

/**
 * Apply memory-aware clamping to the tier feature set. When device memory is
 * low, we shrink batch sizes so long scribbles don't blow the heap even if the
 * raw GPU is fast enough to draw them.
 */
const applyMemoryClamping = (
  base: TierFeatureSet,
  deviceMemoryGB: number | undefined,
): TierFeatureSet => {
  if (deviceMemoryGB === undefined || deviceMemoryGB <= 0) return base
  // <=2GB → -50% batches, <=4GB → -25% batches. Everyone else gets untouched.
  let scale = 1
  if (deviceMemoryGB <= 2) scale = 0.5
  else if (deviceMemoryGB <= 4) scale = 0.75
  if (scale === 1) return base
  return {
    ...base,
    maxStampsPerBatch: Math.max(256, Math.round(base.maxStampsPerBatch * scale)),
  }
}

/**
 * Degraded overlay — one step more conservative than `low` tier regardless of
 * the underlying classification. This is the "emergency brake" applied when
 * we measure sustained slow frames, and it's lifted once the engine recovers.
 */
const degradeFeatures = (base: TierFeatureSet): TierFeatureSet => ({
  allowTextures: false,
  allowStampJitter: false,
  maxStampsPerBatch: Math.max(256, Math.round(base.maxStampsPerBatch * 0.5)),
  minSpacingFactor: Math.max(0.12, base.minSpacingFactor * 1.5),
  smoothingQualityScale: Math.min(base.smoothingQualityScale, 0.6),
})

export const createPerformanceManager = (
  options: PerformanceManagerOptions = {},
): PerformanceManager => {
  const signals: MutableSignals = detectSignals(options.signals)
  let tier: PerformanceTier = options.forcedTier ?? classifyTier(signals)
  const forced = options.forcedTier !== undefined
  let baseFeatures = applyMemoryClamping(featuresForTier(tier), signals.deviceMemoryGB)
  let features = baseFeatures
  const listeners = new Set<PerformanceManagerListener>()
  const degradationListeners = new Set<DegradationListener>()

  const degradationThreshold = options.degradationFrameMs ?? DEFAULT_DEGRADATION_MS
  const recoveryThreshold = options.recoveryFrameMs ?? DEFAULT_RECOVERY_MS
  const recoveryFrameCount = options.recoveryFrameCount ?? DEFAULT_RECOVERY_FRAMES

  const frames: number[] = []
  let frameCursor = 0
  let framesSeen = 0
  let cooldown = 0
  let degraded = false
  let fastStreak = 0
  let lastAverage = 0
  let autoTier = true

  const recomputeFeatures = (): void => {
    baseFeatures = applyMemoryClamping(featuresForTier(tier), signals.deviceMemoryGB)
    features = degraded ? degradeFeatures(baseFeatures) : baseFeatures
  }

  const notifyTier = (): void => {
    for (const listener of listeners) listener(tier)
  }

  const notifyDegradation = (): void => {
    const state: DegradationState = { active: degraded, averageFrameMs: lastAverage }
    for (const listener of degradationListeners) listener(state)
  }

  const applyTier = (next: PerformanceTier): void => {
    if (next === tier) return
    tier = next
    recomputeFeatures()
    cooldown = CHANGE_COOLDOWN_FRAMES
    notifyTier()
  }

  const setDegraded = (next: boolean): void => {
    if (degraded === next) return
    degraded = next
    recomputeFeatures()
    notifyDegradation()
  }

  return {
    getTier: () => tier,
    getFeatures: () => features,
    getBaseFeatures: () => baseFeatures,
    isDegraded: () => degraded,
    getDegradationState: () => ({ active: degraded, averageFrameMs: lastAverage }),
    setTier(next: PerformanceTier) {
      applyTier(next)
    },
    setAutoTier(enabled: boolean) {
      autoTier = enabled
      if (!enabled) {
        // Reset the rolling frame stats so re-enabling later doesn't
        // immediately replay an old slow window. Clear any current
        // degraded state too — that's the explicit user intent.
        frames.length = 0
        frameCursor = 0
        framesSeen = 0
        fastStreak = 0
        lastAverage = 0
        if (degraded) setDegraded(false)
      }
    },
    isAutoTier: () => autoTier,
    setGPUInfo(gpu: RendererGPUInfo) {
      if (forced) return
      signals.gpu = gpu
      applyTier(classifyTier(signals))
    },
    recordFrameTime(deltaMs: number) {
      if (!Number.isFinite(deltaMs) || deltaMs <= 0) return
      // Auto-tier disabled: don't update degradation, don't sample
      // frame stats, don't downgrade. The current tier and feature set
      // stay exactly where the host put them.
      if (!autoTier) return
      // Degradation tracks the most recent frame independently so emergencies
      // can trigger before the tier downgrade cooldown would allow a change.
      if (deltaMs >= degradationThreshold) {
        fastStreak = 0
        if (!degraded) setDegraded(true)
      } else if (deltaMs <= recoveryThreshold) {
        fastStreak++
        if (degraded && fastStreak >= recoveryFrameCount) setDegraded(false)
      } else {
        fastStreak = 0
      }

      if (forced) return
      if (cooldown > 0) { cooldown--; return }
      frames[frameCursor] = deltaMs
      frameCursor = (frameCursor + 1) % FRAME_WINDOW
      framesSeen = Math.min(framesSeen + 1, FRAME_WINDOW)
      if (framesSeen < FRAME_WINDOW / 2) return
      let sum = 0
      for (let i = 0; i < framesSeen; i++) sum += frames[i] ?? 0
      const average = sum / framesSeen
      lastAverage = average
      const score = frameTimingScore({ averageFrameMs: average, sampledFrames: framesSeen })
      const measured = tierFromScore(score)
      // Only downgrade based on frame timing. Upgrading requires re-detecting GPU info.
      if (rank(measured) < rank(tier)) applyTier(measured)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    subscribeDegradation(listener) {
      degradationListeners.add(listener)
      return () => { degradationListeners.delete(listener) }
    },
    dispose() {
      listeners.clear()
      degradationListeners.clear()
    },
  }
}

const rank = (tier: PerformanceTier): number => {
  switch (tier) {
    case 'low': return 0
    case 'medium': return 1
    case 'high': return 2
  }
}
