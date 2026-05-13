import { describe, expect, it } from 'vitest'
import { decideMaterialStrokeRoute } from '../../src/engine/operations/live-material-router.js'
import { emptyBrushCoverage } from '../../src/engine/operations/brush-coverage-assets.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import type { Layer } from '../../src/types/layer.js'
import type { LockedStrokeConfig } from '../../src/types/stroke.js'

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

const lockedWithCoverage = {
  resolvedBrushCoverage: emptyBrushCoverage(),
} as LockedStrokeConfig

describe('LiveMaterialRouter route boundary', () => {
  it('preserves plain classic raster routing', () => {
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

  it('preserves watercolor wet routing only for watercolor brush on watercolor material layer at non-low tier', () => {
    const watercolor = { ...baseBrush, material: { family: 'watercolor' as const } }
    expect(decideMaterialStrokeRoute({
      brush: watercolor,
      layer: materialLayer('watercolor'),
      toolMode: 'draw',
      performanceTier: 'high',
    }).kind).toBe('watercolor-wet')
    expect(decideMaterialStrokeRoute({
      brush: watercolor,
      layer: materialLayer('watercolor'),
      toolMode: 'draw',
      performanceTier: 'low',
    }).kind).toBe('classic-raster')
  })

  it('routes matching acrylic and oil material brushes to live material paths', () => {
    expect(decideMaterialStrokeRoute({
      brush: { ...baseBrush, material: { family: 'acrylic' as const } },
      layer: materialLayer('acrylic'),
      toolMode: 'draw',
      performanceTier: 'high',
    }).kind).toBe('live-material-acrylic')
    expect(decideMaterialStrokeRoute({
      brush: { ...baseBrush, material: { family: 'oil' as const } },
      layer: materialLayer('oil'),
      toolMode: 'draw',
      performanceTier: 'high',
    }).kind).toBe('live-material-oil')
  })

  it('rejects oil/acrylic brushes on mismatched material_raster layers', () => {
    expect(decideMaterialStrokeRoute({
      brush: { ...baseBrush, material: { family: 'oil' as const } },
      layer: materialLayer('acrylic'),
      toolMode: 'draw',
      performanceTier: 'high',
    }).kind).toBe('unsupported-material')
  })

  it('preserves legacy oil/acrylic author-label behavior on paint_raster layers', () => {
    expect(decideMaterialStrokeRoute({
      brush: { ...baseBrush, material: { family: 'acrylic' as const } },
      layer: paintLayer,
      toolMode: 'draw',
      performanceTier: 'high',
    }).kind).toBe('classic-raster')
  })
})
