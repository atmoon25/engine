import type { LockedStrokeConfig } from '../types/stroke.js'
import type { ResolvedMaterialParams } from '../types/material-params.js'
import { getResolver } from '../materials/param-resolver.js'

/**
 * Convenience dispatcher: resolve material params for a locked stroke config.
 *
 * Brush params win over layer params for per-stroke fields; layer-exclusive
 * fields (e.g. paperId) are read from the layer bag only.
 *
 * Returns null when the brush has no material family (non-material stroke).
 */
export const resolveStrokeMaterialParams = (
  config: LockedStrokeConfig,
  layerParams: Readonly<Record<string, unknown>> | undefined,
): ResolvedMaterialParams | null => {
  const family = config.brush.material?.family
  if (!family || family === 'none') return null
  const brushParams = config.brush.material?.params
  return getResolver(family).resolve(brushParams, layerParams)
}
