import { describe, expect, it } from 'vitest'
import { decideMaterialStrokeRoute } from '../../src/engine/operations/live-material-router.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import type { Layer } from '../../src/types/layer.js'
import type { PerformanceTier } from '../../src/performance/tier.js'

// Fixtures
const paintLayer: Layer = { id: 'l1' as never, kind: 'paint_raster', name: 'Paint', opacity: 1 }
const materialLayer = (family: 'watercolor' | 'acrylic' | 'oil'): Layer => ({
  id: 'l2' as never, kind: 'material_raster' as const,
  name: family, opacity: 1,
  materialFamily: family,
})

const baseBrush: BrushDefinition = {
  id: 'test-brush', name: 'Test Brush',
  stamp: { size: 4, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

const lockedWithCoverage = {
  resolvedBrushCoverage: { kind: 'empty' as const, size: { width: 1, height: 1 } },
  resolvedPaintSource: undefined,
  resolvedToolMode: 'draw' as const,
  brush: baseBrush,
} as any

describe('live material route decision', () => {
  it('watercolor brush + watercolor material layer routes to watercolor-wet on high tier', () => {
    const route = decideMaterialStrokeRoute({
      brush: { ...baseBrush, material: { family: 'watercolor' as const } },
      layer: materialLayer('watercolor'),
      toolMode: 'draw',
      performanceTier: 'high' as PerformanceTier,
    })
    expect(route.kind).toBe('watercolor-wet')
  })

  it('watercolor brush + watercolor material layer routes to classic-raster on low tier', () => {
    const route = decideMaterialStrokeRoute({
      brush: { ...baseBrush, material: { family: 'watercolor' as const } },
      layer: materialLayer('watercolor'),
      toolMode: 'draw',
      performanceTier: 'low' as PerformanceTier,
    })
    expect(route.kind).toBe('classic-raster')
  })

  it('acrylic brush + acrylic material layer routes to live-material-acrylic', () => {
    const route = decideMaterialStrokeRoute({
      brush: { ...baseBrush, material: { family: 'acrylic' as const } },
      layer: materialLayer('acrylic'),
      toolMode: 'draw',
      performanceTier: 'high' as PerformanceTier,
    })
    expect(route.kind).toBe('live-material-acrylic')
  })

  it('oil brush + oil material layer routes to live-material-oil', () => {
    const route = decideMaterialStrokeRoute({
      brush: { ...baseBrush, material: { family: 'oil' as const } },
      layer: materialLayer('oil'),
      toolMode: 'draw',
      performanceTier: 'high' as PerformanceTier,
    })
    expect(route.kind).toBe('live-material-oil')
  })

  it('acrylic brush on paint_raster layer routes to classic-raster', () => {
    const route = decideMaterialStrokeRoute({
      brush: { ...baseBrush, material: { family: 'acrylic' as const } },
      layer: paintLayer,
      toolMode: 'draw',
      performanceTier: 'high' as PerformanceTier,
    })
    expect(route.kind).toBe('classic-raster')
  })

  it('oil brush on non-matching material_raster layer returns unsupported-material', () => {
    const route = decideMaterialStrokeRoute({
      brush: { ...baseBrush, material: { family: 'oil' as const } },
      layer: materialLayer('watercolor'),
      toolMode: 'draw',
      performanceTier: 'high' as PerformanceTier,
    })
    expect(route.kind).toBe('unsupported-material')
  })

  it('default brush on material_raster falls to classic-raster', () => {
    const route = decideMaterialStrokeRoute({
      brush: baseBrush,
      layer: materialLayer('watercolor'),
      toolMode: 'draw',
      performanceTier: 'high' as PerformanceTier,
    })
    expect(route.kind).toBe('classic-raster')
  })

  it('preserves plain classic raster routing for no-material brush + paint layer', () => {
    const route = decideMaterialStrokeRoute({
      brush: baseBrush,
      layer: paintLayer,
      toolMode: 'draw',
      performanceTier: 'high',
    })
    expect(route.kind).toBe('classic-raster')
  })

  it('preserves PaintSource masked raster routing when brush coverage was resolved', () => {
    const route = decideMaterialStrokeRoute({
      brush: baseBrush,
      layer: paintLayer,
      toolMode: 'draw',
      performanceTier: 'high',
      lockedConfig: lockedWithCoverage,
    })
    expect(route.kind).toBe('paint-source-raster')
  })
})
