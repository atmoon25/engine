import type { AssetManifestEntry } from '../types/document-package.js'
import type { EngineResult } from '../types/result.js'
import { err, ok } from '../util/result.js'
import { nextId } from '../util/id.js'

/**
 * Plan section 6 — portable, safe asset registry.
 *
 *   - stable IDs assigned or accepted
 *   - cache resolved runtime objects without leaking them via manifest
 *   - distinguish embedded vs linked sources
 *   - explicit "missing" results (never crash, never silently substitute)
 *   - deterministic manifest round-trip
 */
export type AssetKind = 'shape' | 'texture' | 'effect' | 'other'

export type AssetState = 'unknown' | 'pending' | 'ready' | 'error' | 'missing'

export type AssetRecord = {
  readonly id: string
  readonly kind: AssetKind
  readonly source: 'embedded' | 'linked'
  readonly mimeType?: string
  readonly pathOrUrl?: string
  readonly checksum?: string
  readonly sizeBytes?: number
  readonly metadata?: Readonly<Record<string, unknown>>
  state: AssetState
  data?: unknown
  error?: string
}

export type RegisterAssetInput = {
  readonly id?: string
  readonly kind: AssetKind
  readonly source: 'embedded' | 'linked'
  readonly mimeType?: string
  readonly pathOrUrl?: string
  readonly checksum?: string
  readonly sizeBytes?: number
  readonly metadata?: Readonly<Record<string, unknown>>
  readonly data?: unknown
}

const cloneMetadata = (m?: Readonly<Record<string, unknown>>): Record<string, unknown> | undefined =>
  m ? { ...m } : undefined

export class AssetRegistry {
  private readonly records = new Map<string, AssetRecord>()
  private readonly missing = new Set<string>()

  register(input: RegisterAssetInput): EngineResult<{ id: string }> {
    if (input.source !== 'embedded' && input.source !== 'linked') {
      return err('invalid_argument', `asset source must be 'embedded' or 'linked'`)
    }
    if (input.kind !== 'shape' && input.kind !== 'texture' && input.kind !== 'effect' && input.kind !== 'other') {
      return err('invalid_argument', `asset kind must be one of shape|texture|effect|other`)
    }
    if (input.source === 'linked' && !input.pathOrUrl) {
      return err('invalid_argument', `linked assets must provide a pathOrUrl`)
    }
    const id = input.id ?? nextId('asset')
    if (this.records.has(id)) {
      return err('invalid_state', `asset '${id}' already registered`)
    }
    this.records.set(id, {
      id,
      kind: input.kind,
      source: input.source,
      ...(input.mimeType !== undefined ? { mimeType: input.mimeType } : {}),
      ...(input.pathOrUrl !== undefined ? { pathOrUrl: input.pathOrUrl } : {}),
      ...(input.checksum !== undefined ? { checksum: input.checksum } : {}),
      ...(input.sizeBytes !== undefined ? { sizeBytes: input.sizeBytes } : {}),
      ...(input.metadata ? { metadata: cloneMetadata(input.metadata) as Readonly<Record<string, unknown>> } : {}),
      state: input.data !== undefined ? 'ready' : 'pending',
      ...(input.data !== undefined ? { data: input.data } : {}),
    })
    this.missing.delete(id)
    return ok({ id })
  }

  /** Record resolved runtime data for a previously registered asset. */
  fulfill(id: string, data: unknown): EngineResult<void> {
    const rec = this.records.get(id)
    if (!rec) return err('missing_target', `asset '${id}' not registered`)
    rec.data = data
    rec.state = 'ready'
    delete rec.error
    return ok(undefined)
  }

  markError(id: string, error: string): EngineResult<void> {
    const rec = this.records.get(id)
    if (!rec) return err('missing_target', `asset '${id}' not registered`)
    rec.state = 'error'
    rec.error = error
    return ok(undefined)
  }

  /** Explicitly mark an asset-ref as known-missing. Never throws. */
  markMissing(id: string): void {
    this.missing.add(id)
    const rec = this.records.get(id)
    if (rec) rec.state = 'missing'
  }

  has(id: string): boolean {
    return this.records.has(id)
  }

  get(id: string): AssetRecord | null {
    return this.records.get(id) ?? null
  }

  getState(id: string): AssetState {
    if (this.missing.has(id)) return 'missing'
    return this.records.get(id)?.state ?? 'unknown'
  }

  getData<T>(id: string): T | null {
    const rec = this.records.get(id)
    return rec && rec.state === 'ready' ? (rec.data as T) ?? null : null
  }

  ids(): readonly string[] {
    return Array.from(this.records.keys())
  }

  missingIds(): readonly string[] {
    return Array.from(this.missing)
  }

  release(id?: string): void {
    if (id === undefined) {
      this.records.clear()
      this.missing.clear()
      return
    }
    this.records.delete(id)
    this.missing.delete(id)
  }

  /** Serialize to plan-canonical `AssetManifestEntry[]`. Data blobs are NOT included. */
  toManifest(): readonly AssetManifestEntry[] {
    const out: AssetManifestEntry[] = []
    for (const rec of this.records.values()) {
      const entry: AssetManifestEntry = {
        id: rec.id,
        kind: rec.kind,
        source: rec.source,
        ...(rec.mimeType !== undefined ? { mimeType: rec.mimeType } : {}),
        ...(rec.pathOrUrl !== undefined ? { pathOrUrl: rec.pathOrUrl } : {}),
        ...(rec.checksum !== undefined ? { checksum: rec.checksum } : {}),
        ...(rec.sizeBytes !== undefined ? { sizeBytes: rec.sizeBytes } : {}),
        ...(rec.metadata ? { metadata: rec.metadata } : {}),
      }
      out.push(entry)
    }
    return out
  }

  /** Restore entries from a manifest. Data remains unresolved (`pending`). */
  loadManifest(entries: readonly AssetManifestEntry[]): EngineResult<void> {
    for (const e of entries) {
      if (this.records.has(e.id)) continue
      const result = this.register({
        id: e.id,
        kind: e.kind,
        source: e.source,
        ...(e.mimeType !== undefined ? { mimeType: e.mimeType } : {}),
        ...(e.pathOrUrl !== undefined ? { pathOrUrl: e.pathOrUrl } : {}),
        ...(e.checksum !== undefined ? { checksum: e.checksum } : {}),
        ...(e.sizeBytes !== undefined ? { sizeBytes: e.sizeBytes } : {}),
        ...(e.metadata ? { metadata: e.metadata } : {}),
      })
      if (!result.ok) return result
    }
    return ok(undefined)
  }

  dispose(): void {
    this.records.clear()
    this.missing.clear()
  }
}
