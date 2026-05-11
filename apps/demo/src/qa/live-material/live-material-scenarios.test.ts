import { describe, expect, it } from 'vitest'
import { runAll, runScenario } from './live-material-harness.js'
import { LIVE_MATERIAL_SCENARIOS, listLiveMaterialScenarios } from './live-material-scenarios.js'

const expectedIds = [
  'acrylic-blank-low-flow',
  'acrylic-blank-high-flow',
  'acrylic-low-load-runs-dry',
  'acrylic-high-load-long-stroke',
  'acrylic-high-body-height',
  'acrylic-over-wet-thin-blend',
  'acrylic-over-wet-thick-partial-smear',
  'acrylic-over-tacky-drag',
  'acrylic-over-dry-thin-layer',
  'acrylic-dry-brush-over-dry-thick',
  'acrylic-wet-tacky-dry-lifecycle',
  'oil-blank-low-flow',
  'oil-blank-high-flow',
  'oil-low-load-runs-dry',
  'oil-high-load-long-stroke',
  'oil-high-body-height',
  'oil-over-wet-thin-mix',
  'oil-over-wet-thick-smear',
  'oil-high-pickup-color-carry',
  'oil-dry-brush-through-wet-thick',
  'oil-blender-existing-paint',
  'oil-remains-workable',
  'oil-vs-acrylic-blank',
  'oil-vs-acrylic-over-wet-thick',
  'oil-vs-acrylic-dry-brush-over-ridges',
]

describe('Live Material QA scenario registry', () => {
  it('lists the Phase 1 oil, acrylic, and comparison scenario ids', () => {
    expect(listLiveMaterialScenarios().map(s => s.id)).toEqual(expectedIds)
  })

  it('keeps every scenario UX-oriented and diagnostic-ready', () => {
    for (const scenario of LIVE_MATERIAL_SCENARIOS) {
      expect(scenario.userExpectation.length).toBeGreaterThan(0)
      expect(scenario.failureSigns.length).toBeGreaterThan(0)
      expect(scenario.requiredDebugViews.length).toBeGreaterThan(0)
      expect(scenario.setup.brush.length).toBeGreaterThan(0)
      expect(scenario.setup.paintSourceDescription.length).toBeGreaterThan(0)
      expect(scenario.setup.strokePatternDescription.length).toBeGreaterThan(0)
      expect(scenario.status).toBe('not_implemented')
    }
  })
})

describe('Live Material QA harness', () => {
  it('returns a structured not_implemented result for registered scenarios', async () => {
    const result = await runScenario('oil-blank-high-flow')
    expect(result.scenarioId).toBe('oil-blank-high-flow')
    expect(result.status).toBe('not_implemented')
    expect(result.expected.length).toBeGreaterThan(0)
    expect(result.failureSigns.length).toBeGreaterThan(0)
    expect(result.requiredDebugViews.length).toBeGreaterThan(0)
    expect(result.metrics?.finalMaterialSimulationImplemented).toBe(false)
  })

  it('runAll completes without throwing', async () => {
    const report = await runAll()
    expect(report.total).toBe(expectedIds.length)
    expect(report.counts.not_implemented).toBe(expectedIds.length)
    expect(report.status).toBe('not_implemented')
  })
})
