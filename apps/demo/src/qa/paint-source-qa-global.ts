/**
 * Browser-global hook for the PaintSource QA harness.
 *
 * The demo's UI panel and Codex / Playwright drivers both call into
 * this same surface — see `docs/paint-source-qa.md` for the
 * machine-callable contract.
 *
 * Methods are async even though the v1 runner is synchronous: that
 * way a future scenario that needs to await image decode / WebGL
 * readback won't break callers.
 */

import { listScenarios, runAll, runScenario } from './paint-source-scenarios.js'
import type {
  PaintSourceQAGlobal, PaintSourceQAReport, PaintSourceQAScenarioId,
  PaintSourceQAScenarioMeta, PaintSourceQAScenarioResult,
} from './paint-source-qa-types.js'

export const PAINT_SOURCE_QA_GLOBAL_KEY = '__PAINT_SOURCE_QA__'

export const buildPaintSourceQAGlobal = (): PaintSourceQAGlobal => ({
  runAll: async (): Promise<PaintSourceQAReport> => runAll(),
  runScenario: async (id: PaintSourceQAScenarioId): Promise<PaintSourceQAScenarioResult> =>
    runScenario(id),
  listScenarios: (): readonly PaintSourceQAScenarioMeta[] => listScenarios(),
})

/**
 * Install the global on `window`. No-op when `window` is undefined
 * (vitest / Node) so consumers don't need to feature-detect.
 */
export const installPaintSourceQAGlobal = (): PaintSourceQAGlobal => {
  const api = buildPaintSourceQAGlobal()
  if (typeof window !== 'undefined') {
    ;(window as unknown as Record<string, unknown>)[PAINT_SOURCE_QA_GLOBAL_KEY] = api
  }
  return api
}
