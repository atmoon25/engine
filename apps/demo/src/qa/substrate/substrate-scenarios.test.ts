import { describe, expect, it } from 'vitest'
import { listSubstrateScenarios, getSubstrateScenario } from './substrate-scenarios.js'

describe('substrate scenarios', () => {
  it('listSubstrateScenarios returns 5 scenarios', () => {
    const scenarios = listSubstrateScenarios()
    expect(scenarios.length).toBe(5)
  })

  it('getSubstrateScenario returns undefined for unknown id', () => {
    expect(getSubstrateScenario('unknown-id')).toBeUndefined()
  })

  it('every scenario has required fields', () => {
    for (const s of listSubstrateScenarios()) {
      expect(s.id).toBeTruthy()
      expect(s.title).toBeTruthy()
      expect(s.surface).toBeTruthy()
      expect(s.debugChannel).toBeTruthy()
      expect(s.expected.length).toBeGreaterThan(0)
      expect(s.failureSigns.length).toBeGreaterThan(0)
    }
  })

  it('no duplicate scenario ids', () => {
    const ids = listSubstrateScenarios().map(s => s.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})
