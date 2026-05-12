/**
 * Shared data shapes for the Phase 1 Live Material QA harness.
 *
 * These types intentionally describe UX expectations and diagnostic
 * placeholders only. They do not model oil/acrylic simulation internals;
 * future phases can add renderer-backed observations while preserving the
 * public global contract used by Playwright and AI review loops.
 */

export type LiveMaterialScenarioId = string

export type LiveMaterialFamily = 'watercolor' | 'oil' | 'acrylic' | 'comparison' | 'smudge'

export type LiveMaterialStage =
  | 'blank-deposit'
  | 'height-lighting'
  | 'surface-interaction'
  | 'drying-lifecycle'
  | 'comparison'
  | 'combined'

export type LiveMaterialSurfaceState =
  | 'blank'
  | 'wet-thin'
  | 'wet-thick'
  | 'tacky'
  | 'dry-thin'
  | 'dry-thick'
  | 'ridged'

export type LiveMaterialPaintSourceKind = 'solid' | 'gradient' | 'rainbow' | 'pattern' | 'image'

export type LiveMaterialStrokePattern =
  | 'single-stroke'
  | 'straight'
  | 'pressure-ramp'
  | 'crossing-stroke'
  | 'scrub'
  | 's-curve'
  | 'two-pass'

export type LiveMaterialDebugViewId =
  | 'color'
  | 'coverage'
  | 'height'
  | 'normal'
  | 'lit-composite'
  | 'wetness'
  | 'workability'
  | 'dryness'
  | 'tackiness'
  | 'pickup'
  | 'surface-state'
  | 'preview-final-diff'

export type LiveMaterialScenarioStatus = 'pass' | 'warning' | 'fail' | 'not_implemented'

export type LiveMaterialQAThumbnail = {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array | readonly number[]
}

export type LiveMaterialScenarioThumbnails = {
  readonly normal: LiveMaterialQAThumbnail
  readonly debugViews: Partial<Record<LiveMaterialDebugViewId, LiveMaterialQAThumbnail>>
}

export type LiveMaterialScenarioSetup = {
  readonly surfaceState: LiveMaterialSurfaceState
  readonly brush: string
  readonly paintSource: LiveMaterialPaintSourceKind
  readonly paintSourceDescription: string
  readonly strokePattern: LiveMaterialStrokePattern
  readonly strokePatternDescription: string
  readonly controls?: Readonly<Record<string, number | string | boolean>>
}

export type LiveMaterialScenarioMeta = {
  readonly id: LiveMaterialScenarioId
  readonly title: string
  readonly material: LiveMaterialFamily
  readonly stage: LiveMaterialStage
  readonly surfaceState: LiveMaterialSurfaceState
}

export type LiveMaterialScenario = LiveMaterialScenarioMeta & {
  readonly setup: LiveMaterialScenarioSetup
  readonly userExpectation: readonly string[]
  readonly failureSigns: readonly string[]
  readonly requiredDebugViews: readonly LiveMaterialDebugViewId[]
  readonly status: LiveMaterialScenarioStatus
}

export type LiveMaterialScenarioResult = {
  readonly scenarioId: LiveMaterialScenarioId
  readonly status: LiveMaterialScenarioStatus
  readonly summary: string
  readonly expected: readonly string[]
  readonly observed: readonly string[]
  readonly failureSigns: readonly string[]
  readonly requiredDebugViews: readonly LiveMaterialDebugViewId[]
  readonly thumbnails?: LiveMaterialScenarioThumbnails
  readonly screenshots?: Readonly<Record<string, string>>
  readonly metrics?: Readonly<Record<string, number | boolean | string>>
  readonly nextAction?: string
  readonly durationMs: number
}

export type LiveMaterialQAReport = {
  readonly generatedAt: string
  readonly status: LiveMaterialScenarioStatus
  readonly total: number
  readonly counts: Readonly<Record<LiveMaterialScenarioStatus, number>>
  readonly scenarios: readonly LiveMaterialScenarioResult[]
  readonly durationMs: number
}

export type LiveMaterialCaptureResult = {
  readonly scenarioId: LiveMaterialScenarioId
  readonly status: LiveMaterialScenarioStatus
  readonly artifactPath?: string
  readonly result: LiveMaterialScenarioResult
}

export type LiveMaterialQAGlobal = {
  listScenarios(): readonly LiveMaterialScenarioMeta[]
  runScenario(id: LiveMaterialScenarioId): Promise<LiveMaterialScenarioResult>
  runAll(): Promise<LiveMaterialQAReport>
  captureScenario?(id: LiveMaterialScenarioId): Promise<LiveMaterialCaptureResult>
}
