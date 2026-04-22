/**
 * Signal evaluators. Pure functions: take (tile metrics, signal) and
 * return a `CheckResult`. Used by the runtime to turn a registry Intent
 * into a list of concrete pass/fail statements.
 */

import type { CheckResult, MetricAxis, Signal, TileMetrics } from './types.js'

export const runChecks = (
  metrics: readonly TileMetrics[],
  signals: readonly Signal[],
): readonly CheckResult[] => signals.map(signal => runSignal(metrics, signal))

export const runSignal = (metrics: readonly TileMetrics[], signal: Signal): CheckResult => {
  switch (signal.kind) {
    case 'monotonic':
      return checkMonotonic(metrics, signal)
    case 'distinctness':
      return checkDistinctness(metrics, signal)
    case 'coverage':
      return checkCoverage(metrics, signal)
    case 'variance':
      return checkVariance(metrics, signal)
    case 'hue-within':
      return checkHueWithin(metrics, signal)
    case 'luminance-within':
      return checkLuminanceWithin(metrics, signal)
    case 'distinct-from':
      return checkDistinctFrom(metrics, signal)
  }
}

// ---------------------------------------------------------------------------

const axisOf = (m: TileMetrics, axis: MetricAxis): number => {
  switch (axis) {
    case 'meanLuminance': return m.meanLuminance
    case 'meanR': return m.meanR
    case 'meanG': return m.meanG
    case 'meanB': return m.meanB
    case 'coverage': return m.coverage
    case 'luminanceStdDev': return m.luminanceStdDev
    case 'hueDeg': return m.hueDeg
    case 'saturation': return m.saturation
  }
}

const fmt = (n: number): string => (Number.isFinite(n) ? n.toFixed(3) : String(n))

/**
 * Kendall's tau-b over the sweep axis. Produces a number in [-1, 1]; +1
 * means strictly increasing, -1 strictly decreasing. We tolerate noise:
 * `minTau = 0.6` (configurable per signal) rather than requiring 1.0.
 *
 * Tau-b (not tau-a) because many watercolor sweeps saturate: the engine
 * produces a clean monotonic response up to some point and then repeats
 * near-identical values. tau-a divides by the total pair count
 * regardless of ties, which penalises plateaus and pushes otherwise-
 * passing sweeps below threshold. tau-b subtracts the tie mass from the
 * denominator so a non-decreasing plateau reads as tau = 1 rather than
 * tau < 1.
 */
const kendallTau = (values: readonly number[]): number => {
  const n = values.length
  if (n < 2) return 0
  let concordant = 0
  let discordant = 0
  let tiedY = 0
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = values[j]! - values[i]!
      if (d > 0) concordant++
      else if (d < 0) discordant++
      else tiedY++
    }
  }
  // x is the tile index (unique), so tiedX = 0. Only y ties contribute
  // to the tie correction.
  const total = (n * (n - 1)) / 2
  const denom = Math.sqrt(total * (total - tiedY))
  if (denom === 0) return 0
  return (concordant - discordant) / denom
}

const checkMonotonic = (
  metrics: readonly TileMetrics[],
  signal: Extract<Signal, { kind: 'monotonic' }>,
): CheckResult => {
  const ordered = [...metrics].sort((a, b) => a.tileIndex - b.tileIndex)
  const values = ordered.map(m => axisOf(m, signal.axis))
  const tau = kendallTau(values)
  const minTau = signal.minTau ?? 0.6
  const oriented = signal.direction === 'increasing' ? tau : -tau
  const pass = oriented >= minTau
  return {
    signal,
    pass,
    value: tau,
    details: `tau=${fmt(tau)} (want ${signal.direction}, min ±${minTau}) · values=${values.map(fmt).join(',')}`,
  }
}

const checkDistinctness = (
  metrics: readonly TileMetrics[],
  signal: Extract<Signal, { kind: 'distinctness' }>,
): CheckResult => {
  const ordered = [...metrics].sort((a, b) => a.tileIndex - b.tileIndex)
  const values = ordered.map(m => axisOf(m, signal.axis))
  const deltas: number[] = []
  for (let i = 1; i < values.length; i++) {
    deltas.push(Math.abs(values[i]! - values[i - 1]!))
  }
  const minDelta = deltas.length > 0 ? Math.min(...deltas) : 0
  const pass = minDelta >= signal.minPairwiseDelta
  return {
    signal,
    pass,
    value: minDelta,
    details: `minPairwiseDelta=${fmt(minDelta)} (want >=${signal.minPairwiseDelta}) · deltas=${deltas.map(fmt).join(',')}`,
  }
}

