import { listScenarios, runAll, runScenario } from './substrate-harness.js'
import type { SubstrateQAScenario, SubstrateQAScenarioId, SubstrateMetricPacket, SubstrateQAReportEntry } from './substrate-qa-types.js'

export const SUBSTRATE_QA_GLOBAL_KEY = '__SUBSTRATE_QA__'

type SubstrateQAGlobal = {
  listScenarios(): readonly SubstrateQAScenario[]
  runScenario(id: SubstrateQAScenarioId): Promise<{ scenario: SubstrateQAScenario; metrics: SubstrateMetricPacket | null; reportEntry?: SubstrateQAReportEntry }>
  runAll(): Promise<{ scenarios: readonly SubstrateQAScenario[]; metrics: readonly SubstrateMetricPacket[]; report: SubstrateQAReportEntry[] }>
}

export const installSubstrateQAGlobal = (): void => {
  const api: SubstrateQAGlobal = {
    listScenarios: (): readonly SubstrateQAScenario[] => listScenarios(),
    runScenario: async (id: SubstrateQAScenarioId) => runScenario(id),
    runAll: async () => runAll(),
  }
  if (typeof window !== 'undefined') {
    ;(window as unknown as Record<string, unknown>)[SUBSTRATE_QA_GLOBAL_KEY] = api
  }
}
