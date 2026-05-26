import { describe, expect, it } from 'vitest'
import { PipelineRegistry } from '../../../src/engine/pipelines/pipeline-registry.js'
import { createClassicRasterPipeline } from '../../../src/engine/pipelines/classic-raster-pipeline.js'
import { createPaintSourceRasterPipeline } from '../../../src/engine/pipelines/paint-source-raster-pipeline.js'
import type { MaterialStrokeRouteKind } from '../../../src/engine/pipelines/pipeline-types.js'
import type { BrushDefinition } from '../../../src/types/brush.js'
import type { Layer } from '../../../src/types/layer.js'
import type { LockedStrokeConfig } from '../../../src/types/stroke.js'

const baseBrush: BrushDefinition = {
  id: 'b',
  name: 'Brush',
  stamp: { size: 8, opacity: 1 },
  path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

const paintLayer: Layer = {
  kind: 'paint_raster',
  id: 'paint' as never,
  name: 'Paint',
  visible: true,
  locked: false,
  opacity: 1,
  blendMode: 'normal',
}

const materialLayer = (family: 'watercolor' | 'acrylic' | 'oil'): Layer => ({
  kind: 'material_raster',
  id: family as never,
  name: family,
  visible: true,
  locked: false,
  opacity: 1,
  blendMode: 'normal',
  materialFamily: family,
})

const makeLockedConfig = (overrides: Partial<LockedStrokeConfig> = {}): LockedStrokeConfig => ({
  strokeId: 's1' as never,
  brush: baseBrush,
  invocation: {
    brushId: 'b',
    toolMode: 'draw',
    layerId: 'paint' as never,
    paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
  },
  resolvedToolMode: 'draw',
  targetLayerId: 'paint' as never,
  startedAt: 0,
  performanceTier: 'high',
  resolvedBlendMode: 'normal',
  resolvedConstraint: { kind: 'none' },
  ...overrides,
})

describe('PipelineRegistry', () => {
  it('register/get/has basic lifecycle', () => {
    const registry = new PipelineRegistry()
    const pipeline = createClassicRasterPipeline()

    expect(registry.has('classic-raster')).toBe(false)
    expect(registry.get('classic-raster')).toBeUndefined()

    registry.register('classic-raster', pipeline)

    expect(registry.has('classic-raster')).toBe(true)
    expect(registry.get('classic-raster')).toBe(pipeline)
  })

  it('select() returns classic-raster for plain brush on paint_raster layer', () => {
    const registry = new PipelineRegistry()
    const config = makeLockedConfig()
    const kind = registry.select(config, paintLayer)
    expect(kind).toBe('classic-raster')
  })

  it('select() returns unsupported-material for acrylic brush on oil material_raster layer', () => {
    const registry = new PipelineRegistry()
    const brush: BrushDefinition = {
      ...baseBrush,
      material: { family: 'acrylic' },
    }
    const config = makeLockedConfig({ brush })
    const kind = registry.select(config, materialLayer('oil'))
    expect(kind).toBe('unsupported-material')
  })

  it('select() returns unsupported-material for oil brush on watercolor material_raster layer', () => {
    const registry = new PipelineRegistry()
    const brush: BrushDefinition = {
      ...baseBrush,
      material: { family: 'oil' },
    }
    const config = makeLockedConfig({ brush })
    const kind = registry.select(config, materialLayer('watercolor'))
    expect(kind).toBe('unsupported-material')
  })

  it('allows multiple registrations', () => {
    const registry = new PipelineRegistry()
    const classic = createClassicRasterPipeline()
    const paintSource = createPaintSourceRasterPipeline()

    registry.register('classic-raster', classic)
    registry.register('paint-source-raster', paintSource)

    expect(registry.has('classic-raster')).toBe(true)
    expect(registry.has('paint-source-raster')).toBe(true)
    expect(registry.get('classic-raster')).toBe(classic)
    expect(registry.get('paint-source-raster')).toBe(paintSource)
  })

  it('overwrites existing registration', () => {
    const registry = new PipelineRegistry()
    const first = createClassicRasterPipeline()
    const second = createClassicRasterPipeline()

    registry.register('classic-raster', first)
    registry.register('classic-raster', second)

    expect(registry.get('classic-raster')).toBe(second)
  })

  it('get() for unregistered kind returns undefined', () => {
    const registry = new PipelineRegistry()
    expect(registry.get('watercolor-wet' as MaterialStrokeRouteKind)).toBeUndefined()
    expect(registry.get('live-material-acrylic' as MaterialStrokeRouteKind)).toBeUndefined()
  })
})
