import { getSubstrateScenario, listSubstrateScenarios, getScenarioReviewPrompt } from './substrate-scenarios.js'
import type {
  SubstrateMetricPacket,
  SubstrateQAScenario,
  SubstrateQAScenarioId,
  SubstrateQAReportEntry,
} from './substrate-qa-types.js'

export const listScenarios = (): readonly SubstrateQAScenario[] => listSubstrateScenarios()

const buildReportEntry = (scenario: SubstrateQAScenario, metrics: SubstrateMetricPacket | null): SubstrateQAReportEntry => ({
  scenarioId: scenario.id,
  title: scenario.title,
  surface: scenario.surface,
  debugChannel: scenario.debugChannel,
  status: scenario.status,
  screenshotPath: null,
  expected: scenario.expected,
  failureSigns: scenario.failureSigns,
  thresholds: Object.fromEntries(
    Object.entries(scenario.thresholds).map(([k, v]) => [k, v as number | undefined]),
  ),
  metrics,
  humanReviewNotes: '',
  llmReviewPrompt: getScenarioReviewPrompt(scenario.id),
  humanReviewStatus: 'not_reviewed',
  llmReviewStatus: 'not_reviewed',
  reviewerVerdict: 'not_reviewed',
})

export const runScenario = async (
  id: SubstrateQAScenarioId,
): Promise<{ scenario: SubstrateQAScenario; metrics: SubstrateMetricPacket | null; reportEntry?: SubstrateQAReportEntry }> => {
  const scenario = getSubstrateScenario(id)
  if (!scenario) {
    throw new Error(`Substrate QA scenario not found: ${id}`)
  }

  // Phase 3: all scenarios are not_implemented. Metrics return null
  // since no renderer exists yet. Phase 4 will populate metrics from
  // the production substrate renderer.
  const metrics: SubstrateMetricPacket | null = null
  const reportEntry = buildReportEntry(scenario, metrics)
  return { scenario, metrics, reportEntry }
}

export const runAll = async (): Promise<{
  scenarios: readonly SubstrateQAScenario[]
  metrics: readonly SubstrateMetricPacket[]
  report: SubstrateQAReportEntry[]
}> => {
  const allScenarios = listSubstrateScenarios()
  const results = await Promise.all(allScenarios.map(s => runScenario(s.id)))
  const metrics = results.map(r => r.metrics).filter((m): m is SubstrateMetricPacket => m !== null)
  const report = results.map(r => r.reportEntry!).filter(Boolean)
  return { scenarios: allScenarios, metrics, report }
}
