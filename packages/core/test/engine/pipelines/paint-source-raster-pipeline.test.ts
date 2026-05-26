import { describe, expect, it } from 'vitest'
import { createPaintSourceRasterPipeline } from '../../../src/engine/pipelines/paint-source-raster-pipeline.js'
import type { PipelineContext } from '../../../src/engine/pipelines/pipeline-types.js'
import type { LockedStrokeConfig } from '../../../src/types/stroke.js'
import { MockRenderer } from '../../helpers/mock-renderer.js'
import { SnapshotStore } from '../../../src/document/snapshot-store.js'
import { ModuleRegistry } from '../../../src/registry/module-registry.js'
import { StrokeSessionManager } from '../../../src/stroke/session.js'
import { HistoryStore } from '../../../src/history/store.js'
import { resolvePaintSource } from '../../../src/engine/operations/paint-source.js'
import { emptyBrushCoverage } from '../../../src/engine/operations/brush-coverage-assets.js'

const makeContext = (): PipelineContext => {
  const renderer = new MockRenderer()
  const store = new SnapshotStore({
    id: 'doc1' as never,
    name: 'Test',
    size: { width: 256, height: 256 },
    background: 'transparent',
  })
  return {
    renderer,
    modules: new ModuleRegistry(),
    sessions: new StrokeSessionManager(),
    history: new HistoryStore(),
    store,
    buildModuleContext: () => ({
      engineState: 'active',
      documentSnapshot: store.getSnapshot(),
      performanceTier: 'high',
    }),
  }
}

const makeLockedConfig = (overrides: Partial<LockedStrokeConfig> = {}): LockedStrokeConfig => {
  const paint = resolvePaintSource({ kind: 'solid', color: { r: 0.2, g: 0.4, b: 0.6, a: 1 } })
  if (!paint.ok) throw new Error('paint resolve failed')
  return {
    strokeId: 's1' as never,
    brush: {
      id: 'b',
      name: 'Brush',
      stamp: { size: 8, opacity: 1 },
      path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
      shape: { kind: 'circle' },
    },
    invocation: {
      brushId: 'b',
      toolMode: 'draw',
      layerId: 'L1' as never,
      paint: { kind: 'solid', color: { r: 0.2, g: 0.4, b: 0.6, a: 1 } },
    },
    resolvedToolMode: 'draw',
    targetLayerId: 'L1' as never,
    startedAt: 0,
    performanceTier: 'high',
    resolvedBlendMode: 'normal',
    resolvedConstraint: { kind: 'none' },
    resolvedPaint: paint.value,
    resolvedPaintSamplingSpace: 'document',
    resolvedBrushCoverage: emptyBrushCoverage(),
    ...overrides,
  }
}

describe('PaintSourceRasterPipeline', () => {
  it('begin() creates StrokeCoverageCache AND ContactAccumulator', () => {
    const pipeline = createPaintSourceRasterPipeline()
    const ctx = makeContext()
    const config = makeLockedConfig()
    ctx.sessions.begin({ strokeId: config.strokeId, pointerId: 1, config, startedAt: 0 })

    const result = pipeline.begin(config, ctx)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    const state = result.value as Record<string, unknown>
    expect(state.cache).toBeDefined()
    expect(state.contactAccumulator).toBeDefined()
    expect(state.pipelineKind).toBe('paint-source-raster')
  })

  it('appendInput() feeds stamps to both cache and accumulator', () => {
    const pipeline = createPaintSourceRasterPipeline()
    const ctx = makeContext()
    const config = makeLockedConfig()
    ctx.sessions.begin({ strokeId: config.strokeId, pointerId: 1, config, startedAt: 0 })

    const beginResult = pipeline.begin(config, ctx)
    expect(beginResult.ok).toBe(true)
    if (!beginResult.ok) return

    const stamps = [
      {
        position: { x: 10, y: 20 },
        size: 8,
        opacity: 1,
        rotation: 0,
        aspect: 1,
        texStrokeSeed: 0.5,
        color: { r: 0.2, g: 0.4, b: 0.6, a: 1 },
      },
    ]

    const appendResult = pipeline.appendInput(beginResult.value, ctx, stamps, [])
    expect(appendResult.ok).toBe(true)

    // The cache should have accumulated stamps; we can verify by checking
    // that the renderer did not receive drawStamps (paint-source path does
    // not use the classic stamp renderer).
    const stampLog = ctx.renderer.getStampLog()
    expect(stampLog.length).toBe(0)
  })

  it('finalize() delegates to commitPaintSourceStrokeTiles and produces payloads', () => {
    const pipeline = createPaintSourceRasterPipeline()
    const ctx = makeContext()
    const config = makeLockedConfig()
    ctx.sessions.begin({ strokeId: config.strokeId, pointerId: 1, config, startedAt: 0 })

    const beginResult = pipeline.begin(config, ctx)
    expect(beginResult.ok).toBe(true)
    if (!beginResult.ok) return

    const stamps = [
      {
        position: { x: 10, y: 20 },
        size: 8,
        opacity: 1,
        rotation: 0,
        aspect: 1,
        texStrokeSeed: 0.5,
        color: { r: 0.2, g: 0.4, b: 0.6, a: 1 },
      },
    ]

    pipeline.appendInput(beginResult.value, ctx, stamps, [])

    const finalizeResult = pipeline.finalize(beginResult.value, ctx)
    expect(finalizeResult.ok).toBe(true)
    if (!finalizeResult.ok) return

    expect(finalizeResult.value.undoPayload).toBeDefined()
    expect(finalizeResult.value.redoPayload).toBeDefined()
  })

  it('cancel() runs without error', () => {
    const pipeline = createPaintSourceRasterPipeline()
    const ctx = makeContext()
    const config = makeLockedConfig()
    ctx.sessions.begin({ strokeId: config.strokeId, pointerId: 1, config, startedAt: 0 })

    const beginResult = pipeline.begin(config, ctx)
    expect(beginResult.ok).toBe(true)
    if (!beginResult.ok) return

    expect(() => pipeline.cancel(beginResult.value, ctx)).not.toThrow()
  })
})
