import type { MaterialFamily } from '../types/layer.js'
import { getResolver } from './param-resolver.js'

export type LiveMaterialFamily = 'acrylic' | 'oil'

export type LiveMaterialLayerParams = {
  readonly flow: number
  readonly load: number
  readonly body: number
  readonly wetness: number
  readonly workability: number
  readonly tackiness: number
  readonly dryness: number
  readonly pickup: number
  readonly smear: number
  readonly blend: number
  readonly setSpeed: number
  readonly surfaceTooth: number
  readonly blender: boolean
  readonly surfaceState: string
}

export const isLiveMaterialFamily = (family: MaterialFamily): family is LiveMaterialFamily =>
  family === 'acrylic' || family === 'oil'

/**
 * Resolve live-material (acrylic / oil) params from brush and layer bags.
 *
 * Thin wrapper around the schema-based resolver. Strips the `family`
 * discriminator so the return shape matches the legacy
 * `LiveMaterialLayerParams` contract.
 */
export const resolveLiveMaterialParams = (
  family: LiveMaterialFamily,
  brushParams?: Readonly<Record<string, unknown>>,
  layerParams?: Readonly<Record<string, unknown>>,
): LiveMaterialLayerParams => {
  const resolved = getResolver(family).resolve(brushParams, layerParams)
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { family: _family, ...rest } = resolved
  return rest as LiveMaterialLayerParams
}
