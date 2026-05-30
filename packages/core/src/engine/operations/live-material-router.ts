import type { BrushDefinition } from '../../types/brush.js'
import type { Layer } from '../../types/layer.js'
import type { LockedStrokeConfig, ToolMode } from '../../types/stroke.js'
import type { PerformanceTier } from '../../performance/index.js'

export type MaterialStrokeRoute =
  | { readonly kind: 'classic-raster'; readonly reason: string }
  | { readonly kind: 'paint-source-raster'; readonly reason: string }
  | { readonly kind: 'watercolor-wet'; readonly reason: string }
  | { readonly kind: 'live-material-acrylic'; readonly reason: string }
  | { readonly kind: 'live-material-oil'; readonly reason: string }
  | { readonly kind: 'crayon-raster'; readonly reason: string }
  | { readonly kind: 'unsupported-material'; readonly reason: string }

export type DecideMaterialStrokeRouteInput = {
  readonly brush: BrushDefinition
  readonly layer: Layer
  readonly toolMode: ToolMode
  readonly performanceTier: PerformanceTier
  readonly lockedConfig?: LockedStrokeConfig
}

const hasPaintSourceRasterCoverage = (config: LockedStrokeConfig | undefined): boolean =>
  !!config?.resolvedBrushCoverage

export const decideMaterialStrokeRoute = (
  input: DecideMaterialStrokeRouteInput,
): MaterialStrokeRoute => {
  const brushFamily = input.brush.material?.family
  const { layer } = input

  if (input.toolMode === 'erase') {
    if (layer.kind === 'material_raster' && (layer.materialFamily === 'acrylic' || layer.materialFamily === 'oil')) {
      return {
        kind: 'unsupported-material',
        reason: `${layer.materialFamily} material erasing requires material-channel removal; classic alpha erase would leave hidden material state behind`,
      }
    }
    return { kind: 'classic-raster', reason: 'erase strokes remain coverage-only on non-live-material routes' }
  }

  if (brushFamily === 'watercolor') {
    if (
      input.performanceTier !== 'low' &&
      layer.kind === 'material_raster' &&
      layer.materialFamily === 'watercolor'
    ) {
      return { kind: 'watercolor-wet', reason: 'watercolor brush on watercolor material_raster layer' }
    }
    if (hasPaintSourceRasterCoverage(input.lockedConfig)) {
      return { kind: 'paint-source-raster', reason: 'watercolor did not enter wet route and needs masked PaintSource rasterization' }
    }
    return { kind: 'classic-raster', reason: 'watercolor brush outside wet route preserves existing classic fallback' }
  }

  if (brushFamily === 'acrylic' || brushFamily === 'oil') {
    if (layer.kind !== 'material_raster') {
      if (hasPaintSourceRasterCoverage(input.lockedConfig)) {
        return { kind: 'paint-source-raster', reason: `${brushFamily} brush on paint_raster preserves existing masked PaintSource behavior` }
      }
      return { kind: 'classic-raster', reason: `${brushFamily} brush on paint_raster preserves existing classic raster behavior` }
    }
    if (layer.materialFamily !== brushFamily) {
      return {
        kind: 'unsupported-material',
        reason: `${brushFamily} live material brush cannot paint a ${layer.materialFamily} material_raster layer`,
      }
    }
    return {
      kind: brushFamily === 'acrylic' ? 'live-material-acrylic' : 'live-material-oil',
      reason: `${brushFamily} brush on matching ${brushFamily} material_raster layer`,
    }
  }

  // Crayon substrate-reactive route
  if (input.brush.id === 'preset-crayon' || input.brush.id === 'preset-crayon-substrate-review') {
    if (hasPaintSourceRasterCoverage(input.lockedConfig)) {
      return { kind: 'crayon-raster', reason: 'crayon brush on paint_raster layer' }
    }
    return { kind: 'classic-raster', reason: 'crayon without PaintSource coverage' }
  }

  if (hasPaintSourceRasterCoverage(input.lockedConfig)) {
    return { kind: 'paint-source-raster', reason: 'resolved PaintSource coverage requires CPU masked-source raster path' }
  }

  return { kind: 'classic-raster', reason: 'plain raster stroke path preserved' }
}

export const isLiveMaterialRoute = (
  route: MaterialStrokeRoute,
): route is Extract<MaterialStrokeRoute, { readonly kind: 'live-material-acrylic' | 'live-material-oil' }> =>
  route.kind === 'live-material-acrylic' || route.kind === 'live-material-oil'
