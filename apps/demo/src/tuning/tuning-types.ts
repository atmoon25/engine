/**
 * Engine Tuning Wizard — shared data model.
 *
 * The wizard is config-driven: every step, scenario, and QA check is
 * declarative data so adding new tuning content is a registry edit
 * rather than a UI change. Persistence (`TuningSessionState`) is
 * separate from content (`TuningStep`, `TuningScenario`) so saved
 * progress survives content additions.
 */

export type TuningStatus =
  | 'not_started'
  | 'in_progress'
  | 'passed'
  | 'warning'
  | 'failed'
  | 'needs_revisit'
  | 'complete'

export type TuningPhase = 'individual' | 'interaction' | 'combined' | 'export'

export type PipelineStage =
  | 'coverage'
  | 'paintSource'
  | 'constraint'
  | 'material'
  | 'surface'
  | 'composite'
  | 'history'
  | 'combined'

export type QaCheckResult = 'unchecked' | 'pass' | 'warning' | 'fail'

export type TuningQaCheck = {
  readonly id: string
  readonly label: string
  readonly description?: string
}

/**
 * Declarative description of a tuning control. The wizard renders a
 * widget per `kind`. Controls with `wired: false` render as a
 * documented placeholder so the user can see the surface area without
 * being misled into thinking the slider applies live.
 */
export type TuningControl =
  | {
      readonly kind: 'slider'
      readonly id: string
      readonly label: string
      readonly min: number
      readonly max: number
      readonly step: number
      readonly defaultValue: number
      readonly helper?: string
      readonly unit?: string
      readonly wired?: boolean
    }
  | {
      readonly kind: 'select'
      readonly id: string
      readonly label: string
      readonly options: readonly { value: string; label: string }[]
      readonly defaultValue: string
      readonly helper?: string
      readonly wired?: boolean
    }
  | {
      readonly kind: 'toggle'
      readonly id: string
      readonly label: string
      readonly defaultValue: boolean
      readonly helper?: string
      readonly wired?: boolean
    }
  | {
      readonly kind: 'color'
      readonly id: string
      readonly label: string
      readonly defaultValue: string
      readonly helper?: string
      readonly wired?: boolean
    }

export type TuningControlGroup = {
  readonly id: string
  readonly title: string
  readonly description?: string
  readonly controls: readonly TuningControl[]
}

/**
 * Reference to a scenario id in the wizard's scenario registry. We use
 * id-references rather than inline scenarios so several steps can
 * point at the same scenario without copying its body, and the
 * scenario registry test can enforce that every reference resolves.
 */
export type TuningScenarioRef = string

export type TuningStep = {
  readonly id: string
  readonly phase: TuningPhase
  readonly title: string
  readonly stage: PipelineStage
  readonly summary: string
  readonly whyItMatters: string
  readonly whatToLookFor: readonly string[]
  readonly idealResult: readonly string[]
  readonly commonProblems: readonly string[]
  readonly controlGroups: readonly TuningControlGroup[]
  readonly scenarios: readonly TuningScenarioRef[]
  readonly qaChecks: readonly TuningQaCheck[]
  readonly debugOverlays: readonly TuningDebugOverlay[]
  /**
   * IDs of PaintSource QA scenarios (from
   * `apps/demo/src/qa/paint-source-scenarios.ts`) that the wizard
   * should surface inline on this step. The wizard runs them in-
   * process and shows pass/fail + thumbnails so the user can
   * validate the step without leaving the wizard.
   */
  readonly psqaScenarios?: readonly string[]
}

export type TuningDebugOverlay = {
  readonly id: string
  readonly label: string
  readonly description?: string
  /**
   * `false` (or omitted) renders the toggle disabled with a "not
   * wired yet" label so the export still captures the user's intent
   * without the wizard pretending the overlay is live.
   */
  readonly wired?: boolean
}

export type TuningScenarioCategory = 'focus' | 'interaction' | 'combined' | 'boss'

export type TuningScenario = {
  readonly id: string
  readonly title: string
  readonly category: TuningScenarioCategory
  readonly systemsCovered: readonly PipelineStage[]
  readonly description: string
  readonly whyTricky?: string
  readonly expectedBehavior: readonly string[]
  readonly failureSigns: readonly string[]
  readonly recommendedOverlays: readonly string[]
  /**
   * Optional reference to an existing in-repo scenario. When set, the
   * wizard wires a "Run scenario" button that delegates to the
   * relevant harness (PaintSource QA, visual tests, etc.). Unwired
   * scenarios still render their cards — the user marks pass/fail
   * manually.
   */
  readonly delegate?: TuningScenarioDelegate
}

export type TuningScenarioDelegate =
  | { readonly kind: 'paint-source-qa'; readonly scenarioId: string }
  | { readonly kind: 'visual-test'; readonly basePresetId?: string }
  | { readonly kind: 'manual' }

export type TuningSavedVariant = {
  readonly id: string
  readonly name: string
  readonly savedAt: string
  readonly tunedConfig: Record<string, unknown>
  readonly notes?: string
}

export type TuningSessionState = {
  readonly version: 1
  activeStepId: string
  stepStatuses: Record<string, TuningStatus>
  qaResults: Record<string, Record<string, QaCheckResult>>
  notes: Record<string, string>
  scenarioResults: Record<string, TuningScenarioResultEntry>
  tunedConfig: Record<string, unknown>
  savedVariants: TuningSavedVariant[]
  enabledOverlays: Record<string, boolean>
}

export type TuningScenarioResultEntry = {
  readonly status: 'unchecked' | 'pass' | 'warning' | 'fail'
  readonly notes?: string
  readonly recordedAt?: string
}

export const TUNING_STATUS_LABELS: Readonly<Record<TuningStatus, string>> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  passed: 'Passed',
  warning: 'Warning',
  failed: 'Failed',
  needs_revisit: 'Needs revisit',
  complete: 'Complete',
}

export const PIPELINE_STAGE_LABELS: Readonly<Record<PipelineStage, string>> = {
  coverage: 'Coverage',
  paintSource: 'PaintSource',
  constraint: 'Constraint',
  material: 'Material',
  surface: 'Surface',
  composite: 'Composite',
  history: 'History',
  combined: 'Combined',
}

export const TUNING_PHASE_LABELS: Readonly<Record<TuningPhase, string>> = {
  individual: 'Phase 1 — Individual Systems',
  interaction: 'Phase 2 — Interactions',
  combined: 'Phase 3 — Combined Confidence Tests',
  export: 'Phase 4 — Final Review / Export',
}