const checkCoverage = (
  metrics: readonly TileMetrics[],
  signal: Extract<Signal, { kind: 'coverage' }>,
): CheckResult => {
  const targets = signal.tileIndex === undefined
    ? metrics
    : metrics.filter(m => m.tileIndex === signal.tileIndex)
  if (targets.length === 0) {
    return { signal, pass: false, details: `no tile matches index ${signal.tileIndex}` }
  }
  const failing: string[] = []
  for (const m of targets) {
    if (signal.min !== undefined && m.coverage < signal.min) {
      failing.push(`tile ${m.tileIndex}: coverage=${fmt(m.coverage)} < min ${signal.min}`)
    }
    if (signal.max !== undefined && m.coverage > signal.max) {
      failing.push(`tile ${m.tileIndex}: coverage=${fmt(m.coverage)} > max ${signal.max}`)
    }
  }
  return {
    signal,
    pass: failing.length === 0,
    details: failing.length === 0
      ? `coverage in range for ${targets.length} tile(s)`
      : failing.join(' · '),
  }
}

const checkVariance = (
  metrics: readonly TileMetrics[],
  signal: Extract<Signal, { kind: 'variance' }>,
): CheckResult => {
  const m = metrics.find(x => x.tileIndex === signal.tileIndex)
  if (!m) return { signal, pass: false, details: `no tile at index ${signal.tileIndex}` }
  const v = axisOf(m, signal.axis)
  const minFail = signal.min !== undefined && v < signal.min
  const maxFail = signal.max !== undefined && v > signal.max
  const pass = !minFail && !maxFail
  return {
    signal, pass, value: v,
    details: `tile ${m.tileIndex} ${signal.axis}=${fmt(v)} (min=${signal.min ?? '-'}, max=${signal.max ?? '-'})`,
  }
}

const checkHueWithin = (
  metrics: readonly TileMetrics[],
  signal: Extract<Signal, { kind: 'hue-within' }>,
): CheckResult => {
  const m = metrics.find(x => x.tileIndex === signal.tileIndex)
  if (!m) return { signal, pass: false, details: `no tile at index ${signal.tileIndex}` }
  // Circular distance on the [0, 360) hue wheel.
  const raw = Math.abs(m.hueDeg - signal.expectedHueDeg) % 360
  const dist = raw > 180 ? 360 - raw : raw
  const pass = dist <= signal.toleranceDeg
  return {
    signal, pass, value: dist,
    details: `tile ${m.tileIndex} hue=${fmt(m.hueDeg)}°, expected ${signal.expectedHueDeg}° ±${signal.toleranceDeg}° · distance=${fmt(dist)}°`,
  }
}

const checkLuminanceWithin = (
  metrics: readonly TileMetrics[],
  signal: Extract<Signal, { kind: 'luminance-within' }>,
): CheckResult => {
  const m = metrics.find(x => x.tileIndex === signal.tileIndex)
  if (!m) return { signal, pass: false, details: `no tile at index ${signal.tileIndex}` }
  const pass = m.meanLuminance >= signal.min && m.meanLuminance <= signal.max
  return {
    signal, pass, value: m.meanLuminance,
    details: `tile ${m.tileIndex} luminance=${fmt(m.meanLuminance)} (want ${signal.min}..${signal.max})`,
  }
}

const checkDistinctFrom = (
  metrics: readonly TileMetrics[],
  signal: Extract<Signal, { kind: 'distinct-from' }>,
): CheckResult => {
  const a = metrics.find(x => x.tileIndex === signal.a)
  const b = metrics.find(x => x.tileIndex === signal.b)
  if (!a || !b) {
    return { signal, pass: false, details: `missing tile indices (${signal.a}, ${signal.b})` }
  }
  const delta = Math.abs(axisOf(a, signal.axis) - axisOf(b, signal.axis))
  const pass = delta >= signal.minDelta
  return {
    signal, pass, value: delta,
    details: `|${signal.axis}(${signal.a}) - ${signal.axis}(${signal.b})| = ${fmt(delta)} (want >=${signal.minDelta})`,
  }
}
