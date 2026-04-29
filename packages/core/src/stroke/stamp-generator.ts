import type { LockedStrokeConfig } from '../types/stroke.js'
import type { StampCommand } from '../types/renderer.js'
import type { NormalizedInputSample } from '../types/input.js'
import type { ColorRGBA } from '../types/primitives.js'
import { applySmoothing } from './smoothing.js'
import { evaluateDynamics, type DynamicsResult } from './dynamics.js'
import { dynamicSpacingMultiplier, nextStampDistance } from './spacing.js'
import { decimateSample } from './decimation.js'
import { PointHistory, type ProcessedPoint } from './point-history.js'
import { hypot } from '../util/math.js'
import { featuresForTier } from '../performance/features.js'
import { representativeColorFromResolvedPaint } from '../engine/operations/paint-source.js'

/**
 * Color baked into every {@link StampCommand} the renderer's optimized
 * stamp shader path multiplies through stamp coverage. PaintSource is
 * the canonical model — solid paint contributes its color directly;
 * non-solid paint goes through the masked-source CPU coverage path
 * and the stamp color is unused there but still has to be a valid
 * value, so we use a representative sample from the resolved paint.
 * Erase strokes carry no paint and the renderer interprets the alpha
 * channel as coverage / mass, so opaque-black is a safe fallback.
 */
const ERASE_STAMP_COLOR: ColorRGBA = { r: 0, g: 0, b: 0, a: 1 }

export type StampGeneratorWarning = { code: string; message: string }

export type StampGeneratorOutput = {
  readonly stamps: readonly StampCommand[]
  /** Smoothed points produced from this batch (for visualization/debugging). */
  readonly processedPoints: readonly ProcessedPoint[]
  readonly warnings: readonly StampGeneratorWarning[]
}

export class StampGenerator {
  private readonly history = new PointHistory(64)
  private travelled = 0
  private threshold: number
  private firstEmitted = false
  private readonly rng: () => number
  private readonly maxStampsPerBatch: number
  private readonly decimationMinDistance: number
  /**
   * Random seed shared across every stamp of this stroke. Drawn once from
   * the rng at construction so it's deterministic when the host passes a
   * seeded rng. Rendered into each StampCommand.texStrokeSeed and used by
   * the texture-mapping shader in `per-stroke` mode.
   */
  private readonly strokeSeed: number
  /**
   * Color baked into each {@link StampCommand}. Derived once from the
   * locked PaintSource (solid → its color; non-solid → a representative
   * sample) so the renderer's optimized stamp shader path has the
   * single color it requires for solid-paint draw strokes.
   */
  private readonly stampColor: ColorRGBA

  constructor(private readonly config: LockedStrokeConfig, rng: () => number = Math.random) {
    this.rng = rng
    const features = featuresForTier(config.performanceTier)
    this.threshold = nextStampDistance(config)
    this.maxStampsPerBatch = features.maxStampsPerBatch
    // Decimate samples that are closer than a tenth of the base stamp distance.
    this.decimationMinDistance = Math.max(0.25, this.threshold * 0.1)
    this.strokeSeed = rng()
    this.stampColor = config.resolvedPaint
      ? { ...representativeColorFromResolvedPaint(config.resolvedPaint) }
      : { ...ERASE_STAMP_COLOR }
  }

