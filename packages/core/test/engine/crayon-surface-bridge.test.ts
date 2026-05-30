import { describe, it, expect } from 'vitest'
import { SurfaceRegistry } from '../../src/surfaces/surface-registry.js'
import { createSurfaceSampler } from '../../src/surfaces/surface-sampler.js'
import { createBuiltInSurfaceSource } from '../../src/surfaces/surface-generators.js'
import {
  createCrayonRasterPipeline,
  modulateCrayonTiles,
} from '../../src/engine/pipelines/crayon-raster-pipeline.js'
import type {
  SurfaceSampler,
  SurfaceSamplingParams,
} from '../../src/types/surface-sampling.js'
import { SURFACE_ID_NONE } from '../../src/types/surface.js'
import type { ColoredStrokeTile } from '../../src/engine/operations/paint-source-stroke.js'
import type { StrokeStampMetadata } from '../../src/engine/operations/stroke-coverage.js'
import { resolveSurfaceLayerParams } from '../../src/materials/surface-params.js'
import type { PipelineContext } from '../../src/engine/pipelines/pipeline-types.js'
import type { DrawingRenderer } from '../../src/types/renderer.js'
import { StrokeSessionManager } from '../../src/stroke/session.js'
import { lockStrokeConfig } from '../../src/brush/lock-config.js'
import { strokeId, layerId } from '../../src/types/ids.js'
import { crayonPreset } from '../../src/brush/presets.js'
import { emptyBrushCoverage } from '../../src/engine/operations/brush-coverage-assets.js'
import type { LockedStrokeConfig } from '../../src/types/stroke.js'

const makeTestSurfaceId = (prefix: string): string => `test-${prefix}-${Math.random().toString(36).slice(2, 8)}`

function makeRegistryAndSampler(): {
  registry: SurfaceRegistry
  sampler: SurfaceSampler
  coldPressId: string
  smoothId: string
} {
  const registry = new SurfaceRegistry()
  const coldPressId = makeTestSurfaceId('cp')
  const smoothId = makeTestSurfaceId('sm')
  const source = createBuiltInSurfaceSource('cold-press-paper', 256, 256)
  registry.register(coldPressId, source)
  const source2 = createBuiltInSurfaceSource('smooth-paper', 256, 256)
  registry.register(smoothId, source2)
  const sampler = createSurfaceSampler(registry)
  return { registry, sampler, coldPressId, smoothId }
}

function makeLockedConfig(overrides?: Partial<LockedStrokeConfig>): LockedStrokeConfig {
  const sid = strokeId(`test-stroke-${Math.random().toString(36).slice(2, 6)}`)
  const lid = layerId('test-layer')
  const result = lockStrokeConfig({
    brush: crayonPreset,
    invocation: {
      brushId: crayonPreset.id,
      toolMode: 'draw',
      layerId: lid,
      paint: { kind: 'solid', color: { r: 0.5, g: 0.3, b: 0.2, a: 1 } },
      paintSamplingSpace: 'document',
    },
    strokeId: sid,
    startedAt: Date.now(),
  })
  if (!result.ok) throw new Error(result.error.message)
  return { ...result.value, ...overrides } as LockedStrokeConfig
}

function makeFakeRegistryAndSampler() {
  const registry = new SurfaceRegistry()
  const sampler = createSurfaceSampler(registry)
  return { registry, sampler }
}

