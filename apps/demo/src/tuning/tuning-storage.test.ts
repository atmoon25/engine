import { describe, expect, it } from 'vitest'
import {
  createInitialSession, deserializeSession, serializeSession,
} from './tuning-storage.js'
import type { TuningSessionState } from './tuning-types.js'

describe('tuning-storage', () => {
  it('createInitialSession produces a v1 session pointing at the given step', () => {
    const session = createInitialSession('first-step')
    expect(session.version).toBe(1)
    expect(session.activeStepId).toBe('first-step')
    expect(session.stepStatuses).toEqual({})
    expect(session.qaResults).toEqual({})
    expect(session.notes).toEqual({})
    expect(session.tunedConfig).toEqual({})
    expect(session.savedVariants).toEqual([])
    expect(session.scenarioResults).toEqual({})
    expect(session.enabledOverlays).toEqual({})
  })

  it('serialize / deserialize round-trips', () => {
    const original: TuningSessionState = {
      version: 1,
      activeStepId: 'step-2',
      stepStatuses: { 'step-1': 'passed', 'step-2': 'in_progress' },
      qaResults: { 'step-1': { 'check-1': 'pass', 'check-2': 'fail' } },
      notes: { 'step-1': 'looks good', 'step-2': 'needs more work' },
      scenarioResults: {
        'scenario-1': { status: 'pass', notes: 'ok', recordedAt: '2025-01-01T00:00:00.000Z' },
      },
      tunedConfig: { 'step-1.size': 12, 'step-1.opacity': 0.5 },
      savedVariants: [
        { id: 'variant-1', name: 'My variant', savedAt: '2025-01-01T00:00:00.000Z',
          tunedConfig: { foo: 'bar' } },
      ],
      enabledOverlays: { 'paint-source-sample': true },
    }
    const serialized = serializeSession(original)
    const restored = deserializeSession(serialized, 'fallback-id')
    expect(restored).toEqual(original)
  })

  it('deserialize falls back to a fresh session for null input', () => {
    const restored = deserializeSession(null, 'first-step')
    expect(restored.activeStepId).toBe('first-step')
    expect(restored.stepStatuses).toEqual({})
  })

  it('deserialize falls back for malformed JSON', () => {
    const restored = deserializeSession('{not json', 'first-step')
    expect(restored.activeStepId).toBe('first-step')
  })

  it('deserialize ignores unknown / corrupt fields without throwing', () => {
    const raw = JSON.stringify({
      version: 1,
      activeStepId: 42, // wrong type — falls back
      stepStatuses: {
        'step-1': 'passed',
        'step-2': 'not-a-status', // dropped
      },
      qaResults: {
        'step-1': {
          'check-1': 'pass',
          'check-2': 'invalid',
        },
      },
      notes: {
        'step-1': 'ok',
        'step-2': 99, // dropped
      },
      tunedConfig: 'oops', // not an object — falls back to {}
      savedVariants: [
        { id: 'v1', name: 'Valid', savedAt: '2025-01-01', tunedConfig: { a: 1 } },
        { id: 999, name: 'Bad' }, // dropped
      ],
      enabledOverlays: { 'a': true, 'b': 'not-bool' },
      scenarioResults: {
        'scenario-1': { status: 'pass' },
        'scenario-2': { status: 'bogus' },
      },
      extra: 'forward-compat',
    })
    const restored = deserializeSession(raw, 'first-step')
    expect(restored.activeStepId).toBe('first-step') // fell back
    expect(restored.stepStatuses).toEqual({ 'step-1': 'passed' })
    expect(restored.qaResults).toEqual({ 'step-1': { 'check-1': 'pass' } })
    expect(restored.notes).toEqual({ 'step-1': 'ok' })
    expect(restored.tunedConfig).toEqual({})
    expect(restored.savedVariants).toEqual([
      { id: 'v1', name: 'Valid', savedAt: '2025-01-01', tunedConfig: { a: 1 } },
    ])
    expect(restored.enabledOverlays).toEqual({ 'a': true })
    expect(restored.scenarioResults).toEqual({ 'scenario-1': { status: 'pass' } })
  })

  it('deserialize rejects mismatched version', () => {
    const raw = JSON.stringify({ version: 2, activeStepId: 'whatever' })
    const restored = deserializeSession(raw, 'fallback-id')
    expect(restored.activeStepId).toBe('fallback-id')
    expect(restored.version).toBe(1)
  })
})
