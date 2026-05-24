/**
 * Brush Evaluation System — shared types.
 *
 * The evaluation loop is:
 *   intent registry ▸ scenario render ▸ per-tile metrics ▸ checks ▸ verdict ▸ report.
 *
 * These types are the contract between the pieces; all modules under
 * `apps/demo/src/eval/` consume or produce them. Keep them plain data —
 * no runtime imports — so the report module can serialise them as JSON
 * and the CLI can read them back without needing the browser runtime.
 */

export type EvalFamily =
  | 'watercolor'
  | 'stamp'
  | 'path'
  | 'shape'
  | 'texture'
  | 'dynamics'
  | 'composite'
  | 'starter-brush'

export type MetricAxis =
  | 'meanLuminance'
  | 'meanR'
  | 'meanG'
  | 'meanB'
  | 'coverage'
  | 'luminanceStdDev'
  | 'hueDeg'
  | 'saturation'

/** Machine-checkable expectation about how a sweep should behave. */
export type Signal =
  | {
      readonly kind: 'monotonic'
      readonly axis: MetricAxis
      readonly direction: 'increasing' | 'decreasing'
      /** Kendall's tau minimum for "monotonic enough" (default 0.6). */
      readonly minTau?: number
      readonly note?: string
    }
  | {
      readonly kind: 'distinctness'
      readonly axis: MetricAxis
      /** Minimum pairwise absolute delta between consecutive tiles. */
      readonly minPairwiseDelta: number
      readonly note?: string
    }
  | {
      readonly kind: 'coverage'
      /** If omitted, applies to every tile. */
      readonly tileIndex?: number
      readonly min?: number
      readonly max?: number
      readonly note?: string
    }
  | {
      readonly kind: 'variance'
      readonly tileIndex: number
      readonly axis: MetricAxis
      readonly min?: number
      readonly max?: number
      readonly note?: string
    }
  | {
      readonly kind: 'hue-within'
      readonly tileIndex: number
      readonly expectedHueDeg: number
      readonly toleranceDeg: number
      readonly note?: string
    }
  | {
      readonly kind: 'luminance-within'
      readonly tileIndex: number
      readonly min: number
      readonly max: number
      readonly note?: string
    }
  | {
      readonly kind: 'distinct-from'
      /** Two tile indices whose metrics on `axis` must differ by at least `minDelta`. */
      readonly a: number
      readonly b: number
      readonly axis: MetricAxis
      readonly minDelta: number
      readonly note?: string
    }

/** A documented intention for one setting/row. The source of truth. */
export type EvalIntent = {
  readonly id: string
  readonly section: string
  readonly setting: string
  readonly family: EvalFamily
  readonly intention: string
  readonly varies: readonly string[]
  readonly fixed: readonly string[]
  readonly sweepValues: readonly (number | string)[]
  readonly signals: readonly Signal[]
  readonly visualReview: readonly string[]
  readonly knownLimitations?: readonly string[]
}

export type TileMetrics = {
  readonly tileIndex: number
  readonly label: string
  readonly meanR: number
  readonly meanG: number
  readonly meanB: number
  readonly meanLuminance: number
  readonly coverage: number
  readonly luminanceStdDev: number
  readonly hueDeg: number
  readonly saturation: number
  readonly sampleCount: number
}

export type CheckResult = {
  readonly signal: Signal
  readonly pass: boolean
  readonly details: string
  readonly value?: number
}

export type Verdict = 'PASS' | 'PARTIAL' | 'FAIL' | 'UNCLEAR'

export type ScenarioResult = {
  readonly intentId: string
  readonly verdict: Verdict
  readonly renderOk: boolean
  readonly metrics: readonly TileMetrics[]
  readonly checks: readonly CheckResult[]
  readonly notes?: string
  readonly renderError?: string
  readonly durationMs: number
}

export type RunOptions = {
  readonly fast?: boolean
  readonly families?: readonly EvalFamily[]
  readonly scenarioIds?: readonly string[]
}

export type RunProgress = {
  readonly total: number
  readonly completed: number
  readonly currentIntentId?: string
  readonly verdictCounts: Record<Verdict, number>
}

export type ReportPayload = {
  readonly generatedAt: string
  readonly fast: boolean
  readonly results: readonly ScenarioResult[]
  readonly intents: readonly EvalIntent[]
}

/** Exposed on `window.__BRUSH_EVAL__` so the CLI can drive the panel. */
export type BrushEvalGlobal = {
  readonly status: 'idle' | 'running' | 'done'
  readonly progress: RunProgress
  readonly results: readonly ScenarioResult[]
  runAll(options?: RunOptions): Promise<readonly ScenarioResult[]>
  run(intentId: string, options?: RunOptions): Promise<ScenarioResult>
  getReport(): ReportPayload
  listIntents(): readonly EvalIntent[]
  renderMarkdown(payload: ReportPayload): string
  renderJson(payload: ReportPayload): string
}
