import {
  ACRYLIC_BLANK_DEPOSIT_IDS,
  isAcrylicBlankDepositScenarioId,
  runAcrylicBlankDepositScenario,
} from './live-material-acrylic-blank-deposit.js'
import {
  OIL_BLANK_DEPOSIT_IDS,
  isOilBlankDepositScenarioId,
  runOilBlankDepositScenario,
} from './live-material-oil-blank-deposit.js'
import {
  PHASE_3_BODY_HEIGHT_IDS,
  isPhase3BodyHeightScenarioId,
  runPhase3BodyHeightScenario,
} from './live-material-phase-3-height-lighting.js'
import {
  OIL_SURFACE_INTERACTION_IDS,
  isOilSurfaceInteractionScenarioId,
  runOilSurfaceInteractionScenario,
} from './live-material-oil-surface-interaction.js'
import {
  ACRYLIC_SURFACE_LIFECYCLE_IDS,
  isAcrylicSurfaceLifecycleScenarioId,
  runAcrylicSurfaceLifecycleScenario,
} from './live-material-acrylic-surface-lifecycle.js'
import {
  OIL_ACRYLIC_COMPARISON_IDS,
  isOilAcrylicComparisonScenarioId,
  runOilAcrylicComparisonScenario,
} from './live-material-oil-acrylic-comparison.js'
import {
  BOSS_FIGHT_IDS,
  isBossFightScenarioId,
  runBossFightScenario,
} from './live-material-boss-fights.js'
import { getLiveMaterialScenario, listLiveMaterialScenarios } from './live-material-scenarios.js'
import type {
  LiveMaterialQAReport, LiveMaterialScenarioId, LiveMaterialScenarioMeta,
  LiveMaterialScenarioResult, LiveMaterialScenarioStatus,
} from './live-material-types.js'

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

const statusCounts = (results: readonly LiveMaterialScenarioResult[]): Record<LiveMaterialScenarioStatus, number> => {
  const counts: Record<LiveMaterialScenarioStatus, number> = {
    pass: 0,
    warning: 0,
    fail: 0,
    not_implemented: 0,
  }
  for (const result of results) counts[result.status] += 1
  return counts
}

const aggregateStatus = (counts: Readonly<Record<LiveMaterialScenarioStatus, number>>): LiveMaterialScenarioStatus => {
  if (counts.fail > 0) return 'fail'
  if (counts.warning > 0) return 'warning'
  if (counts.not_implemented > 0) return 'not_implemented'
  return 'pass'
}

export const listScenarios = (): readonly LiveMaterialScenarioMeta[] => listLiveMaterialScenarios()

export const runScenario = async (id: LiveMaterialScenarioId): Promise<LiveMaterialScenarioResult> => {
  const started = now()
  const scenario = getLiveMaterialScenario(id)
  if (!scenario) {
    return {
      scenarioId: id,
      status: 'fail',
      summary: `Live Material QA scenario not found: ${id}`,
      expected: [],
      observed: ['The scenario id is not registered.'],
      failureSigns: ['Unknown scenario id requested by UI/script.'],
      requiredDebugViews: [],
      nextAction: 'Check the Live Material scenario registry for a typo or missing scenario.',
      durationMs: now() - started,
    }
  }

  if (isAcrylicBlankDepositScenarioId(scenario.id)) {
    return runAcrylicBlankDepositScenario(scenario, started)
  }

  if (isOilBlankDepositScenarioId(scenario.id)) {
    return runOilBlankDepositScenario(scenario, started)
  }

  if (isPhase3BodyHeightScenarioId(scenario.id)) {
    return runPhase3BodyHeightScenario(scenario, started)
  }

  if (isOilSurfaceInteractionScenarioId(scenario.id)) {
    return runOilSurfaceInteractionScenario(scenario, started)
  }

  if (isAcrylicSurfaceLifecycleScenarioId(scenario.id)) {
    return runAcrylicSurfaceLifecycleScenario(scenario, started)
  }

  if (isOilAcrylicComparisonScenarioId(scenario.id)) {
    return runOilAcrylicComparisonScenario(scenario, started)
  }

  if (isBossFightScenarioId(scenario.id)) {
    return runBossFightScenario(scenario, started)
  }

  return {
    scenarioId: scenario.id,
    status: 'not_implemented',
    summary: 'Phase 2 blank-deposit, Phase 3 body/height/lighting, Phase 4 oil surface-interaction, Phase 5 acrylic surface/lifecycle, Phase 6 comparison, and Phase 7 boss-fight scenarios are implemented.',
    expected: scenario.userExpectation,
    observed: [
      'Scenario metadata is available for deterministic review.',
      `Surface state: ${scenario.setup.surfaceState}.`,
      `Brush setup: ${scenario.setup.brush}.`,
      `PaintSource setup: ${scenario.setup.paintSourceDescription}.`,
      `Stroke pattern: ${scenario.setup.strokePatternDescription}.`,
      'Renderer-backed observations are intentionally deferred to later Live Material phases.',
    ],
    failureSigns: scenario.failureSigns,
    requiredDebugViews: scenario.requiredDebugViews,
    metrics: {
      phase: 'deferred-live-material-scenario',
      implementedBlankDepositScenarioCount: ACRYLIC_BLANK_DEPOSIT_IDS.length + OIL_BLANK_DEPOSIT_IDS.length,
      implementedPhase3ScenarioCount: PHASE_3_BODY_HEIGHT_IDS.length,
      implementedOilSurfaceInteractionScenarioCount: OIL_SURFACE_INTERACTION_IDS.length,
      implementedAcrylicSurfaceLifecycleScenarioCount: ACRYLIC_SURFACE_LIFECYCLE_IDS.length,
      implementedOilAcrylicComparisonScenarioCount: OIL_ACRYLIC_COMPARISON_IDS.length,
      implementedBossFightScenarioCount: BOSS_FIGHT_IDS.length,
      blankDepositRendererImplemented: false,
      debugViewCount: scenario.requiredDebugViews.length,
      finalMaterialSimulationImplemented: false,
      wetSurfaceInteractionImplemented: false,
    },
    nextAction: 'Implement this scenario next or keep as not_implemented until its own phase.',
    durationMs: now() - started,
  }
}

export const runAll = async (): Promise<LiveMaterialQAReport> => {
  const started = now()
  const scenarios = await Promise.all(listScenarios().map(scenario => runScenario(scenario.id)))
  const counts = statusCounts(scenarios)
  return {
    generatedAt: new Date().toISOString(),
    status: aggregateStatus(counts),
    total: scenarios.length,
    counts,
    scenarios,
    durationMs: now() - started,
  }
}
