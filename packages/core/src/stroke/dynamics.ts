import type {
  BrushDynamicsCurve, BrushDynamicsSource, BrushDynamicsTarget,
} from '../types/brush.js'
import type { LockedStrokeConfig } from '../types/stroke.js'
import type { ProcessedPoint } from './point-history.js'
import { clamp, hypot } from '../util/math.js'
import { evaluateCurve } from './curve.js'

export type DynamicsResult = {
  readonly sizeFactor: number
  readonly opacityFactor: number
  readonly rotationOffset: number
  readonly positionJitter: { dx: number; dy: number }
  /** Offset along the stamp normal (perpendicular to segment direction). */
  readonly scatterOffset: number
}

const lerpRange = (t: number, lo: number, hi: number): number => lo + (hi - lo) * t

const evaluateSpeed = (
  config: LockedStrokeConfig,
  point: ProcessedPoint,
  previous: ProcessedPoint | null,
): { sizeFactor: number; opacityFactor: number } => {
  const speedCfg = config.brush.dynamics?.speed
  if (!speedCfg || !previous) return { sizeFactor: 1, opacityFactor: 1 }
  const dt = Math.max(1, point.timestamp - previous.timestamp)
  const dist = hypot(point.x - previous.x, point.y - previous.y)
  const speed = dist / dt
  const slow = speedCfg.slowThreshold ?? 0.05
  const fast = speedCfg.fastThreshold ?? 1.5
  const t = clamp((speed - slow) / Math.max(0.0001, fast - slow), 0, 1)
  const minSize = speedCfg.minSizeFactor ?? 1
  const maxSize = speedCfg.maxSizeFactor ?? 1
  const minOp = speedCfg.minOpacityFactor ?? 1
  const maxOp = speedCfg.maxOpacityFactor ?? 1
  return {
    sizeFactor: lerpRange(t, minSize, maxSize),
    opacityFactor: lerpRange(t, minOp, maxOp),
  }
}

const evaluatePressure = (
  config: LockedStrokeConfig,
  point: ProcessedPoint,
): { sizeFactor: number; opacityFactor: number } => {
  const cfg = config.brush.dynamics?.pressure
  if (!cfg) return { sizeFactor: 1, opacityFactor: 1 }
  const sizeInfluence = clamp(cfg.sizeInfluence ?? 0, 0, 1)
  const opacityInfluence = clamp(cfg.opacityInfluence ?? 0, 0, 1)
  const p = clamp(point.pressure, 0, 1)
  return {
    sizeFactor: 1 - sizeInfluence + sizeInfluence * p,
    opacityFactor: 1 - opacityInfluence + opacityInfluence * p,
  }
}

const evaluateJitter = (
  config: LockedStrokeConfig,
  rng: () => number,
): { sizeFactor: number; opacityFactor: number; rotation: number; dx: number; dy: number } => {
  const j = config.brush.dynamics?.jitter
  if (!j) return { sizeFactor: 1, opacityFactor: 1, rotation: 0, dx: 0, dy: 0 }
  const sizeJ = j.size ? 1 + ((rng() * 2 - 1) * j.size) : 1
  const opacityJ = j.opacity ? 1 + ((rng() * 2 - 1) * j.opacity) : 1
  const rot = j.rotation ? (rng() * 2 - 1) * j.rotation : 0
  const pos = j.position ?? 0
  const dx = pos ? (rng() * 2 - 1) * pos : 0
  const dy = pos ? (rng() * 2 - 1) * pos : 0
  return { sizeFactor: sizeJ, opacityFactor: opacityJ, rotation: rot, dx, dy }
}

export type EvaluateDynamicsInput = {
  readonly config: LockedStrokeConfig
  readonly point: ProcessedPoint
  readonly previous: ProcessedPoint | null
  readonly rng?: () => number
}

const sourceValue = (
  source: BrushDynamicsSource,
  point: ProcessedPoint,
  previous: ProcessedPoint | null,
): number => {
  switch (source) {
    case 'pressure': return clamp(point.pressure, 0, 1)
    case 'tilt-x': {
      const tx = (point as ProcessedPoint & { tiltX?: number }).tiltX
      return typeof tx === 'number' ? clamp(tx / 90, -1, 1) : 0
    }
    case 'tilt-y': {
      const ty = (point as ProcessedPoint & { tiltY?: number }).tiltY
      return typeof ty === 'number' ? clamp(ty / 90, -1, 1) : 0
    }
    case 'direction': {
      if (!previous) return 0
      return Math.atan2(point.y - previous.y, point.x - previous.x)
    }
    case 'speed': {
      if (!previous) return 0
      const dt = Math.max(1, point.timestamp - previous.timestamp)
      const dist = hypot(point.x - previous.x, point.y - previous.y)
      return dist / dt
    }
  }
}

const neutralFor = (target: BrushDynamicsTarget, combine: 'multiply' | 'add'): number => {
  if (combine === 'multiply') return 1
  void target
  return 0
}

const applyCurves = (
  curves: readonly BrushDynamicsCurve[] | undefined,
  point: ProcessedPoint,
  previous: ProcessedPoint | null,
): { size: number; opacity: number; rotation: number; scatter: number } => {
  const out = { size: 1, opacity: 1, rotation: 0, scatter: 0 }
  if (!curves || curves.length === 0) return out
  for (const curve of curves) {
    if (!curve.points || curve.points.length === 0) continue
    const combine = curve.combine ?? (curve.target === 'size' || curve.target === 'opacity' ? 'multiply' : 'add')
    const v = sourceValue(curve.source, point, previous)
    const o = evaluateCurve(curve.points, v)
    const applied = o === null ? neutralFor(curve.target, combine) : o
    switch (curve.target) {
      case 'size':
        out.size = combine === 'multiply' ? out.size * applied : out.size + applied
        break
      case 'opacity':
        out.opacity = combine === 'multiply' ? out.opacity * applied : out.opacity + applied
        break
      case 'rotation':
        out.rotation = combine === 'add' ? out.rotation + applied : out.rotation * applied
        break
      case 'scatter':
        out.scatter = combine === 'add' ? out.scatter + applied : out.scatter * applied
        break
    }
  }
  return out
}

export const evaluateDynamics = (input: EvaluateDynamicsInput): DynamicsResult => {
  const speed = evaluateSpeed(input.config, input.point, input.previous)
  const pressure = evaluatePressure(input.config, input.point)
  const jitter = evaluateJitter(input.config, input.rng ?? Math.random)
  const curves = applyCurves(input.config.brush.dynamics?.curves, input.point, input.previous)
  const sizeFactor = clamp(
    speed.sizeFactor * pressure.sizeFactor * jitter.sizeFactor * curves.size,
    0.01, 4,
  )
  const opacityFactor = clamp(
    speed.opacityFactor * pressure.opacityFactor * jitter.opacityFactor * curves.opacity,
    0, 1,
  )
  return {
    sizeFactor,
    opacityFactor,
    rotationOffset: jitter.rotation + curves.rotation,
    positionJitter: { dx: jitter.dx, dy: jitter.dy },
    scatterOffset: curves.scatter,
  }
}
