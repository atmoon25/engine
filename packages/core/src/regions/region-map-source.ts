import type { EngineResult } from '../types/result.js'
import { err, ok } from '../util/result.js'
import type {
  RegionId, RegionMapFormat, RegionMapSource,
} from '../types/region-map.js'
import { MAX_REGION_ID_U16 } from '../types/region-map.js'

export type ResolvedRegionMapSource = {
  readonly format: RegionMapFormat
  readonly data: Uint8Array | Uint16Array
  readonly regionIds: readonly RegionId[]
}

/**
 * Validate a host-supplied {@link RegionMapSource} against the document
 * dimensions, copy its data into engine-owned memory, and compute the
 * sorted set of positive region ids it contains. Region id 0 is the
 * sentinel "no region" and is never reported in `regionIds`.
 *
 * Validation rules (v1):
 *   - dimensions must be positive integers
 *   - dimensions must exactly match the current document
 *   - data length must equal `width * height`
 *   - every pixel value must be a finite, non-negative integer (the
 *     typed array contract guarantees integral, the format upper bound
 *     guarantees in-range)
 *
 * The returned buffer is a fresh allocation owned by the caller; the
 * engine never holds a reference to the host's source buffer past this
 * function.
 */
export const resolveRegionMapSource = (
  source: RegionMapSource,
  documentWidth: number,
  documentHeight: number,
): EngineResult<ResolvedRegionMapSource> => {
  if (!source || typeof source !== 'object') {
    return err('invalid_argument', 'region map source is required')
  }
  if (!Number.isFinite(source.width) || !Number.isFinite(source.height) ||
      source.width <= 0 || source.height <= 0 ||
      Math.floor(source.width) !== source.width ||
      Math.floor(source.height) !== source.height) {
    return err('invalid_argument',
      `region map dimensions ${source.width}x${source.height} must be positive integers`)
  }
  if (source.width !== documentWidth || source.height !== documentHeight) {
    return err('invalid_argument',
      `region map dimensions ${source.width}x${source.height} do not match document ${documentWidth}x${documentHeight}`)
  }
  const total = documentWidth * documentHeight

  if (source.kind === 'uint8-region-map') {
    if (!(source.data instanceof Uint8Array)) {
      return err('invalid_argument', 'uint8-region-map data must be a Uint8Array')
    }
    if (source.data.length !== total) {
      return err('invalid_argument',
        `uint8-region-map data length ${source.data.length} does not match expected ${total}`)
    }
    // Defensive copy — host can mutate the source after register.
    const copy = new Uint8Array(source.data)
    const ids = collectPositiveIdsU8(copy)
    return ok({ format: 'uint8', data: copy, regionIds: ids })
  }

  if (source.kind === 'uint16-region-map') {
    if (!(source.data instanceof Uint16Array)) {
      return err('invalid_argument', 'uint16-region-map data must be a Uint16Array')
    }
    if (source.data.length !== total) {
      return err('invalid_argument',
        `uint16-region-map data length ${source.data.length} does not match expected ${total}`)
    }
    const copy = new Uint16Array(source.data)
    const ids = collectPositiveIdsU16(copy)
    // Uint16Array values are inherently bounded to [0, 65535]; the upper
    // bound check is a no-op but kept explicit for readability.
    if (ids.length > 0 && ids[ids.length - 1]! > MAX_REGION_ID_U16) {
      return err('invalid_argument',
        `region id exceeds MAX_REGION_ID_U16 (${MAX_REGION_ID_U16})`)
    }
    return ok({ format: 'uint16', data: copy, regionIds: ids })
  }

  return err('invalid_argument',
    `unknown region map source kind: ${(source as { kind?: string }).kind}`)
}

const collectPositiveIdsU8 = (data: Uint8Array): readonly RegionId[] => {
  const seen = new Uint8Array(256) // 256 possible values
  for (let i = 0; i < data.length; i++) {
    const v = data[i]!
    if (v !== 0) seen[v] = 1
  }
  const out: RegionId[] = []
  for (let v = 1; v < 256; v++) {
    if (seen[v] === 1) out.push(v)
  }
  return out
}

const collectPositiveIdsU16 = (data: Uint16Array): readonly RegionId[] => {
  // Sparse set — most maps use a tiny fraction of the 65k possible ids,
  // so a hash set walks faster than a 65k Uint8 dense bitmap.
  const set = new Set<number>()
  for (let i = 0; i < data.length; i++) {
    const v = data[i]!
    if (v !== 0) set.add(v)
  }
  const out = Array.from(set)
  out.sort((a, b) => a - b)
  return out
}
