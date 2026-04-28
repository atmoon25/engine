/**
 * Brush coverage asset resolution for PaintSource strokes.
 *
 * The CPU coverage rasterizer in `stroke-coverage.ts` needs to fold
 * brush-shape and brush-texture alpha into the per-pixel coverage
 * before a PaintSource is sampled through it. This module:
 *
 *   - decodes a registered {@link BrushTextureSource} into a CPU-
 *     readable alpha buffer (only `kind: 'rgba'` is decodable on the
 *     core surface — the engine has no DOM bindings for bitmap/image
 *     decode, so those variants are reported `unsupported_feature` and
 *     the lock-config layer rejects the stroke before the rasterizer
 *     runs).
 *   - exposes deterministic procedural alpha samplers for the
 *     non-asset texture kinds (`grain`, `weave`, `dots`) so a brush
 *     that ships those without an `assetRef` still produces stable,
 *     test-friendly bytes.
 *   - resolves a {@link BrushDefinition.shape} / `.texture` block
 *     against an {@link AssetRegistry} into a single
 *     {@link ResolvedBrushCoverage} value the rasterizer can read on
 *     the hot path with no further allocation or branching on the
 *     brush definition shape.
 *
 * Brush features stay coverage-only: `RGB` channels of asset
 * payloads are ignored. The PaintSource still owns color.
 */

import type {
  BrushDefinition, BrushTextureKind, BrushTextureMapping,
} from '../../types/brush.js'
import type { BrushTextureSource } from '../../types/renderer.js'
import type { EngineResult } from '../../types/result.js'
import { err, ok } from '../../util/result.js'
import type { AssetRegistry, AssetRecord } from '../../registry/asset-registry.js'

/**
 * CPU-readable alpha buffer derived from a {@link BrushTextureSource}.
 * The asset's RGBA8 pixels are kept as-is; the alpha channel byte is
 * the only field the coverage rasterizer reads.
 *
 * `pixels` is held by reference to the engine-owned asset registry
 * buffer (the registry defensive-copies host bytes on
 * `registerBrushAsset`). When the host re-registers the same ref, the
 * registry swaps in a *new* `Uint8Array`; references already pulled
 * by a `lockStrokeConfig` snapshot keep pointing at the prior buffer,
 * so an in-flight PaintSource stroke is unaffected by a mid-stroke
 * re-register and only the next stroke sees the new bytes. The hot
 * path never mutates these bytes; `BrushCoverageAlphaSource` is
 * read-only by contract.
 */
export type BrushCoverageAlphaSource = {
  readonly width: number
  readonly height: number
  readonly pixels: Uint8Array
}

/**
 * Resolved per-stroke brush coverage assets.
 *
 *   - `shapeAlpha` — alpha buffer sampled in stamp-local UV. `null`
 *     for the built-in analytic shapes (circle / soft-circle / ring /
 *     rectangle), which fall through to the existing hardness falloff.
 *   - `texture` — present iff `BrushDefinition.texture` declares a
 *     non-`'none'` kind. `alpha` is `null` for procedural kinds; the
 *     rasterizer evaluates the kind via {@link sampleProceduralTextureAlpha}.
 */
export type ResolvedBrushTextureCoverage = {
  readonly kind: BrushTextureKind
  readonly mapping: BrushTextureMapping
  readonly scale: number
  readonly rotation: number
  readonly opacity: number
  readonly alpha: BrushCoverageAlphaSource | null
}

export type ResolvedBrushCoverage = {
  readonly shapeAlpha: BrushCoverageAlphaSource | null
  readonly texture: ResolvedBrushTextureCoverage | null
}

const EMPTY_COVERAGE: ResolvedBrushCoverage = { shapeAlpha: null, texture: null }

export const emptyBrushCoverage = (): ResolvedBrushCoverage => EMPTY_COVERAGE

/**
 * Decode a registered {@link BrushTextureSource} into a CPU alpha
 * buffer. v1 only accepts the engine-side `'rgba'` variant — the
 * `'image-bitmap'` and `'image-data'` variants live in the DOM and the
 * core package has no decode path for them.
 */
