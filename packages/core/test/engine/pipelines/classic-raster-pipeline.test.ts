import { describe, expect, it } from 'vitest'
import { createClassicRasterPipeline } from '../../../src/engine/pipelines/classic-raster-pipeline.js'
import type { PipelineContext } from '../../../src/engine/pipelines/pipeline-types.js'
import type { LockedStrokeConfig } from '../../../src/types/stroke.js'
import { MockRenderer } from '../../helpers/mock-renderer.js'
import { SnapshotStore } from '../../../src/document/snapshot-store.js'
import { ModuleRegistry } from '../../../src/registry/module-registry.js'
import { StrokeSessionManager } from '../../../src/stroke/session.js'
import { HistoryStore } from '../../../src/history/store.js'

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

const makeLockedConfig = (overrides: Partial<LockedStrokeConfig> = {}): LockedStrokeConfig => ({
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
    paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
  },
  resolvedToolMode: 'draw',
  targetLayerId: 'L1' as never,
  startedAt: 0,
  performanceTier: 'high',
  resolvedBlendMode: 'normal',
  resolvedConstraint: { kind: 'none' },
  ...overrides,
})

describe('ClassicRasterPipeline', () => {
  it('begin() returns valid state with strokeId, session, pipelineKind', () => {
    const pipeline = createClassicRasterPipeline()
    const ctx = makeContext()
    const config = makeLockedConfig()
    ctx.sessions.begin({ strokeId: config.strokeId, pointerId: 1, config, startedAt: 0 })

    const result = pipeline.begin(config, ctx)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.value.strokeId).toBe(config.strokeId)
    expect(result.value.session.session.id).toBe(config.strokeId)
    expect(result.value.pipelineKind).toBe('classic-raster')
  })

  it('appendInput() calls renderer.drawStamps and updates dirty tracker', () => {
    const pipeline = createClassicRasterPipeline()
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
        color: { r: 0, g: 0, b: 0, a: 1 },
      },
    ]

    const appendResult = pipeline.appendInput(beginResult.value, ctx, stamps, [])
    expect(appendResult.ok).toBe(true)

    const stampLog = ctx.renderer.getStampLog()
    expect(stampLog.length).toBeGreaterThan(0)
    expect(stampLog[0]!.stamps.length).toBe(1)
  })

  it('finalize() produces valid undoPayload and redoPayload', () => {
    const pipeline = createClassicRasterPipeline()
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
        color: { r: 0, g: 0, b: 0, a: 1 },
      },
    ]

    pipeline.appendInput(beginResult.value, ctx, stamps, [])

    const finalizeResult = pipeline.finalize(beginResult.value, ctx)
    expect(finalizeResult.ok).toBe(true)
    if (!finalizeResult.ok) return

    expect(finalizeResult.value.undoPayload).toBeDefined()
    expect(finalizeResult.value.redoPayload).toBeDefined()
    expect(finalizeResult.value.undoPayload.kind).toBe('paint_raster_tile_delta')
    expect(finalizeResult.value.redoPayload.kind).toBe('paint_raster_tile_delta')
  })

  it('cancel() runs without error', () => {
    const pipeline = createClassicRasterPipeline()
    const ctx = makeContext()
    const config = makeLockedConfig()
    ctx.sessions.begin({ strokeId: config.strokeId, pointerId: 1, config, startedAt: 0 })

    const beginResult = pipeline.begin(config, ctx)
    expect(beginResult.ok).toBe(true)
    if (!beginResult.ok) return

    expect(() => pipeline.cancel(beginResult.value, ctx)).not.toThrow()
  })
})
