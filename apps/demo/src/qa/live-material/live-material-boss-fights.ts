import { runProductionLiveMaterialScenario } from './live-material-production-runner.js'
import type {
  LiveMaterialScenario, LiveMaterialScenarioId, LiveMaterialScenarioResult,
} from './live-material-types.js'

export const BOSS_FIGHT_IDS = [
  'boss-acrylic-gradient-over-dry-thick-textured',
  'boss-oil-wet-thick-high-pickup-height',
  'boss-constrained-acrylic-oil-region-lock',
  'boss-oil-vs-acrylic-same-source-same-surface',
  'boss-undo-redo-material-interaction',
  'boss-save-load-material-interaction',
] as const

const BOSS_FIGHT_ID_SET = new Set<LiveMaterialScenarioId>(BOSS_FIGHT_IDS)

export const isBossFightScenarioId = (id: LiveMaterialScenarioId): boolean =>
  BOSS_FIGHT_ID_SET.has(id)

export const runBossFightScenario = (
  scenario: LiveMaterialScenario,
  started?: number,
): LiveMaterialScenarioResult => runProductionLiveMaterialScenario(scenario, started)