export const decodeBrushTextureSource = (
  source: BrushTextureSource,
): EngineResult<BrushCoverageAlphaSource> => {
  if (!source || typeof source !== 'object') {
    return err('invalid_argument', 'brush texture source is required')
  }
  switch (source.kind) {
    case 'rgba': {
      const w = source.width
      const h = source.height
      if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0
          || Math.floor(w) !== w || Math.floor(h) !== h) {
        return err('invalid_argument',
          `brush texture dimensions must be finite positive integers (got ${w}x${h})`)
      }
      if (!(source.pixels instanceof Uint8Array) || source.pixels.length !== w * h * 4) {
        return err('invalid_argument',
          `brush texture pixels must be Uint8Array of length ${w * h * 4}`)
      }
      return ok({ width: w, height: h, pixels: source.pixels })
    }
    case 'image-bitmap':
    case 'image-data':
      return err('unsupported_feature',
        `PaintSource strokes cannot read brush asset of kind '${source.kind}' on CPU; ` +
        `re-register the asset as { kind: 'rgba', ... } or use a procedural texture kind`)
    default:
      return err('invalid_argument',
        `unknown brush texture source kind '${(source as { kind: string }).kind}'`)
  }
}

const lookupAssetData = (
  registry: AssetRegistry | undefined,
  ref: string,
): EngineResult<BrushTextureSource> => {
  if (!registry) {
    return err('missing_target',
      `brush asset '${ref}' cannot be resolved without an asset registry`)
  }
  const rec: AssetRecord | null = registry.get(ref)
  if (!rec) {
    return err('missing_target', `brush asset '${ref}' is not registered`)
  }
  if (rec.state === 'missing' || rec.state === 'error') {
    return err('missing_target',
      `brush asset '${ref}' is not available (state '${rec.state}')`)
  }
  if (rec.state !== 'ready' || rec.data === undefined) {
    return err('missing_target',
      `brush asset '${ref}' has no resolved data (state '${rec.state}')`)
  }
  return ok(rec.data as BrushTextureSource)
}

const VALID_TEXTURE_KINDS: ReadonlySet<BrushTextureKind> = new Set([
  'none', 'grain', 'weave', 'dots', 'custom',
])

const VALID_TEXTURE_MAPPINGS: ReadonlySet<BrushTextureMapping> = new Set([
  'document', 'rolling', 'per-stroke', 'per-stamp',
])

/**
 * Texture mappings the v1 CPU rasterizer can produce deterministic,
 * preview-equals-final bytes for. `'rolling'` is intentionally
 * excluded — the renderer-side rolling shader uses
 * cumulative-stroke-position driven UVs we don't honor end-to-end on
 * the CPU yet, and silently downgrading it to `'document'` /
 * `'per-stroke'` would diverge from the visible brush behavior.
 * Iceboxed until a real CPU rolling sampler lands.
 */
const SUPPORTED_TEXTURE_MAPPINGS: ReadonlySet<BrushTextureMapping> = new Set([
  'document', 'per-stroke', 'per-stamp',
])

export const isSupportedTextureMapping = (m: BrushTextureMapping): boolean =>
  SUPPORTED_TEXTURE_MAPPINGS.has(m)

/**
 * Resolve a brush definition's `shape` and `texture` blocks into an
 * immutable {@link ResolvedBrushCoverage}. Returns:
 *
 *   - `unsupported_feature` when `shape.kind === 'custom'` and the
 *     asset cannot be CPU-decoded (e.g. no `assetRef`, missing from
 *     the registry, or `kind: 'image-bitmap'`).
 *   - `unsupported_feature` when `texture.kind === 'custom'` and the
 *     asset cannot be CPU-decoded.
 *   - `unsupported_feature` when `texture.mapping === 'rolling'`.
 *   - `invalid_argument` when the brush carries unknown enum values.
 *
 * Built-in shape kinds (`circle`, `soft-circle`, `ring`, `rectangle`)
 * resolve to `shapeAlpha: null` — the hardness falloff already covers
 * them. Procedural texture kinds (`grain`, `weave`, `dots`) resolve
 * to `texture.alpha: null` and the rasterizer dispatches via
 * {@link sampleProceduralTextureAlpha}.
 */
