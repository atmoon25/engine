import { listScenarios, runAll, runScenario } from './live-material-harness.js'
import type {
  LiveMaterialQAGlobal, LiveMaterialQAReport, LiveMaterialScenarioId,
  LiveMaterialScenarioMeta, LiveMaterialScenarioResult,
} from './live-material-types.js'

export const LIVE_MATERIAL_QA_GLOBAL_KEY = '__LIVE_MATERIAL_QA__'

export const buildLiveMaterialQAGlobal = (): LiveMaterialQAGlobal => ({
  listScenarios: (): readonly LiveMaterialScenarioMeta[] => listScenarios(),
  runScenario: async (id: LiveMaterialScenarioId): Promise<LiveMaterialScenarioResult> => runScenario(id),
  runAll: async (): Promise<LiveMaterialQAReport> => runAll(),
})

export const installLiveMaterialQAGlobal = (): LiveMaterialQAGlobal => {
  const api = buildLiveMaterialQAGlobal()
  if (typeof window !== 'undefined') {
    ;(window as unknown as Record<string, unknown>)[LIVE_MATERIAL_QA_GLOBAL_KEY] = api
  }
  return api
}
