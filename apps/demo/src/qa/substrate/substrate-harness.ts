import { getSubstrateScenario, listSubstrateScenarios } from './substrate-scenarios.js'
import type {
  SubstrateMetricPacket,
  SubstrateQAScenario,
  SubstrateQAScenarioId,
} from './substrate-qa-types.js'

export const listScenarios = (): readonly SubstrateQAScenario[] => listSubstrateScenarios()

export const runScenario = async (
  id: SubstrateQAScenarioId,
): Promise<{ scenario: SubstrateQAScenario; metrics: SubstrateMetricPacket | null }> => {
  const scenario = getSubstrateScenario(id)
  if (!scenario) {
    throw new Error(`Substrate QA scenario not found: ${id}`)
  }

  // Phase 3: all scenarios are not_implemented. Metrics return null
  // since no renderer exists yet. Phase 4 will populate metrics from
  // the production substrate renderer.
  return { scenario, metrics: null }
}

export const runAll = async (): Promise<{
  scenarios: readonly SubstrateQAScenario[]
  metrics: readonly SubstrateMetricPacket[]
}> => {
  const allScenarios = listSubstrateScenarios()
  const results = await Promise.all(allScenarios.map(s => runScenario(s.id)))
  const metrics = results.map(r => r.metrics).filter((m): m is SubstrateMetricPacket => m !== null)
  return { scenarios: allScenarios, metrics }
}
