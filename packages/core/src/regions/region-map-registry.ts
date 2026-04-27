import type { EngineResult } from '../types/result.js'
import type {
  RegionMapAsset, RegionMapId, RegionMapInfo, RegionMapSource,
} from '../types/region-map.js'
import { err, ok } from '../util/result.js'
import { nextId } from '../util/id.js'
import { resolveRegionMapSource } from './region-map-source.js'

/**
 * Engine-owned registry of resolved region maps. Hosts upload region
 * data once via {@link RegionMapRegistry.register} and reference it
 * from constraints / fill ops by id, without paying a re-validate /
 * re-copy cost per operation.
 *
 * v1 limitations:
 *   - Region maps are runtime-only. They are not serialized into the
 *     engine's rich document export and do not survive a document
 *     reopen. Hosts re-register on load. See `docs/region-maps.md`.
 *   - Region map dimensions must exactly match the document at register
 *     time. The engine does not silently scale or crop.
 */
export type RegisterRegionMapInput = {
  /**
   * Optional caller-supplied id. Useful for deterministic test fixtures
   * and for hosts that mint their own identifiers (e.g. a region map
   * keyed off the source artwork). Must be a non-empty string when set.
   * If absent, the registry mints a stable unique id.
   */
  readonly id?: RegionMapId
  readonly source: RegionMapSource
  /** Optional human label for diagnostics. Not used for matching. */
  readonly name?: string
}

const nowMs = (): number => {
  const g = globalThis as unknown as { performance?: { now(): number } }
  return g.performance?.now?.() ?? Date.now()
}

export class RegionMapRegistry {
  private readonly entries = new Map<RegionMapId, RegionMapAsset>()

  register(
    input: RegisterRegionMapInput,
    documentWidth: number,
    documentHeight: number,
  ): EngineResult<RegionMapAsset> {
    if (!input || typeof input !== 'object') {
      return err('invalid_argument', 'region map register input is required')
    }
    if (input.id !== undefined && (typeof input.id !== 'string' || input.id.length === 0)) {
      return err('invalid_argument', 'region map id must be a non-empty string')
    }
    const id: RegionMapId = input.id ?? nextId('region')
    if (this.entries.has(id)) {
      return err('invalid_state', `region map '${id}' already registered`)
    }
    const resolved = resolveRegionMapSource(input.source, documentWidth, documentHeight)
    if (!resolved.ok) return resolved
    const asset: RegionMapAsset = {
      id,
      width: documentWidth,
      height: documentHeight,
      format: resolved.value.format,
      data: resolved.value.data,
      ...(input.name !== undefined ? { name: input.name } : {}),
      createdAt: nowMs(),
      regionIds: resolved.value.regionIds,
    }
    this.entries.set(id, asset)
    return ok(asset)
  }

  get(id: RegionMapId): RegionMapAsset | null {
    return this.entries.get(id) ?? null
  }

  /** Lighter-weight metadata view; callers that don't need the buffer. */
  getInfo(id: RegionMapId): RegionMapInfo | null {
    const a = this.entries.get(id)
    if (!a) return null
    return {
      id: a.id,
      width: a.width,
      height: a.height,
      format: a.format,
      ...(a.name !== undefined ? { name: a.name } : {}),
      createdAt: a.createdAt,
      // Defensive copy: callers that mutate the returned array must not
      // be able to corrupt the registry's internal id index.
      regionIds: [...a.regionIds],
    }
  }

  has(id: RegionMapId): boolean {
    return this.entries.has(id)
  }

  release(id: RegionMapId): EngineResult<void> {
    if (typeof id !== 'string' || id.length === 0) {
      return err('invalid_argument', 'region map id must be a non-empty string')
    }
    if (!this.entries.has(id)) {
      return err('missing_target', `region map '${id}' not registered`)
    }
    this.entries.delete(id)
    return ok(undefined)
  }

  clear(): void {
    this.entries.clear()
  }

  list(): readonly RegionMapInfo[] {
    return Array.from(this.entries.values()).map(a => ({
      id: a.id,
      width: a.width,
      height: a.height,
      format: a.format,
      ...(a.name !== undefined ? { name: a.name } : {}),
      createdAt: a.createdAt,
      regionIds: [...a.regionIds],
    }))
  }
}
