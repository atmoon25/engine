import type { EngineResult } from '../types/result.js'
import type { PaintImageAssetId } from '../types/fill.js'
import type {
  PaintImageAsset, PaintImageInfo, PaintImageSource,
} from '../types/paint-image.js'
import { err, ok } from '../util/result.js'
import { nextId } from '../util/id.js'

/**
 * Engine-owned registry of decoded paint-image pixels. Image-pattern
 * paint sources reference assets by id rather than carrying the
 * Uint8Array inline so a host using the same texture across many fills
 * pays the validate-and-copy cost exactly once.
 *
 * v1 limitations:
 *  - Runtime-only. Paint images are not serialized into rich exports
 *    and do not survive a document reopen. Hosts re-register on load.
 *  - Cleared every time the engine swaps documents (create / close /
 *    importRich) and on engine dispose, mirroring the lifecycle of
 *    {@link MaskAssetRegistry} and {@link RegionMapRegistry}.
 *  - Width / height must be finite positive integers; data length must
 *    equal `width * height * 4`. The registry copies the input buffer
 *    on register so caller mutation cannot leak through.
 */
export type RegisterPaintImageInput = {
  /**
   * Optional caller-supplied id. Useful for deterministic test
   * fixtures and for hosts that mint their own identifiers (e.g. an
   * id keyed by a content hash). Must be a non-empty string when set.
   * If absent, the registry mints a stable unique id.
   */
  readonly id?: PaintImageAssetId
  readonly source: PaintImageSource
  /** Optional human label for diagnostics. Not used for matching. */
  readonly name?: string
}

const nowMs = (): number => {
  const g = globalThis as unknown as { performance?: { now(): number } }
  return g.performance?.now?.() ?? Date.now()
}

const isPositiveInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && Math.floor(v) === v && v > 0

const validatePaintImageSource = (
  source: PaintImageSource,
): EngineResult<{ width: number; height: number; data: Uint8Array }> => {
  if (!source || typeof source !== 'object') {
    return err('invalid_argument', 'paint image source is required')
  }
  if (source.kind !== 'rgba8') {
    return err('invalid_argument',
      `paint image source kind must be 'rgba8' (got '${String((source as { kind: string }).kind)}')`)
  }
  if (!isPositiveInt(source.width) || !isPositiveInt(source.height)) {
    return err('invalid_argument',
      `paint image dimensions must be finite positive integers (got ${source.width}x${source.height})`)
  }
  if (!source.data || !(source.data instanceof Uint8Array)) {
    return err('invalid_argument', 'paint image data must be a Uint8Array')
  }
  const expected = source.width * source.height * 4
  if (source.data.length !== expected) {
    return err('invalid_argument',
      `paint image data length ${source.data.length} ` +
      `does not match width*height*4 = ${expected}`)
  }
  // Copy on register so the registry owns the buffer. Caller mutating
  // their original Uint8Array after register must NOT change what we
  // sample. Mirrors MaskAssetRegistry's contract exactly.
  return ok({
    width: source.width,
    height: source.height,
    data: new Uint8Array(source.data),
  })
}

export class PaintImageRegistry {
  private readonly entries = new Map<PaintImageAssetId, PaintImageAsset>()

  register(
    input: RegisterPaintImageInput,
  ): EngineResult<PaintImageAsset> {
    if (!input || typeof input !== 'object') {
      return err('invalid_argument', 'paint image register input is required')
    }
    if (input.id !== undefined && (typeof input.id !== 'string' || input.id.length === 0)) {
      return err('invalid_argument', 'paint image id must be a non-empty string')
    }
    const id: PaintImageAssetId = input.id ?? nextId('paint-image')
    if (this.entries.has(id)) {
      return err('invalid_state', `paint image '${id}' already registered`)
    }
    const validated = validatePaintImageSource(input.source)
    if (!validated.ok) return validated
    const asset: PaintImageAsset = {
      id,
      width: validated.value.width,
      height: validated.value.height,
      data: validated.value.data,
      ...(input.name !== undefined ? { name: input.name } : {}),
      createdAt: nowMs(),
    }
    this.entries.set(id, asset)
    // Defensive copy on the way out: callers receive a reference-stable
    // asset, but its `data` is a fresh buffer they cannot use to mutate
    // the registry-owned bytes. Engine internals that need zero-copy
    // sampling go through `getForSampling` instead.
    return ok({ ...asset, data: new Uint8Array(asset.data) })
  }

  /**
   * Public, host-safe accessor. Returns a **defensive copy** of the
   * asset's pixel buffer so external code can read or mutate the
   * returned `data` without affecting future fills. Returns `null`
   * when the id is not registered.
   *
   * Engine hot paths (paint source resolution / per-pixel sampling)
   * MUST NOT use this — they would copy the entire image buffer on
   * every fill. Use {@link PaintImageRegistry.getForSampling} from
   * inside the engine instead.
   */
  get(id: PaintImageAssetId): PaintImageAsset | null {
    const a = this.entries.get(id)
    if (!a) return null
    return { ...a, data: new Uint8Array(a.data) }
  }

  /**
   * @internal
   *
   * Engine-only zero-copy accessor used by the paint source resolver
   * to attach the registered asset to the resolved record. The
   * returned `data` is the registry-owned `Uint8Array` — DO NOT
   * mutate it and DO NOT expose it through the public
   * {@link DrawingEngine} surface. Host code should use
   * {@link DrawingEngine.getPaintImage} (defensive copy),
   * {@link DrawingEngine.getPaintImageInfo} (metadata only), or
   * {@link DrawingEngine.listPaintImages}.
   *
   * This split mirrors the read-vs-mutate-safety contract that
   * `MaskAssetRegistry` enforces between its inline resolver and its
   * public `getRasterMask` accessor.
   */
  getForSampling(id: PaintImageAssetId): PaintImageAsset | null {
    return this.entries.get(id) ?? null
  }

  /** Lighter-weight metadata view; pixel buffer is not exposed. */
  getInfo(id: PaintImageAssetId): PaintImageInfo | null {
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

  has(id: PaintImageAssetId): boolean {
    return this.entries.has(id)
  }

  release(id: PaintImageAssetId): EngineResult<void> {
    if (typeof id !== 'string' || id.length === 0) {
      return err('invalid_argument', 'paint image id must be a non-empty string')
    }
    if (!this.entries.has(id)) {
      return err('missing_target', `paint image '${id}' not registered`)
    }
    this.entries.delete(id)
    return ok(undefined)
  }

  clear(): void {
    this.entries.clear()
  }

  list(): readonly PaintImageInfo[] {
    const out: PaintImageInfo[] = []
    for (const a of this.entries.values()) {
      out.push({
        id: a.id,
        width: a.width,
        height: a.height,
        ...(a.name !== undefined ? { name: a.name } : {}),
        createdAt: a.createdAt,
      })
    }
    return out
  }
}