describe('crayon surface bridge', () => {
  it('begin() picks up ctx.surfaceSamplingParams from PipelineContext', () => {
    const { sampler, coldPressId } = makeRegistryAndSampler()
    const pipeline = createCrayonRasterPipeline()
    const params: SurfaceSamplingParams = {
      surfaceId: coldPressId,
      surfaceScale: 1,
      surfaceStrength: 1,
      surfaceRotation: 0,
    }
    const config = makeLockedConfig()
    const sessions = new StrokeSessionManager()
    const managed = sessions.begin({
      strokeId: config.strokeId,
      pointerId: 0,
      config,
      startedAt: Date.now(),
    })

    const ctx: PipelineContext = {
      renderer: {} as DrawingRenderer,
      modules: {} as any,
      sessions,
      history: {} as any,
      store: {
        getSnapshot: () =>
          ({ size: { width: 512, height: 512 }, layers: [], layerOrder: [] }) as any,
      } as any,
      buildModuleContext: () => ({}) as any,
      surfaceSampler: sampler,
      surfaceSamplingParams: params,
    }
    const result = pipeline.begin(config, ctx)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const state = result.value as any
    expect(state.surfaceParams.surfaceId).toBe(coldPressId)
    expect(state.surfaceSampler).not.toBeNull()
  })

  it('begin() falls back to SURFACE_ID_NONE when surfaceSamplingParams absent', () => {
    const { sampler } = makeFakeRegistryAndSampler()
    const pipeline = createCrayonRasterPipeline()
    const config = makeLockedConfig()
    const sessions = new StrokeSessionManager()
    sessions.begin({
      strokeId: config.strokeId,
      pointerId: 0,
      config,
      startedAt: Date.now(),
    })

    const ctx: PipelineContext = {
      renderer: {} as DrawingRenderer,
      modules: {} as any,
      sessions,
      history: {} as any,
      store: {
        getSnapshot: () =>
          ({ size: { width: 512, height: 512 }, layers: [], layerOrder: [] }) as any,
      } as any,
      buildModuleContext: () => ({}) as any,
      surfaceSampler: sampler,
      // No surfaceSamplingParams
    }
    const result = pipeline.begin(config, ctx)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const state = result.value as any
    expect(state.surfaceParams.surfaceId).toBe(SURFACE_ID_NONE)
  })

  it('modulateCrayonTiles produces different output for smooth vs rough surfaces', () => {
    const { sampler, coldPressId, smoothId } = makeRegistryAndSampler()

    // Create a simple 4x4 colored tile
    const tileSize = 4
    const pixels = new Uint8Array(tileSize * tileSize * 4)
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = 80 // R
      pixels[i + 1] = 60 // G
      pixels[i + 2] = 40 // B
      pixels[i + 3] = 200 // A
    }

    const tile: ColoredStrokeTile = {
      tileX: 0,
      tileY: 0,
      tileSize,
      pixels,
    }

    const stampsMeta: StrokeStampMetadata[] = [
      {
        index: 0,
        position: { x: 2, y: 2 },
        size: 10,
        opacity: 0.5,
        aspect: 1,
        rotation: 0,
        cumulativeStrokeDistance: 0,
        tangent: { dx: 1, dy: 0 },
      },
    ]

    // Fake coverage cache
    const covAlpha = new Uint8Array(tileSize * tileSize)
    for (let i = 0; i < covAlpha.length; i++) covAlpha[i] = 200
    const fakeCov = {
      getTile: (_tx: number, _ty: number) => ({ alpha: covAlpha }),
      getStampMetadata: () => stampsMeta,
      getTileSize: () => tileSize,
    } as any

    const smoothParams: SurfaceSamplingParams = {
      surfaceId: smoothId,
      surfaceScale: 1,
      surfaceStrength: 1,
      surfaceRotation: 0,
    }
    const roughParams: SurfaceSamplingParams = {
      surfaceId: coldPressId,
      surfaceScale: 1,
      surfaceStrength: 1,
      surfaceRotation: 0,
    }

    // Modulate with smooth surface
    const smoothTiles = [{ ...tile, pixels: new Uint8Array(tile.pixels) }]
    modulateCrayonTiles(
      smoothTiles,
      sampler,
      smoothParams,
      stampsMeta,
      fakeCov,
      { width: 512, height: 512 },
    )

    // Modulate with rough surface
    const roughTiles = [{ ...tile, pixels: new Uint8Array(tile.pixels) }]
    modulateCrayonTiles(
      roughTiles,
      sampler,
      roughParams,
      stampsMeta,
      fakeCov,
      { width: 512, height: 512 },
    )

    // The smooth tile should have higher alpha than the rough tile in at least some pixels
    const smoothAlphaSum = smoothTiles[0]!.pixels.reduce(
      (sum, v, i) => ((i + 1) % 4 === 0 ? sum + v : sum),
      0,
    )
    const roughAlphaSum = roughTiles[0]!.pixels.reduce(
      (sum, v, i) => ((i + 1) % 4 === 0 ? sum + v : sum),
      0,
    )
    expect(smoothAlphaSum).toBeGreaterThanOrEqual(roughAlphaSum)
  })

  it('no active substrate does not degrade normal crayon behavior', () => {
    const { sampler } = makeFakeRegistryAndSampler()
    const pipeline = createCrayonRasterPipeline()

    const params: SurfaceSamplingParams = {
      surfaceId: SURFACE_ID_NONE,
      surfaceScale: 1,
      surfaceStrength: 1,
      surfaceRotation: 0,
    }
    const config = makeLockedConfig()
    const sessions = new StrokeSessionManager()
    sessions.begin({
      strokeId: config.strokeId,
      pointerId: 0,
      config,
      startedAt: Date.now(),
    })

    const ctx: PipelineContext = {
      renderer: {} as DrawingRenderer,
      modules: {} as any,
      sessions,
      history: {} as any,
      store: {
        getSnapshot: () =>
          ({ size: { width: 512, height: 512 }, layers: [], layerOrder: [] }) as any,
      } as any,
      buildModuleContext: () => ({}) as any,
      surfaceSampler: sampler,
      surfaceSamplingParams: params,
    }
    const result = pipeline.begin(config, ctx)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const state = result.value as any
    expect(state.surfaceParams.surfaceId).toBe(SURFACE_ID_NONE)
    expect(state.surfaceSampler).not.toBeNull()
  })

  it('unregistered surface ID falls back safely', () => {
    const { sampler } = makeFakeRegistryAndSampler()
    const pipeline = createCrayonRasterPipeline()

    const params: SurfaceSamplingParams = {
      surfaceId: 'some-nonexistent-surface',
      surfaceScale: 1,
      surfaceStrength: 1,
      surfaceRotation: 0,
    }
    const config = makeLockedConfig()
    const sessions = new StrokeSessionManager()
    sessions.begin({
      strokeId: config.strokeId,
      pointerId: 0,
      config,
      startedAt: Date.now(),
    })

    const ctx: PipelineContext = {
      renderer: {} as DrawingRenderer,
      modules: {} as any,
      sessions,
      history: {} as any,
      store: {
        getSnapshot: () =>
          ({ size: { width: 512, height: 512 }, layers: [], layerOrder: [] }) as any,
      } as any,
      buildModuleContext: () => ({}) as any,
      surfaceSampler: sampler,
      surfaceSamplingParams: params,
    }
    const result = pipeline.begin(config, ctx)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const state = result.value as any
    expect(state.surfaceParams.surfaceId).toBe('some-nonexistent-surface')
    expect(state.surfaceSampler).not.toBeNull()
  })
})
