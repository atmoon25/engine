import { describe, expect, it } from 'vitest'
import { allDemoPresets } from '../brushes/families.js'
import { TUNING_LABS } from './tuning-labs.js'
import { getTuningStep, TUNING_STEPS } from './tuning-steps.js'

const PRESET_IDS = new Set(allDemoPresets.map(p => p.id))

describe('tuning labs', () => {
  it('every lab references a real brush preset id', () => {
    for (const [stepId, lab] of Object.entries(TUNING_LABS)) {
      expect(PRESET_IDS.has(lab.basePresetId), `${stepId} → ${lab.basePresetId}`).toBe(true)
    }
  })

  it('every lab targets a known step id', () => {
    for (const stepId of Object.keys(TUNING_LABS)) {
      expect(getTuningStep(stepId), `step ${stepId} resolves`).toBeDefined()
    }
  })

  it('every lab has at least one strip', () => {
    for (const [stepId, lab] of Object.entries(TUNING_LABS)) {
      expect(lab.strips.length, `${stepId} strips`).toBeGreaterThan(0)
    }
  })

  it('every strip control id is unique within its strip', () => {
    for (const [stepId, lab] of Object.entries(TUNING_LABS)) {
      for (const strip of lab.strips) {
        const ids = strip.controls.map(c => c.id)
        expect(new Set(ids).size, `${stepId}/${strip.id} duplicate controls`).toBe(ids.length)
      }
    }
  })

  it('watercolor labs use a watercolor-family base preset', () => {
    for (const [stepId, lab] of Object.entries(TUNING_LABS)) {
      if (lab.layer !== 'watercolor') continue
      const preset = allDemoPresets.find(p => p.id === lab.basePresetId)
      expect(preset, `${stepId} preset`).toBeDefined()
      expect(preset!.material?.family, `${stepId} family`).toBe('watercolor')
    }
  })

  it('every individual / interaction / combined step has a lab', () => {
    const stepsWithoutLabs: string[] = []
    for (const step of TUNING_STEPS) {
      if (step.phase === 'export') continue
      if (!TUNING_LABS[step.id]) stepsWithoutLabs.push(step.id)
    }
    expect(stepsWithoutLabs, `steps missing labs: ${stepsWithoutLabs.join(', ')}`).toEqual([])
  })
})
