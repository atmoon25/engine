import type { DocumentPoint } from '../types/primitives.js'
import type { EngineResult } from '../types/result.js'
import type {
  RegionId, RegionMapAsset,
} from '../types/region-map.js'
import { REGION_NONE } from '../types/region-map.js'
import { err, ok } from '../util/result.js'

/**
 * Read the region id at a document-space point. Coordinates are floored
 * to pixel indices (`Math.floor(x|y)`), matching the engine's universal
 * pixel-snap rule for stamp / fill seeds.
 *
 * Out-of-bounds points return {@link REGION_NONE} (success). NaN /
 * infinite components are an `invalid_argument` failure.
 */
export const getRegionIdAtPointInMap = (
  map: { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint16Array },
  point: DocumentPoint,
): EngineResult<RegionId> => {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    return err('invalid_argument', 'region hit-test point must have finite x/y')
  }
  const x = Math.floor(point.x)
  const y = Math.floor(point.y)
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
    return ok(REGION_NONE)
  }
  return ok(map.data[y * map.width + x]!)
}

/**
 * Materialize a binary "is this pixel in {@link regionId}?" mask from a
 * region map. Output is a fresh Uint8Array with `1` for matching pixels
 * and `0` elsewhere. Used by the constraint resolver to fold a
 * `region-ref` constraint into the same ResolvedRasterConstraint shape
 * the rest of the engine already understands.
 *
 * Caller is responsible for validating that `regionId > 0` — passing
 * 0 here would build an "every blocked pixel" mask, which is not a
 * valid operation in v1.
 */
export const buildRegionBinaryMask = (
  map: Pick<RegionMapAsset, 'width' | 'height' | 'data'>,
  regionId: RegionId,
): Uint8Array => {
  const total = map.width * map.height
  const out = new Uint8Array(total)
  const data = map.data
  for (let i = 0; i < total; i++) {
    out[i] = data[i] === regionId ? 1 : 0
  }
  return out
}

/**
 * True when the region map source contains at least one pixel matching
 * the given id. Cheap fast-path for "would this fill be a no-op?".
 */
export const regionContainsId = (
  asset: Pick<RegionMapAsset, 'regionIds'>,
  regionId: RegionId,
): boolean => asset.regionIds.includes(regionId)
