import { describe, expect, it } from 'vitest'
import {
  buildBugReport, buildCodexPrompt, buildJsonReport, buildJsonReportString,
  buildPresetSnippet,
} from './tuning-export.js'
import { TUNING_STEPS } from './tuning-steps.js'
import { TUNING_SCENARIOS } from './tuning-scenarios.js'
import type { TuningExportContext } from './tuning-export.js'
import type { TuningSessionState } from './tuning-types.js'

const sampleState: TuningSessionState = {
  version: 1,
  activeStepId: 'setup-baseline',
  stepStatuses: {
    'setup-baseline': 'passed',
    'brush-shape-size-spacing': 'warning',
    'brush-texture': 'failed',
  },
  qaResults: {
    'setup-baseline': { 'baseline-draw': 'pass' },
    'brush-shape-size-spacing': { 'shape-continuous': 'warning' },
    'brush-texture': { 'texture-no-recolor': 'fail' },
  },
  notes: {
    'setup-baseline': 'Baseline good',
    'brush-texture': 'Texture recolors when scale > 2',
  },
  scenarioResults: {
    'focus-textured-rainbow': { status: 'fail', notes: 'Texture tints rainbow' },
    'focus-solid-red': { status: 'pass' },
  },
  tunedConfig: {
    'brush-shape-size-spacing.size': 18,
    'brush-shape-size-spacing.opacity': 0.8,
  },
  savedVariants: [
    { id: 'v1', name: 'Test variant', savedAt: '2025-01-01T00:00:00.000Z',
      tunedConfig: { foo: 1 } },
  ],
  enabledOverlays: { 'paint-source-sample': true },
}

const ctx: TuningExportContext = {
  steps: TUNING_STEPS,
  scenarios: TUNING_SCENARIOS,
  state: sampleState,
  buildInfo: {
    timestamp: '2025-04-29T12:00:00.000Z',
    userAgent: 'test-agent',
    route: 'https://example.test/',
  },
}

describe('buildJsonReport', () => {
  it('produces valid JSON with the expected top-level shape', () => {
    const text = buildJsonReportString(ctx)
    const parsed = JSON.parse(text)
    expect(parsed).toHaveProperty('sessionVersion', 1)
    expect(parsed).toHaveProperty('generatedAt', '2025-04-29T12:00:00.000Z')
    expect(parsed).toHaveProperty('activeStepId', 'setup-baseline')
    expect(parsed).toHaveProperty('tunedConfig')
    expect(Array.isArray(parsed.steps)).toBe(true)
    expect(Array.isArray(parsed.scenarios)).toBe(true)
    expect(Array.isArray(parsed.savedVariants)).toBe(true)
  })

  it('includes one entry per registered step', () => {
    const obj = buildJsonReport(ctx) as { steps: unknown[] }
    expect(obj.steps.length).toBe(TUNING_STEPS.length)
  })

  it('marks unfilled qa checks as unchecked', () => {
    const obj = buildJsonReport(ctx) as { steps: { id: string; qaChecks: { result: string }[] }[] }
    const setupStep = obj.steps.find(s => s.id === 'setup-baseline')
    expect(setupStep).toBeDefined()
    const draw = setupStep!.qaChecks.find(c => c.result === 'pass')
    expect(draw).toBeDefined()
    const undo = setupStep!.qaChecks.find(c => c.result === 'unchecked')
    expect(undo).toBeDefined()
  })
})

describe('buildCodexPrompt', () => {
  it('mentions the wizard, lists step statuses, and includes the standard command suite', () => {
    const text = buildCodexPrompt(ctx)
    expect(text).toContain('Engine Tuning Wizard')
    expect(text).toContain('Tuned config')
    expect(text).toContain('"brush-shape-size-spacing.size"')
    expect(text).toContain('Combined QA')
    expect(text).toContain('pnpm install')
    expect(text).toContain('pnpm run typecheck')
    expect(text).toContain('pnpm --filter @drawtopia/engine-demo run build')
  })

  it('reports failed steps in the summary', () => {
    const text = buildCodexPrompt(ctx)
    expect(text).toContain('Brush texture')
  })

  it('omits the standard fences if no notes were recorded', () => {
    const empty: TuningSessionState = {
      ...sampleState, notes: {}, stepStatuses: {}, qaResults: {}, scenarioResults: {},
    }
    const text = buildCodexPrompt({ ...ctx, state: empty })
    expect(text).toContain('Steps passed: 0')
  })
})

describe('buildBugReport', () => {
  it('emits a bug report including failed scenario and failed step', () => {
    const text = buildBugReport(ctx)
    expect(text).toContain('Failed / warning scenarios')
    expect(text).toContain('Textured rainbow stroke')
    expect(text).toContain('Steps with warnings / failures')
    expect(text).toContain('Brush texture')
    expect(text).toContain('Scenario id')
    expect(text).toContain('Repro steps')
  })

  it('returns a friendly message when nothing has failed', () => {
    const clean: TuningSessionState = {
      ...sampleState,
      stepStatuses: { 'setup-baseline': 'passed' },
      scenarioResults: {},
    }
    const text = buildBugReport({ ...ctx, state: clean })
    expect(text).toContain('No failed or warning items')
  })
})

describe('buildPresetSnippet', () => {
  it('emits a TS export of the tunedConfig', () => {
    const text = buildPresetSnippet(ctx)
    expect(text).toContain('export const tuningWizardConfig')
    expect(text).toContain('brush-shape-size-spacing.size')
  })
})
