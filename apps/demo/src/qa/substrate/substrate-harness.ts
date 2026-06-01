import { getSubstrateScenario, listSubstrateScenarios, getScenarioReviewPrompt } from './substrate-scenarios.js'
import type {
  SubstrateMetricPacket,
  SubstrateQAScenario,
  SubstrateQAScenarioId,
  SubstrateQAReportEntry,
} from './substrate-qa-types.js'
import { measureGridAutocorrelation, measureChannelHistogram, makeCheckerboardTestPattern } from './substrate-metrics.js'
import {
  generateSmoothPaperSurface,
  generateColdPressSurface,
  generateFineCanvasSurface,
} from '@drawtopia/engine-core'

export const listScenarios = (): readonly SubstrateQAScenario[] => listSubstrateScenarios()

/** Deterministic hash of a string for seed generation. */
function hashString(s: string): number {
  let hash = 0
  for (let i = 0; i < s.length; i++) {
    hash = ((hash << 5) - hash + s.charCodeAt(i)) | 0
  }
  return hash >>> 0
}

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

  // Interaction scenarios (crayon strokes) — skip metric generation.
  // These are visual-review-only scenarios. The engine draws a stroke
  // modulated by the surface, and the reviewer inspects the result.
  if (scenario.brushId) {
    const metrics: SubstrateMetricPacket | null = null
    const reportEntry = buildReportEntry(scenario, metrics)
    return { scenario, metrics, reportEntry }
  }

  // Blank surface scenarios — generate surface and run metrics
  const surfaceGenMap: Record<string, (w: number, h: number, s: number) => Float32Array> = {
    'smooth-paper': generateSmoothPaperSurface,
    'cold-press': generateColdPressSurface,
    'fine-canvas': generateFineCanvasSurface,
  }

  const generator = surfaceGenMap[scenario.surface]
  if (!generator) {
    const metrics: SubstrateMetricPacket | null = null
    const reportEntry = buildReportEntry(scenario, metrics)
    return { scenario, metrics, reportEntry }
  }

  const GEN_SIZE = 256
  const genSeed = hashString(scenario.id)

  let surfaceData = generator(GEN_SIZE, GEN_SIZE, genSeed)

  // For grid artifact sweep: add a checkerboard overlay to verify the metric catches it
  if (scenario.id === 'substrate-grid-artifact-sweep') {
    const checkerboard = makeCheckerboardTestPattern(GEN_SIZE, GEN_SIZE)
    for (let i = 0; i < GEN_SIZE * GEN_SIZE; i++) {
      const idx = i * 4
      surfaceData[idx] = surfaceData[idx]! * 0.7 + checkerboard[i]! * 0.3
    }
  }

  // Extract channels
  const heightChannel = new Float32Array(GEN_SIZE * GEN_SIZE)
  const absorbencyChannel = new Float32Array(GEN_SIZE * GEN_SIZE)
  const toothChannel = new Float32Array(GEN_SIZE * GEN_SIZE)
  const weaveChannel = new Float32Array(GEN_SIZE * GEN_SIZE)
  for (let i = 0; i < GEN_SIZE * GEN_SIZE; i++) {
    const idx = i * 4
    heightChannel[i] = surfaceData[idx]!
    absorbencyChannel[i] = surfaceData[idx + 1]!
    toothChannel[i] = surfaceData[idx + 2]!
    weaveChannel[i] = surfaceData[idx + 3]!
  }

  const gridScore = measureGridAutocorrelation(heightChannel, GEN_SIZE, GEN_SIZE)
  const heightStats = measureChannelHistogram(heightChannel)
  const absorbencyStats = measureChannelHistogram(absorbencyChannel)
  const toothStats = measureChannelHistogram(toothChannel)
  const weaveStats = measureChannelHistogram(weaveChannel)

  let valuesInRange = true
  for (let i = 0; i < surfaceData.length; i++) {
    if (surfaceData[i]! < 0 || surfaceData[i]! > 1) {
      valuesInRange = false
      break
    }
  }

  let status: SubstrateQAScenario['status']
  if (gridScore < 0.3 && valuesInRange) {
    status = 'pass'
  } else if (gridScore < 0.5 && valuesInRange) {
    status = 'warning'
  } else {
    status = 'fail'
  }

  const metrics: SubstrateMetricPacket = {
    scenarioId: scenario.id,
    seamEnergyRatio: null,
    gridAutocorrelationPeak: gridScore,
    channelStats: {
      height: heightStats,
      absorbency: absorbencyStats,
      tooth: toothStats,
      weave: weaveStats,
    },
    blankPass: status === 'pass',
  }

  const updatedScenario: SubstrateQAScenario = { ...scenario, status }
  const reportEntry = buildReportEntry(updatedScenario, metrics)
  return { scenario: updatedScenario, metrics, reportEntry }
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
