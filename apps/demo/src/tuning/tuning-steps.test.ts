import { describe, expect, it } from 'vitest'
import { TUNING_STEPS, getTuningStep } from './tuning-steps.js'
import { TUNING_SCENARIOS, getTuningScenario } from './tuning-scenarios.js'
import {
  STEP_PSQA_SCENARIOS, allReferencedPsqaIds, isKnownPsqaId,
} from './tuning-step-psqa-map.js'
import {
  STEP_EVAL_INTENTS, allReferencedEvalIntentIds, isKnownEvalIntent,
} from './tuning-step-eval-map.js'
import {
  STEP_VTEST_ROWS, allReferencedVtestRowKeys,
} from './tuning-step-vtest-map.js'

describe('tuning step registry completeness', () => {
  it('exposes at least one step per phase', () => {
    const phases = new Set(TUNING_STEPS.map(s => s.phase))
    expect(phases.has('individual')).toBe(true)
    expect(phases.has('interaction')).toBe(true)
    expect(phases.has('combined')).toBe(true)
    expect(phases.has('export')).toBe(true)
  })

  it('every step id is unique', () => {
    const ids = TUNING_STEPS.map(s => s.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('getTuningStep resolves every registered step', () => {
    for (const step of TUNING_STEPS) {
      expect(getTuningStep(step.id)).toBe(step)
    }
  })

  it('every step.scenarios reference resolves to a registered scenario', () => {
    for (const step of TUNING_STEPS) {
      for (const ref of step.scenarios) {
        expect(getTuningScenario(ref)).toBeDefined()
      }
    }
  })

  const REQUIRED_INDIVIDUAL_STEP_IDS = [
    'setup-baseline',
    'brush-size',
    'brush-spacing',
    'brush-hardness',
    'brush-smoothing',
    'brush-texture',
    'custom-tip',
    'paintsource-solid-gradient-rainbow',
    'paintsource-pattern-image',
    'sampling-spaces',
    'constraints-regions',
    'watercolor-flow',
    'watercolor-wetness',
    'watercolor-drying',
    'watercolor-edge-darkening',
    'paper-surface',
    'eraser-composite-history',
  ] as const

  it.each(REQUIRED_INDIVIDUAL_STEP_IDS)('individual step %s exists', stepId => {
    expect(getTuningStep(stepId)).toBeDefined()
  })

  const REQUIRED_COMBINED_STEP_IDS = [
    'combined-rainbow-watercolor-rough-paper-step',
    'combined-two-tone-stamp-watercolor-custom-tip-step',
    'combined-region-fill-constrained-brush-step',
    'combined-document-pattern-document-texture-step',
    'combined-stroke-rainbow-per-stroke-texture-step',
    'combined-boss-fight-step',
  ] as const

  it.each(REQUIRED_COMBINED_STEP_IDS)('combined step %s exists', stepId => {
    expect(getTuningStep(stepId)).toBeDefined()
  })
})

describe('tuning scenario registry completeness', () => {
  it('every scenario id is unique', () => {
    const ids = TUNING_SCENARIOS.map(s => s.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  const REQUIRED_COMBINED_SCENARIOS = [
    'combined-rainbow-watercolor-rough-paper',
    'combined-two-tone-stamp-watercolor-custom-tip',
    'combined-region-fill-constrained-brush',
    'combined-document-pattern-document-texture',
    'combined-stroke-rainbow-per-stroke-texture',
    'combined-boss-fight',
  ] as const

  it.each(REQUIRED_COMBINED_SCENARIOS)('combined scenario %s exists', id => {
    expect(getTuningScenario(id)).toBeDefined()
  })

  it('paint-source-qa delegates point at known scenario ids', async () => {
    const { listScenarios } = await import('../qa/paint-source-scenarios.js')
    const knownPsqaIds = new Set(listScenarios().map(s => s.id))
    for (const scenario of TUNING_SCENARIOS) {
      if (scenario.delegate?.kind === 'paint-source-qa') {
        expect(knownPsqaIds.has(scenario.delegate.scenarioId)).toBe(true)
      }
    }
  })
})

describe('step → PSQA scenario map', () => {
  it('every step id in the map resolves to a registered step', () => {
    for (const stepId of Object.keys(STEP_PSQA_SCENARIOS)) {
      expect(getTuningStep(stepId), `step ${stepId} resolves`).toBeDefined()
    }
  })

  it('every PSQA scenario id referenced from any step is a real scenario', () => {
    for (const id of allReferencedPsqaIds()) {
      expect(isKnownPsqaId(id), `psqa scenario ${id} resolves`).toBe(true)
    }
  })
})

describe('step → eval intent map', () => {
  it('every step id in the map resolves to a registered step', () => {
    for (const stepId of Object.keys(STEP_EVAL_INTENTS)) {
      expect(getTuningStep(stepId), `step ${stepId} resolves`).toBeDefined()
    }
  })

  it('every eval intent id referenced from any step is registered', () => {
    for (const id of allReferencedEvalIntentIds()) {
      expect(isKnownEvalIntent(id), `eval intent ${id} resolves`).toBe(true)
    }
  })
})

describe('step → visual-tests row map', () => {
  it('every step id in the map resolves to a registered step', () => {
    for (const stepId of Object.keys(STEP_VTEST_ROWS)) {
      expect(getTuningStep(stepId), `step ${stepId} resolves`).toBeDefined()
    }
  })

  it('referenced row keys all use the section::name format', () => {
    for (const key of allReferencedVtestRowKeys()) {
      expect(key.includes('::'), `row key ${key} uses section::name`).toBe(true)
    }
  })
})
