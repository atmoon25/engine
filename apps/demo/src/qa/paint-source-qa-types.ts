/**
 * Shared types for the PaintSource QA harness.
 *
 * Scenarios are deterministic checks of the BrushCoverageMask ×
 * PaintSource × Composite stroke pivot. Each scenario produces a
 * structured {@link PaintSourceQAScenarioResult} with pass/fail
 * assertions and optional pixel-level metrics. The aggregate is a
 * {@link PaintSourceQAReport}.
 *
 * Types are plain data — no runtime dependencies — so the report can
 * be serialized as JSON and the global hook can be driven from
 * Codex / Playwright without instantiating the full demo runtime.
 */

/** Stable scenario identifier used by the global runScenario API. */
export type PaintSourceQAScenarioId = string

/** Coarse grouping for the QA panel sidebar. */
export type PaintSourceQACategory =
  | 'stroke-basics'
  | 'sampling-space'
  | 'image-texture'
  | 'selected-region'
  | 'bucket-fill'
  | 'cancel'
  | 'brush-assets'
  | 'texture-library'
  | 'dynamic-paint'

export type PaintSourceQAAssertionResult = {
  readonly name: string
  readonly passed: boolean
  /** Optional human-readable detail when an assertion fails. */
  readonly message?: string
}

export type PaintSourceQAMetrics = {
  /** Non-transparent pixels written across all touched tiles. */
  readonly changedPixelCount?: number
  /** Worst per-pixel `max(g,b) - r * 0.10` value, when meaningful. */
  readonly maxFringeScore?: number
  /** Pixels where preview ≠ committed final (preview-non-zero only). */
  readonly previewFinalMismatchPixels?: number
  /** Non-transparent pixels written outside the active mask, if any. */
  readonly outsideMaskPaintedPixels?: number
  /** Total absolute byte delta between two scenario tiles. */
  readonly sampledByteDelta?: number
}

export type PaintSourceQAScenarioMeta = {
  readonly id: PaintSourceQAScenarioId
  readonly name: string
  readonly category: PaintSourceQACategory
  readonly description: string
}

export type PaintSourceQAScenarioResult = PaintSourceQAScenarioMeta & {
  readonly passed: boolean
  readonly assertions: readonly PaintSourceQAAssertionResult[]
  readonly metrics?: PaintSourceQAMetrics
  /** Optional small RGBA8 image (row-major top-down) for the panel UI. */
  readonly thumbnail?: PaintSourceQAThumbnail
  /** Wall-clock ms spent inside the scenario function. */
  readonly durationMs: number
  /**
   * Captured when the scenario function threw before completing —
   * the harness still returns a result, but with passed=false.
   */
  readonly errorMessage?: string
}

export type PaintSourceQAThumbnail = {
  readonly width: number
  readonly height: number
  /** Row-major top-down RGBA8. Length === width * height * 4. */
  readonly rgba: Uint8Array
}

export type PaintSourceQAReport = {
  readonly passed: boolean
  readonly total: number
  readonly passedCount: number
  readonly failedCount: number
  readonly scenarios: readonly PaintSourceQAScenarioResult[]
  /** ISO timestamp at the start of runAll(). */
  readonly generatedAt: string
  /** ms taken by runAll(). */
  readonly durationMs: number
}

/** Public global API exposed at `window.__PAINT_SOURCE_QA__`. */
export type PaintSourceQAGlobal = {
  /** Run every registered scenario and collect a report. */
  runAll(): Promise<PaintSourceQAReport>
  /** Run a single scenario by id. */
  runScenario(id: PaintSourceQAScenarioId): Promise<PaintSourceQAScenarioResult>
  /** Static metadata for every registered scenario. */
  listScenarios(): readonly PaintSourceQAScenarioMeta[]
}
