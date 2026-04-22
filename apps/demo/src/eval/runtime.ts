/**
 * Browser-side brush-evaluation orchestrator.
 *
 * Owns an isolated WebGL canvas + engine + renderer so it can render
 * scenarios without touching the main canvas or the visual-tests panel.
 * For each intent it:
 *
 *   1. looks up the matching visual-tests Row by `${section}::${setting}`
 *   2. resets the shared layers, then renders the row via scenario-renderer
 *   3. reads per-tile pixels from the layer FBO via `renderer.readLayerTile`
 *   4. computes per-tile metrics and runs the intent's signals
 *   5. rolls the result up into a Verdict
 *
 * The resulting state is exposed on `window.__BRUSH_EVAL__` so the CLI
 * can drive `runAll()` and collect `getReport()` without needing to mint
 * a parallel engine in Node.
 */

import {
  createDrawingEngine,
  createMaterialsModule,
  createWetSimulationModule,
  documentId,
  type BrushDefinition,
  type LayerId,
} from '@drawtopia/engine-core'
import { createWebGLRenderer } from '@drawtopia/engine-renderer-webgl'
import { buildNoiseTexture } from '../brushes/noise-texture.js'
import { DEFAULT_PAPER_ASSETS } from '../brushes/paper-textures.js'
import { buildStarShape } from '../brushes/star-shape.js'
import type { BrushWorkbench } from '../brushes/workbench.js'
import { runChecks } from './checks.js'
import {
  getIntentByRowKey,
  INTENT_REGISTRY,
  intentKey,
} from './intent-registry.js'
import { extractTileMetrics } from './metrics.js'
import { PADDING, TILE_H, TILE_LABEL_H } from './render-harness.js'
import { renderReportJson, renderReportMarkdown } from './report.js'
import { renderScenario } from './scenario-renderer.js'
import type {
  BrushEvalGlobal,
  EvalIntent,
  RunOptions,
  RunProgress,
  ScenarioResult,
  TileMetrics,
  Verdict,
} from './types.js'
import { rollUpVerdict } from './verdict.js'
import { ROWS } from '../ui/visual-tests-panel.js'

const DOC_NAME = 'brush-eval'

type InternalState = {
  engine: ReturnType<typeof createDrawingEngine>
  renderer: ReturnType<typeof createWebGLRenderer>
  wetSimModule: ReturnType<typeof createWetSimulationModule>
  paintLayerId: LayerId
  wetLayerId: LayerId
  docSize: { width: number; height: number }
}

export type RuntimeDeps = {
  readonly workbench: BrushWorkbench
  readonly canvas: HTMLCanvasElement
  readonly basePresetId?: string
  readonly onProgress?: (p: RunProgress) => void
  readonly onScenarioDone?: (r: ScenarioResult) => void
}

export type EvalRuntime = {
  readonly global: BrushEvalGlobal
  setBasePreset(id: string): void
  getBasePresetId(): string
  dispose(): void
}

const emptyCounts = (): Record<Verdict, number> => ({
  PASS: 0, PARTIAL: 0, FAIL: 0, UNCLEAR: 0,
})