  process(samples: readonly NormalizedInputSample[]): StampGeneratorOutput {
    const stamps: StampCommand[] = []
    const warnings: StampGeneratorWarning[] = []
    const processedPoints: ProcessedPoint[] = []

    for (const s of samples) {
      if (stamps.length >= this.maxStampsPerBatch) break

      const raw: ProcessedPoint = {
        x: s.x, y: s.y, timestamp: s.timestamp, pressure: s.pressure,
        tiltX: s.tiltX, tiltY: s.tiltY,
      }
      const previous = this.history.last() ?? null

      // Decimate near-duplicate samples before the (comparatively expensive)
      // smoothing step.
      if (previous && decimateSample(previous, raw, {
        minDistance: this.decimationMinDistance,
        colinearTolerance: 0,
      }) === 'skip') {
        continue
      }

      const smoothed = applySmoothing(
        this.config.brush.path.smoothing.mode,
        raw,
        previous,
        this.config.brush.path.smoothing,
      )
      if (smoothed.warning) warnings.push(smoothed.warning)
      const point = smoothed.point
      processedPoints.push(point)

      if (!previous) {
        this.history.push(point)
        this.emit(stamps, point, null)
        this.firstEmitted = true
        this.threshold = nextStampDistance(this.config)
        continue
      }

      const segDist = hypot(point.x - previous.x, point.y - previous.y)
      if (segDist <= 0) continue

      const dt = Math.max(1, point.timestamp - previous.timestamp)
      const segSpeed = segDist / dt
      const dynMul = dynamicSpacingMultiplier(this.config, segSpeed)

      let remaining = segDist
      let cursorX = previous.x
      let cursorY = previous.y
      let cursorPressure = previous.pressure
      const dirX = (point.x - previous.x) / segDist
      const dirY = (point.y - previous.y) / segDist
      const pressureDelta = point.pressure - previous.pressure
      const tiltXDelta = (point.tiltX ?? 0) - (previous.tiltX ?? 0)
      const tiltYDelta = (point.tiltY ?? 0) - (previous.tiltY ?? 0)

      // Emit stamps at regular intervals along this segment, interpolating
      // pressure so dynamics stays smooth between raw samples.
      while (this.travelled + remaining >= this.threshold) {
        if (stamps.length >= this.maxStampsPerBatch) {
          // Drain remaining travel into the running counter so the next batch
          // doesn't over-emit. We also zero the travelled since we'll rebuild
          // below the loop.
          this.travelled += remaining
          remaining = 0
          break
        }
        const need = this.threshold - this.travelled
        cursorX += dirX * need
        cursorY += dirY * need
        const progress = 1 - (remaining - need) / segDist
        cursorPressure = previous.pressure + pressureDelta * progress
        const interp: ProcessedPoint = {
          x: cursorX,
          y: cursorY,
          timestamp: previous.timestamp + (point.timestamp - previous.timestamp) * progress,
          pressure: cursorPressure,
          ...(previous.tiltX !== undefined || point.tiltX !== undefined
            ? { tiltX: (previous.tiltX ?? 0) + tiltXDelta * progress } : {}),
          ...(previous.tiltY !== undefined || point.tiltY !== undefined
            ? { tiltY: (previous.tiltY ?? 0) + tiltYDelta * progress } : {}),
        }
        this.emit(stamps, interp, previous, { dirX, dirY })
        remaining -= need
        this.travelled = 0
        this.threshold = nextStampDistance(this.config) * dynMul
      }
      this.travelled += remaining
      this.history.push(point)
    }
    return { stamps, processedPoints, warnings }
  }

  /**
   * Emits any final stamp at the most recent point if we never produced one
   * for a tiny stroke (e.g. a single tap). In normal operation `process()`
   * already stamps the begin sample, so this is a safety net.
   */
  finish(): StampGeneratorOutput {
    const stamps: StampCommand[] = []
    if (!this.firstEmitted) {
      const last = this.history.last()
      if (last) {
        this.emit(stamps, last, null)
        this.firstEmitted = true
      }
    }
    return { stamps, processedPoints: [], warnings: [] }
  }

  private emit(
    out: StampCommand[],
    point: ProcessedPoint,
    previous: ProcessedPoint | null,
    direction?: { dirX: number; dirY: number },
  ): void {
    const dyn = evaluateDynamics({ config: this.config, point, previous, rng: this.rng })
    const baseSize = this.config.brush.stamp.size * dyn.sizeFactor
    const baseOpacity = this.config.brush.stamp.opacity * dyn.opacityFactor
    const position = this.applyScatter(point, dyn, direction)
    const stamp: StampCommand = {
      position,
      size: baseSize,
      opacity: baseOpacity,
      rotation: (this.config.brush.shape.rotation ?? 0) + dyn.rotationOffset,
      aspect: this.config.brush.shape.aspectRatio ?? 1,
      texStrokeSeed: this.strokeSeed,
      color: this.stampColor,
    }
    out.push(stamp)
  }

  private applyScatter(
    point: ProcessedPoint,
    dyn: DynamicsResult,
    direction?: { dirX: number; dirY: number },
  ): { x: number; y: number } {
    let x = point.x + dyn.positionJitter.dx
    let y = point.y + dyn.positionJitter.dy
    if (dyn.scatterOffset !== 0 && direction) {
      // Random perpendicular offset up to ±scatterOffset stamp-sizes, so
      // stamps scatter to both sides of the stroke path.
      const stampSize = this.config.brush.stamp.size
      const nx = -direction.dirY
      const ny = direction.dirX
      const signed = (this.rng() * 2 - 1) * dyn.scatterOffset * stampSize
      x += nx * signed
      y += ny * signed
    }
    return { x, y }
  }
}
