import type { LayerId } from '../types/ids.js'
import type { EngineResult } from '../types/result.js'
import type { RasterConstraint, ResolvedRasterConstraint } from '../types/constraint.js'
import { DEFAULT_CONSTRAINT_MODE } from '../types/constraint.js'
import { err, ok } from '../util/result.js'
import { resolveMaskSourceToBinaryData } from './mask-source.js'
import type { MaskAssetRegistry } from './mask-asset-registry.js'
import type { RegionMapRegistry } from '../regions/region-map-registry.js'
import { buildRegionBinaryMask } from '../regions/region-map-evaluator.js'

export type ResolveRasterConstraintInput = {
  readonly constraint?: RasterConstraint
  readonly documentWidth: number
  readonly documentHeight: number
  /**
   * The layer the operation will write to. Reserved for future
   * `alpha-lock` resolution where the implicit lock source is the
   * target layer itself.
   */
  readonly targetLayerId: LayerId
  readonly maskRegistry: MaskAssetRegistry
  /**
   * Region-map registry for `region-ref` constraints. Optional in the
   * type to keep older callers compiling; ops that opt in to region
   * constraints must wire this through. Resolution against a
   * `region-ref` constraint with no registry returns `invalid_state`.
   */
  readonly regionMapRegistry?: RegionMapRegistry
}

/**
 * Resolve a host-supplied {@link RasterConstraint} into the locked,
 * copy-owned {@link ResolvedRasterConstraint} an operation actually
 * carries through.
 *
 * Resolution rules:
 *  - `kind: 'none'` and missing constraint produce `{ kind: 'none' }`.
 *  - `kind: 'mask-inline'` validates dimensions and converts the source
 *    into a fresh binary buffer. The original input array is never
 *    referenced again.
 *  - `kind: 'mask-ref'` looks up the registry entry and copies its
 *    binary buffer into the resolved constraint. v1 prefers correctness
 *    (operation-locked snapshot) over the marginal memory savings of
 *    sharing the registry buffer — the registry's lifetime and the
 *    operation's lifetime are independent.
 *  - `kind: 'alpha-lock'` returns `unsupported_feature`. v1 reserves
 *    the type without faking the implementation; future work in
 *    `docs/constraints.md`.
 */
export const resolveRasterConstraint = (
  input: ResolveRasterConstraintInput,
): EngineResult<ResolvedRasterConstraint> => {
  const { documentWidth, documentHeight } = input
  const constraint = input.constraint
  if (!constraint || constraint.kind === 'none') {
    return ok({ kind: 'none' })
  }

  if (constraint.kind === 'mask-inline') {
    const resolved = resolveMaskSourceToBinaryData(
      constraint.source, documentWidth, documentHeight,
    )
    if (!resolved.ok) return resolved
    const mode = constraint.mode ?? DEFAULT_CONSTRAINT_MODE
    return ok({
      kind: 'mask',
      width: documentWidth,
      height: documentHeight,
      data: resolved.value,
      mode,
      source: 'inline',
    })
  }

  if (constraint.kind === 'mask-ref') {
    if (typeof constraint.maskId !== 'string' || constraint.maskId.length === 0) {
      return err('invalid_argument', 'mask-ref maskId must be a non-empty string')
    }
    const asset = input.maskRegistry.get(constraint.maskId)
    if (!asset) {
      return err('missing_target', `mask asset '${constraint.maskId}' not registered`)
    }
    if (asset.width !== documentWidth || asset.height !== documentHeight) {
      return err('invalid_argument',
        `mask asset '${constraint.maskId}' size ${asset.width}x${asset.height} ` +
        `does not match document ${documentWidth}x${documentHeight}`)
    }
    const mode = constraint.mode ?? DEFAULT_CONSTRAINT_MODE
    // Copy into the operation. Locking semantics: from this point on, a
    // host that releases / re-registers the underlying asset cannot
    // disturb the in-flight op.
    const data = new Uint8Array(asset.data)
    return ok({
      kind: 'mask',
      width: documentWidth,
      height: documentHeight,
      data,
      mode,
      source: 'asset',
      maskId: constraint.maskId,
    })
  }

  if (constraint.kind === 'region-ref') {
    if (typeof constraint.regionMapId !== 'string' || constraint.regionMapId.length === 0) {
      return err('invalid_argument', 'region-ref regionMapId must be a non-empty string')
    }
    if (!Number.isFinite(constraint.regionId) ||
        Math.floor(constraint.regionId) !== constraint.regionId ||
        constraint.regionId <= 0) {
      return err('invalid_argument',
        `region-ref regionId must be a positive integer (got ${constraint.regionId})`)
    }
    if (!input.regionMapRegistry) {
      return err('invalid_state',
        'region-ref constraint resolved without a region map registry wired through')
    }
    const map = input.regionMapRegistry.get(constraint.regionMapId)
    if (!map) {
      return err('missing_target',
        `region map '${constraint.regionMapId}' not registered`)
    }
    if (map.width !== documentWidth || map.height !== documentHeight) {
      return err('invalid_argument',
        `region map '${constraint.regionMapId}' size ${map.width}x${map.height} ` +
        `does not match document ${documentWidth}x${documentHeight}`)
    }
    const data = buildRegionBinaryMask(map, constraint.regionId)
    const mode = constraint.mode ?? DEFAULT_CONSTRAINT_MODE
    return ok({
      kind: 'mask',
      width: documentWidth,
      height: documentHeight,
      data,
      mode,
      source: 'region',
      regionMapId: constraint.regionMapId,
      regionId: constraint.regionId,
    })
  }

  if (constraint.kind === 'alpha-lock') {
    return err('unsupported_feature',
      'alpha-lock constraint is reserved in v1; see docs/constraints.md')
  }

  return err('invalid_argument',
    `unknown constraint kind: ${(constraint as { kind?: string }).kind}`)
}
