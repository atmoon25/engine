import { describe, it, expect } from 'vitest'
import { listScenarios, runAll, runScenario } from './paint-source-scenarios.js'
import type { PaintSourceQAScenarioId } from './paint-source-qa-types.js'

const REQUIRED_SCENARIO_IDS: readonly PaintSourceQAScenarioId[] = [
  'solid-red-stroke',
  'rainbow-document-stroke',
  'stripes-document-stroke',
  'image-texture-document-stroke',
  'document-vs-stroke-gradient',
  'document-vs-stamp-pattern',
  'stroke-space-phase-reset',
  'stamp-space-repeat-per-dab',
  'image-texture-document',
  'image-texture-stroke',
  'image-texture-stamp',
  'coloring-page-rainbow-region-brush',
  'coloring-page-image-region-brush',
  'coloring-page-region-boundary-cross',
  'bucket-fill-region-lock-on',
  'bucket-fill-region-lock-off',
  'bucket-fill-outside-region-blocks',
  'paint-source-stroke-cancel',
  'region-brush-cancel',
  'textured-rainbow-stroke',
  'custom-tip-solid-stroke',
  'custom-tip-image-texture-stroke',
  'textured-region-brush',
  'document-texture-rainbow-stroke',
  'document-texture-two-stroke-alignment',
  'document-texture-region-brush',
  'rolling-texture-rejected',
  // Brush texture library + visual quality pass — one scenario per
  // procedural built-in, plus four cross-cutting scenarios.
  'texture-library-grain',
  'texture-library-paper-grain',
  'texture-library-chalk',
  'texture-library-crayon',
  'texture-library-weave',
  'texture-library-canvas',
  'texture-library-dots',
  'texture-library-speckle',
  'texture-library-sponge',
  'texture-library-hatch',
  'texture-library-crosshatch',
  'texture-scale-small-vs-large',
  'texture-document-alignment',
  'texture-per-stroke-divergence',
  'texture-per-stroke-direction',
  'texture-per-stamp-repeat',
  'texture-region-clipping',
  'texture-solid-vs-rainbow',
  // Dynamic PaintSource presets — make color while drawing magical.
  'dynamic-paint-rainbow-trail',
  'dynamic-paint-fire-trail',
  'dynamic-paint-ocean-trail',
  'dynamic-paint-sunset-trail',
  'dynamic-paint-two-tone-marker',
  'dynamic-paint-directional-two-tone',
  'dynamic-paint-tricolor-crayon',
  'dynamic-paint-candy-stripe',
  'dynamic-paint-edge-highlight',
  'dynamic-paint-sampling-space-comparison',
]

describe('paint-source QA scenario registry', () => {
  it('exposes all required scenario ids', () => {
    const ids = listScenarios().map(s => s.id)
    for (const required of REQUIRED_SCENARIO_IDS) {
      expect(ids).toContain(required)
    }
  })

  it('every scenario has a stable name + category + description', () => {
    const scenarios = listScenarios()
    expect(scenarios.length).toBe(REQUIRED_SCENARIO_IDS.length)
    for (const s of scenarios) {
      expect(s.id.length).toBeGreaterThan(0)
      expect(s.name.length).toBeGreaterThan(0)
      expect(s.description.length).toBeGreaterThan(0)
    }
  })

  it('scenario meta matches the scenario function output', () => {
    // Every registry entry must produce a result whose id / name /
    // category / description match the registry meta. This catches
    // a copy/paste id drift between scenarios.ts and the per-scenario
    // function.
    for (const meta of listScenarios()) {
      const result = runScenario(meta.id)
      expect(result.id).toBe(meta.id)
      expect(result.name).toBe(meta.name)
      expect(result.category).toBe(meta.category)
      expect(result.description).toBe(meta.description)
    }
  })
})

describe('paint-source QA runScenario', () => {
  it('returns structured result for known scenario', () => {
    const r = runScenario('solid-red-stroke')
    expect(r.id).toBe('solid-red-stroke')
    expect(typeof r.passed).toBe('boolean')
    expect(Array.isArray(r.assertions)).toBe(true)
    expect(r.durationMs).toBeGreaterThanOrEqual(0)
  })

  it('returns a failed result for an unknown scenario id', () => {
    const r = runScenario('nope-not-a-scenario')
    expect(r.passed).toBe(false)
    expect(r.assertions[0]?.passed).toBe(false)
    expect(r.errorMessage).toMatch(/unknown/i)
  })
})

describe('paint-source QA scenario behavior', () => {
  it('solid-red-stroke passes', () => {
    const r = runScenario('solid-red-stroke')
    if (!r.passed) {
      const failed = r.assertions.filter(a => !a.passed)
      throw new Error(
        `solid-red-stroke failed: ${failed.map(a => `${a.name}${a.message ? ` (${a.message})` : ''}`).join('; ')}`,
      )
    }
    expect(r.passed).toBe(true)
    // Solid red has no green/blue fringe.
    expect(r.metrics?.maxFringeScore).toBe(0)
    // Preview/final parity is exact on the mock renderer.
    expect(r.metrics?.previewFinalMismatchPixels).toBe(0)
  })

  it('bucket-fill-region-lock-off passes (regression for PR #51)', () => {
    const r = runScenario('bucket-fill-region-lock-off')
    expect(r.passed).toBe(true)
    expect(r.metrics?.outsideMaskPaintedPixels ?? 0).toBe(0)
  })

  it('paint-source-stroke-cancel passes — no preview, no commit, no history', () => {
    const r = runScenario('paint-source-stroke-cancel')
    expect(r.passed).toBe(true)
  })

  it('selected-region scenario keeps paint inside the active mask', () => {
    const r = runScenario('coloring-page-region-boundary-cross')
    expect(r.passed).toBe(true)
    expect(r.metrics?.outsideMaskPaintedPixels ?? 0).toBe(0)
  })
})

describe('paint-source QA runAll', () => {
  it('returns a structured report with one entry per scenario', () => {
    const report = runAll()
    expect(report.total).toBe(REQUIRED_SCENARIO_IDS.length)
    expect(report.scenarios.length).toBe(REQUIRED_SCENARIO_IDS.length)
    expect(report.passedCount + report.failedCount).toBe(report.total)
    expect(report.passed).toBe(report.failedCount === 0)
    expect(report.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })
})
