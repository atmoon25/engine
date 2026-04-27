import type { EngineResult } from '../types/result.js'
import type { MaskAssetId, RasterMaskSource } from '../types/constraint.js'
import { err, ok } from '../util/result.js'
import { nextId } from '../util/id.js'
import { resolveMaskSourceToBinaryData } from './mask-source.js'

/**
 * Engine-owned registry of resolved binary masks. Hosts upload mask data
 * once via {@link MaskAssetRegistry.register} and reference it many times
 * by id from {@link RasterConstraint} (`kind: 'mask-ref'`) without paying
 * a re-upload / re-validate cost per stroke.
 *
 * v1 limitations:
 *   - Mask assets are runtime-only. They are not serialized into the
 *     engine's rich document export and do not survive a document
 *     reopen. Hosts re-register on load. See `docs/constraints.md` for
 *     the persistence roadmap.
 *   - Mask dimensions must exactly match the document at registration
 *     time. Re-registering against a resized document is the host's
 *     responsibility (release + register again).
 */
export type RegisterRasterMaskInput = {
  /**
   * Optional caller-supplied id. Useful for deterministic test fixtures
   * and for hosts that mint their own identifiers (e.g. a region map id
   * tied to the source artwork). Must be a non-empty string when set.
   * If absent, the registry mints a stable unique id.
   */
  readonly id?: MaskAssetId
  readonly source: RasterMaskSource
  /** Optional human label for diagnostics. Not used for matching. */
  readonly name?: string
}

/**
 * Read-only view of a registered mask. The `data` buffer is a snapshot
 * the registry owns; callers must not mutate it. (We pre-pend a
 * read-only doc-comment because TS Uint8Array isn't `readonly`.)
 */
export type RasterMaskAsset = {
  readonly id: MaskAssetId
  readonly width: number
  readonly height: number
  readonly data: Uint8Array
  readonly name?: string
  readonly createdAt: number
}

/** Lighter-weight metadata view. Same shape minus the pixel buffer. */
export type RasterMaskInfo = {
  readonly id: MaskAssetId
  readonly width: number
  readonly height: number
  readonly name?: string
  readonly createdAt: number
}

const nowMs = (): number => {
  const g = globalThis as unknown as { performance?: { now(): number } }
  return g.performance?.now?.() ?? Date.now()
}

export class MaskAssetRegistry {
  private readonly entries = new Map<MaskAssetId, RasterMaskAsset>()

  register(
    input: RegisterRasterMaskInput,
    documentWidth: number,
    documentHeight: number,
  ): EngineResult<RasterMaskAsset> {
    if (!input || typeof input !== 'object') {
      return err('invalid_argument', 'mask register input is required')
    }
    if (input.id !== undefined && (typeof input.id !== 'string' || input.id.length === 0)) {
      return err('invalid_argument', 'mask id must be a non-empty string')
    }
    const id: MaskAssetId = input.id ?? nextId('mask')
    if (this.entries.has(id)) {
      return err('invalid_state', `mask asset '${id}' already registered`)
    }
    const resolved = resolveMaskSourceToBinaryData(
      input.source, documentWidth, documentHeight,
    )
    if (!resolved.ok) return resolved
    const asset: RasterMaskAsset = {
      id,
      width: documentWidth,
      height: documentHeight,
      data: resolved.value,
      ...(input.name !== undefined ? { name: input.name } : {}),
      createdAt: nowMs(),
    }
    this.entries.set(id, asset)
    return ok(asset)
  }

  get(id: MaskAssetId): RasterMaskAsset | null {
    return this.entries.get(id) ?? null
  }

  /** Lighter-weight metadata view; callers that don't need the buffer. */
  getInfo(id: MaskAssetId): RasterMaskInfo | null {
    const a = this.entries.get(id)
    if (!a) return null
    return {
      id: a.id,
      width: a.width,
      height: a.height,
      ...(a.name !== undefined ? { name: a.name } : {}),
      createdAt: a.createdAt,
    }
  }

  has(id: MaskAssetId): boolean {
    return this.entries.has(id)
  }

  release(id: MaskAssetId): EngineResult<void> {
    if (typeof id !== 'string' || id.length === 0) {
      return err('invalid_argument', 'mask id must be a non-empty string')
    }
    if (!this.entries.has(id)) {
      return err('missing_target', `mask asset '${id}' not registered`)
    }
    this.entries.delete(id)
    return ok(undefined)
  }

  clear(): void {
    this.entries.clear()
  }

  list(): readonly RasterMaskAsset[] {
    return Array.from(this.entries.values())
  }
}
