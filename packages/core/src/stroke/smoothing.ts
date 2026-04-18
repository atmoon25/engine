import type { BrushPathSmoothing, BrushSmoothingMode } from '../types/brush.js'
import type { ProcessedPoint } from './point-history.js'

export type SmoothingResult = {
  readonly point: ProcessedPoint
  readonly warning?: { code: string; message: string }
}

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n)

/**
 * `amount` is semantic: 0 = no smoothing (raw), 1 = maximum smoothing.
 * We cap the practical max below 1.0 so a stroke always makes progress toward
 * the latest raw sample. Without this clamp, amount=1 would freeze the smoothed
 * point on the first sample forever.
 */
const MAX_EMA_AMOUNT = 0.95

const applyEma = (
  raw: ProcessedPoint,
  previous: ProcessedPoint,
  amount: number,
): ProcessedPoint => {
  const capped = Math.min(clamp01(amount), MAX_EMA_AMOUNT)
  const weight = 1 - capped
  const tiltX = raw.tiltX !== undefined && previous.tiltX !== undefined
    ? previous.tiltX + (raw.tiltX - previous.tiltX) * weight
    : raw.tiltX
  const tiltY = raw.tiltY !== undefined && previous.tiltY !== undefined
    ? previous.tiltY + (raw.tiltY - previous.tiltY) * weight
    : raw.tiltY
  return {
    x: previous.x + (raw.x - previous.x) * weight,
    y: previous.y + (raw.y - previous.y) * weight,
    // Timestamp should progress with the raw input even when position lags.
    timestamp: raw.timestamp,
    pressure: previous.pressure + (raw.pressure - previous.pressure) * weight,
    ...(tiltX !== undefined ? { tiltX } : {}),
    ...(tiltY !== undefined ? { tiltY } : {}),
  }
}

export const applySmoothing = (
  mode: BrushSmoothingMode,
  raw: ProcessedPoint,
  previous: ProcessedPoint | null,
  params: BrushPathSmoothing | undefined,
): SmoothingResult => {
  switch (mode) {
    case 'none':
      return { point: raw }
    case 'ema': {
      // First sample has no neighbor — passthrough preserves start position.
      if (!previous) return { point: raw }
      const amount = clamp01(params?.amount ?? 0.5)
      if (amount === 0) return { point: raw }
      return { point: applyEma(raw, previous, amount) }
    }
    case 'catmull':
    case 'bezier':
    case 'hybrid':
      return {
        point: raw,
        warning: {
          code: 'unsupported_feature',
          message: `Smoothing mode '${mode}' not implemented yet; falling back to raw points.`,
        },
      }
  }
}