export const resolveBrushCoverage = (
  brush: BrushDefinition,
  registry: AssetRegistry | undefined,
): EngineResult<ResolvedBrushCoverage> => {
  let shapeAlpha: BrushCoverageAlphaSource | null = null
  if (brush.shape.kind === 'custom') {
    const ref = brush.shape.assetRef
    if (typeof ref !== 'string' || ref.length === 0) {
      return err('invalid_argument',
        'brush.shape.kind === "custom" requires brush.shape.assetRef')
    }
    const assetRes = lookupAssetData(registry, ref)
    if (!assetRes.ok) return assetRes
    const decoded = decodeBrushTextureSource(assetRes.value)
    if (!decoded.ok) return decoded
    shapeAlpha = decoded.value
  }

  let texture: ResolvedBrushTextureCoverage | null = null
  if (brush.texture && brush.texture.kind !== 'none') {
    if (!VALID_TEXTURE_KINDS.has(brush.texture.kind)) {
      return err('invalid_argument',
        `unknown brush.texture.kind '${brush.texture.kind}'`)
    }
    if (!VALID_TEXTURE_MAPPINGS.has(brush.texture.mapping)) {
      return err('invalid_argument',
        `unknown brush.texture.mapping '${brush.texture.mapping}'`)
    }
    if (!SUPPORTED_TEXTURE_MAPPINGS.has(brush.texture.mapping)) {
      return err('unsupported_feature',
        `PaintSource strokes do not support brush.texture.mapping ` +
        `'${brush.texture.mapping}' yet. Use 'document', 'per-stroke', ` +
        `or 'per-stamp' (or drop the texture).`)
    }
    let alpha: BrushCoverageAlphaSource | null = null
    if (brush.texture.kind === 'custom') {
      const ref = brush.texture.assetRef
      if (typeof ref !== 'string' || ref.length === 0) {
        return err('invalid_argument',
          'brush.texture.kind === "custom" requires brush.texture.assetRef')
      }
      const assetRes = lookupAssetData(registry, ref)
      if (!assetRes.ok) return assetRes
      const decoded = decodeBrushTextureSource(assetRes.value)
      if (!decoded.ok) return decoded
      alpha = decoded.value
    } else if (brush.texture.assetRef) {
      // A procedural kind that *also* names an assetRef: prefer the
      // user-supplied bytes when CPU-decodable. This matches the
      // renderer convention that the asset overrides the procedural
      // fallback when both are present.
      const assetRes = lookupAssetData(registry, brush.texture.assetRef)
      if (assetRes.ok) {
        const decoded = decodeBrushTextureSource(assetRes.value)
        if (decoded.ok) {
          alpha = decoded.value
        }
        // If decode fails (e.g. image-bitmap), fall through to the
        // procedural sampler — the procedural kind is the contract.
      }
    }
    const scale = Number.isFinite(brush.texture.scale) && (brush.texture.scale ?? 0) > 0
      ? (brush.texture.scale as number) : 1
    const rotation = Number.isFinite(brush.texture.rotation)
      ? (brush.texture.rotation as number) : 0
    texture = {
      kind: brush.texture.kind,
      mapping: brush.texture.mapping,
      scale,
      rotation,
      // No author-side opacity field today — keep the hook for future
      // texture.strength without changing the type surface.
      opacity: 1,
      alpha,
    }
  }

  return ok({ shapeAlpha, texture })
}

// ---------------------------------------------------------------------------
// Sampling helpers
// ---------------------------------------------------------------------------

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

/**
 * Wrap a normalized coordinate into `[0, 1)` so texture sampling
 * tiles cleanly. Negative numbers wrap by `1 - frac(|x|)` — same
 * behavior as GLSL `fract()` with a positive period.
 */
const wrap01 = (v: number): number => {
  const f = v - Math.floor(v)
  return f < 0 ? f + 1 : f
}

/**
 * Sample alpha from a CPU-readable brush asset at normalized UV in
 * `[0, 1]`. Out-of-range UVs are clamped to the texture edge; nearest-
 * neighbor sampling. Returns `[0, 1]`.
 */
