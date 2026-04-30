/**
 * Engine Tuning Wizard — step registry.
 *
 * Steps are declarative data; the wizard renders them through a
 * single template. New steps land here, no UI changes required. The
 * pipeline-stage badge groups every step into the same six-stage
 * framework documented in `docs/paint-application-pipeline.md`.
 */

import type { TuningStep } from './tuning-types.js'
import {
  STEPS_PHASE_INDIVIDUAL,
} from './tuning-steps-individual.js'
import {
  STEPS_PHASE_INTERACTION,
} from './tuning-steps-interaction.js'
import {
  STEPS_PHASE_COMBINED,
} from './tuning-steps-combined.js'
import {
  STEPS_PHASE_EXPORT,
} from './tuning-steps-export.js'

export const TUNING_STEPS: readonly TuningStep[] = [
  ...STEPS_PHASE_INDIVIDUAL,
  ...STEPS_PHASE_INTERACTION,
  ...STEPS_PHASE_COMBINED,
  ...STEPS_PHASE_EXPORT,
]

const STEP_INDEX: ReadonlyMap<string, TuningStep> = new Map(
  TUNING_STEPS.map(s => [s.id, s] as const),
)

export const getTuningStep = (id: string): TuningStep | undefined =>
  STEP_INDEX.get(id)

export const FIRST_STEP_ID: string = TUNING_STEPS[0]?.id ?? 'setup-baseline'