export const createEvalRuntime = (deps: RuntimeDeps): EvalRuntime => {
  const { workbench, canvas, onProgress, onScenarioDone } = deps
  let basePresetId = deps.basePresetId ?? workbench.getInitialBrushId()
  let state: InternalState | null = null
  let status: 'idle' | 'running' | 'done' = 'idle'
  let progress: RunProgress = { total: 0, completed: 0, verdictCounts: emptyCounts() }
  let results: ScenarioResult[] = []
  let lastFast = false

  const init = (): InternalState => {
    if (state) return state
    const renderer = createWebGLRenderer()
    const wetSimModule = createWetSimulationModule({ renderer })
    const engine = createDrawingEngine({
      renderer,
      modules: [createMaterialsModule(), wetSimModule],
    })

    // One row's worth of document. We reset layers between scenarios so a
    // single short document is enough for all renders.
    const width = PADDING * 2 + 5 * 180 // COLS=5, TILE_W=180
    const height = PADDING * 2 + (TILE_H + TILE_LABEL_H)
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
    renderer.initialize(canvas)

    const created = engine.createDocument({
      id: documentId(DOC_NAME),
      name: 'Brush eval',
      size: { width, height },
      background: { r: 1, g: 1, b: 1, a: 1 },
    })
    if (!created.ok) throw new Error(created.error.message)

    const paint = engine.addLayer({ kind: 'paint_raster', name: 'eval-paint' })
    if (!paint.ok) throw new Error(paint.error.message)
    engine.setActiveLayer(paint.value.layerId)
    const wet = engine.addLayer({
      kind: 'material_raster',
      name: 'eval-wet',
      materialFamily: 'watercolor',
      materialParams: { paperId: 'cold-press-140', paperScale: 1.0, absorbency: 0.5 },
    })
    if (!wet.ok) throw new Error(wet.error.message)

    engine.registerBrushAsset({ ref: 'demo-noise', kind: 'texture', source: buildNoiseTexture() })
    engine.registerBrushAsset({ ref: 'demo-star', kind: 'shape', source: buildStarShape() })
    for (const { ref, build } of DEFAULT_PAPER_ASSETS) {
      engine.registerBrushAsset({ ref, kind: 'texture', source: build() })
    }

    engine.setViewportSize({ width, height }, 1)
    engine.applyCameraIntent({ kind: 'zoom_to_fit' })

    state = {
      engine, renderer, wetSimModule,
      paintLayerId: paint.value.layerId,
      wetLayerId: wet.value.layerId,
      docSize: { width, height },
    }
    return state
  }

  const resetLayers = (s: InternalState): void => {
    const tx = s.engine.beginTransaction('eval-reset')
    if (!tx.ok) return
    s.engine.removeLayer(s.paintLayerId)
    s.engine.removeLayer(s.wetLayerId)
    const paint = s.engine.addLayer({ kind: 'paint_raster', name: 'eval-paint' })
    if (paint.ok) {
      s.paintLayerId = paint.value.layerId
      s.engine.setActiveLayer(paint.value.layerId)
    }
    const wet = s.engine.addLayer({
      kind: 'material_raster',
      name: 'eval-wet',
      materialFamily: 'watercolor',
      materialParams: { paperId: 'cold-press-140', paperScale: 1.0, absorbency: 0.5 },
    })
    if (wet.ok) s.wetLayerId = wet.value.layerId
    s.engine.commitTransaction(tx.value.transactionId)
  }

  const getBaseBrush = (): BrushDefinition => {
    const b = workbench.getOriginal(basePresetId)
    if (!b) throw new Error(`unknown base preset '${basePresetId}'`)
    return b
  }

  // Drains any in-flight wet-sim ticks / requestRender callbacks before the
  // next scenario runs. Without this, async work from the previous scenario
  // (diffusion ticks, deposits, bake blits) keeps firing into the fresh
  // layer state and pollutes the next tile's measurements. Four animation
  // frames is empirically enough to let the onTick pump go quiet between
  // scenarios on swiftshader — it's fast (<70ms total) and eliminates most
  // of the run-to-run variance we see otherwise.
  const drainAsyncWork = async (): Promise<void> => {
    for (let i = 0; i < 4; i++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    }
  }

  const runOne = async (intent: EvalIntent, fast: boolean): Promise<ScenarioResult> => {
    const s = init()
    // Let any residual wet-sim work from the previous scenario settle first.
    await drainAsyncWork()
    // Visual-tests Row uses `name`; intent registry uses `setting`. They're
    // the same concept and the row/intent keys line up on that axis.
    const row = ROWS.find(r => `${r.section}::${r.name}` === intentKey(intent))
    const started = performance.now()
    if (!row) {
      return {
        intentId: intent.id,
        verdict: 'UNCLEAR',
        renderOk: false,
        metrics: [],
        checks: [],
        notes: `no visual-tests row matches key ${intentKey(intent)}`,
        durationMs: performance.now() - started,
      }
    }

    resetLayers(s)
    const rowTopY = PADDING
    let rendered
    let renderError: string | undefined
    try {
      rendered = renderScenario({
        engine: s.engine,
        renderer: s.renderer,
        wetSimModule: s.wetSimModule,
        paintLayerId: s.paintLayerId,
        wetLayerId: s.wetLayerId,
        row,
        basePresetBrush: getBaseBrush(),
        rowTopY,
        fast,
        scenarioTag: `eval-${intent.id}`,
      })
    } catch (err) {
      renderError = err instanceof Error ? err.message : String(err)
    }

    s.engine.requestRender()
    // Give the renderer a frame to finish any pending writes before we
    // read layer FBO contents back.
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

    if (!rendered || rendered.diag.ok === 0) {
      const notes = renderError
        ?? (rendered ? `no strokes rendered ok (errors: ${rendered.diag.errors.slice(0, 3).join(' · ')})` : 'render aborted')
      const result: ScenarioResult = {
        intentId: intent.id,
        verdict: 'UNCLEAR',
        renderOk: false,
        metrics: [],
        checks: [],
        notes,
        durationMs: performance.now() - started,
        ...(renderError !== undefined ? { renderError } : {}),
      }
      return result
    }

    const metrics: TileMetrics[] = rendered.tiles.map(t =>
      extractTileMetrics({
        renderer: s.renderer,
        layerId: t.layerId,
        tileIndex: t.tileIndex,
        label: t.label,
        region: t.region,
      }),
    )
    const checks = runChecks(metrics, intent.signals)
    const verdict = rollUpVerdict({ intent, renderOk: true, checks })
    return {
      intentId: intent.id,
      verdict,
      renderOk: true,
      metrics,
      checks,
      durationMs: performance.now() - started,
    }
  }

  const updateProgress = (total: number, completed: number, currentIntentId: string | undefined, counts: Record<Verdict, number>): void => {
    progress = {
      total,
      completed,
      verdictCounts: { ...counts },
      ...(currentIntentId !== undefined ? { currentIntentId } : {}),
    }
    onProgress?.(progress)
  }

  const filterIntents = (options: RunOptions | undefined): readonly EvalIntent[] => {
    let list: readonly EvalIntent[] = INTENT_REGISTRY
    if (options?.families && options.families.length > 0) {
      const set = new Set(options.families)
      list = list.filter(i => set.has(i.family))
    }
    if (options?.scenarioIds && options.scenarioIds.length > 0) {
      const set = new Set(options.scenarioIds)
      list = list.filter(i => set.has(i.id))
    }
    return list
  }

  const runAll = async (options?: RunOptions): Promise<readonly ScenarioResult[]> => {
    const fast = !!options?.fast
    lastFast = fast
    const intents = filterIntents(options)
    status = 'running'
    results = []
    const counts = emptyCounts()
    updateProgress(intents.length, 0, undefined, counts)
    for (let i = 0; i < intents.length; i++) {
      const intent = intents[i]!
      updateProgress(intents.length, i, intent.id, counts)
      const res = await runOne(intent, fast)
      results.push(res)
      counts[res.verdict]++
      onScenarioDone?.(res)
      updateProgress(intents.length, i + 1, intent.id, counts)
      // Yield to the browser between scenarios so the tab stays
      // responsive during long sweeps.
      await new Promise<void>(resolve => setTimeout(resolve, 0))
    }
    status = 'done'
    updateProgress(intents.length, intents.length, undefined, counts)
    return results
  }

  const run = async (intentId: string, options?: RunOptions): Promise<ScenarioResult> => {
    const intent = INTENT_REGISTRY.find(i => i.id === intentId)
    if (!intent) throw new Error(`unknown intent id: ${intentId}`)
    const fast = !!options?.fast
    lastFast = fast
    status = 'running'
    const counts = emptyCounts()
    updateProgress(1, 0, intent.id, counts)
    const res = await runOne(intent, fast)
    counts[res.verdict]++
    results = [...results.filter(r => r.intentId !== res.intentId), res]
    onScenarioDone?.(res)
    status = 'done'
    updateProgress(1, 1, intent.id, counts)
    return res
  }

  const global: BrushEvalGlobal = {
    get status() { return status },
    get progress() { return progress },
    get results() { return results },
    runAll,
    run,
    getReport: () => ({
      generatedAt: new Date().toISOString(),
      fast: lastFast,
      results,
      intents: INTENT_REGISTRY,
    }),
    listIntents: () => INTENT_REGISTRY,
    renderMarkdown: (payload) => renderReportMarkdown(payload),
    renderJson: (payload) => renderReportJson(payload),
  }

  return {
    global,
    setBasePreset: (id) => {
      basePresetId = id
      results = []
      progress = { total: 0, completed: 0, verdictCounts: emptyCounts() }
      status = 'idle'
    },
    getBasePresetId: () => basePresetId,
    dispose: () => {
      state?.engine.dispose()
      state = null
    },
  }
}

// Re-export for callers that want to consult the registry without
// instantiating the runtime.
export { getIntentByRowKey, INTENT_REGISTRY }