export const sampleAlphaSourceClamped = (
  src: BrushCoverageAlphaSource, u: number, v: number,
): number => {
  const cu = clamp01(u)
  const cv = clamp01(v)
  let x = Math.floor(cu * src.width)
  let y = Math.floor(cv * src.height)
  if (x >= src.width) x = src.width - 1
  if (y >= src.height) y = src.height - 1
  if (x < 0) x = 0
  if (y < 0) y = 0
  const idx = (y * src.width + x) * 4 + 3
  const a = src.pixels[idx] ?? 0
  return a / 255
}

/**
 * Sample alpha from a CPU-readable brush asset at normalized UV in
 * `[0, 1]` with `fract()` wrap on each axis. Used by texture sampling
 * where the brush asset tiles seamlessly across stamp/stroke space.
 */
export const sampleAlphaSourceWrapped = (
  src: BrushCoverageAlphaSource, u: number, v: number,
): number => {
  const wu = wrap01(u)
  const wv = wrap01(v)
  let x = Math.floor(wu * src.width)
  let y = Math.floor(wv * src.height)
  if (x >= src.width) x = src.width - 1
  if (y >= src.height) y = src.height - 1
  if (x < 0) x = 0
  if (y < 0) y = 0
  const idx = (y * src.width + x) * 4 + 3
  const a = src.pixels[idx] ?? 0
  return a / 255
}

/**
 * Deterministic procedural alpha for the `grain`, `weave`, and `dots`
 * texture kinds. UV is in stamp-local or stroke-local coordinates;
 * the result is `[0, 1]`.
 *
 * The procedural generators are intentionally simple closed-form
 * functions so they produce byte-stable output across runs and
 * machines without any runtime-init step.
 *
 *   - `grain` — value-noise-ish hash on a 1×1 lattice; coarse,
 *     bristle-like dropouts. Pattern repeats with `wrap01` so the
 *     'per-stamp' / 'per-stroke' samplers tile cleanly.
 *   - `weave` — diagonal cross-hatch generated from a low-frequency
 *     `cos(u*2π) * cos(v*2π)` field. Strong directional structure that
 *     reads like burlap when stretched along the stroke.
 *   - `dots`  — radial falloff inside a fixed `0.7` radius around each
 *     unit cell center. Holes between dabs reveal the underlying
 *     PaintSource.
 *
 * For unknown kinds (defensive — validation rejects them earlier) we
 * return 1.0 so the texture acts as a passthrough.
 */
export const sampleProceduralTextureAlpha = (
  kind: BrushTextureKind, u: number, v: number,
): number => {
  switch (kind) {
    case 'grain': {
      const wu = wrap01(u)
      const wv = wrap01(v)
      // Hash a 16×16 lattice — fine enough to look bristly at typical
      // stamp scales, coarse enough that wrapping produces a visible
      // structure rather than salt-and-pepper noise.
      const cells = 16
      const ix = Math.floor(wu * cells)
      const iy = Math.floor(wv * cells)
      // 32-bit integer hash, deterministic and order-independent.
      let h = ((ix * 374761393) ^ (iy * 668265263)) >>> 0
      h ^= h >>> 13
      h = Math.imul(h, 1274126177) >>> 0
      h ^= h >>> 16
      const cell = (h & 0xffff) / 0xffff
      // Soften with a smoothstep across the cell so adjacent cells
      // don't produce hard 1-pixel edges.
      const fx = wu * cells - ix
      const fy = wv * cells - iy
      const fade = (fx) * (1 - fx) * (fy) * (1 - fy) * 16
      return clamp01(Math.pow(cell, 1.6) * (0.4 + 0.6 * fade))
    }
    case 'weave': {
      const TWO_PI = Math.PI * 2
      const sx = 0.5 + 0.5 * Math.cos(u * TWO_PI)
      const sy = 0.5 + 0.5 * Math.cos(v * TWO_PI)
      // Multiply so the threads visibly cross.
      return clamp01(0.25 + 0.75 * sx * sy)
    }
    case 'dots': {
      const wu = wrap01(u) - 0.5
      const wv = wrap01(v) - 0.5
      const r = Math.sqrt(wu * wu + wv * wv)
      // Soft disk, full alpha at r=0, zero past r=0.4.
      if (r >= 0.4) return 0
      return clamp01(1 - r / 0.4)
    }
    default:
      return 1
  }
}
