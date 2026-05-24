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
  'none',
  'grain',
  'paper-grain',
  'chalk',
  'crayon',
  'weave',
  'canvas',
  'dots',
  'speckle',
  'sponge',
  'hatch',
  'crosshatch',
  'custom',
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
        `or 'per-stamp'.`)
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

// ---------------------------------------------------------------------------
// Deterministic noise helpers
// ---------------------------------------------------------------------------
//
// Every helper below is closed-form, branch-free past validation, and
// allocation-free on the hot path. No `Math.random`, no time- or
// platform-dependent state. Texture sampling re-evaluates these per
// pixel, so the cost ceiling is "a handful of multiplies and one or
// two trig/sqrt calls" — anything heavier needs a precompute layer.

/**
 * Branch-free integer hash. Maps two integer lattice coords to a
 * 32-bit integer; downstream callers normalize to `[0, 1]`. Picked
 * for being order-independent (swapping ix/iy gives a different hash)
 * and well-mixed across small inputs — the previous samplers used a
 * weaker variant that produced banding near the origin.
 */
const hash2i = (ix: number, iy: number): number => {
  let h = ((ix | 0) * 374761393) ^ ((iy | 0) * 668265263)
  h = (h ^ (h >>> 13)) >>> 0
  h = Math.imul(h, 1274126177) >>> 0
  return (h ^ (h >>> 16)) >>> 0
}

/** `[0, 1)` deterministic hash on an integer lattice. */
const hash01 = (ix: number, iy: number): number =>
  (hash2i(ix, iy) & 0xffffff) / 0x1000000

/** Smoothstep — Hermite interpolation, no allocation. */
const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = (x - edge0) / Math.max(1e-9, edge1 - edge0)
  const c = t < 0 ? 0 : t > 1 ? 1 : t
  return c * c * (3 - 2 * c)
}

/** Smooth fade `6t^5 - 15t^4 + 10t^3` — Perlin's quintic ease curve. */
const fade5 = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10)

/**
 * 2-D value noise on an integer lattice. Bilinear blend of four hash
 * corners with a quintic fade. Output `[0, 1]`. The lattice spacing is
 * one unit in `(u, v)`, so callers control feature size by scaling
 * UV before the call.
 */
const valueNoise2 = (u: number, v: number): number => {
  const x0 = Math.floor(u)
  const y0 = Math.floor(v)
  const fx = fade5(u - x0)
  const fy = fade5(v - y0)
  const a = hash01(x0, y0)
  const b = hash01(x0 + 1, y0)
  const c = hash01(x0, y0 + 1)
  const d = hash01(x0 + 1, y0 + 1)
  const ab = a + (b - a) * fx
  const cd = c + (d - c) * fx
  return ab + (cd - ab) * fy
}

/**
 * 2-octave fractal value noise. Two octaves is enough to break up the
 * value-noise lattice without making each pixel sample expensive. The
 * output is renormalized into `[0, 1]`.
 */
const fbm2 = (u: number, v: number): number => {
  const a = valueNoise2(u, v)
  const b = valueNoise2(u * 2.07 + 11.3, v * 2.07 - 7.1)
  // 0.6 + 0.4 weight (sums to 1) keeps the result in [0, 1].
  return a * 0.6 + b * 0.4
}

/**
 * Deterministic procedural alpha for every built-in non-`'custom'`
 * texture kind. UV is the texture-local coordinate produced by the
 * mapping mode; the result is `[0, 1]`.
 *
 * Closed-form, allocation-free, and platform-independent — every kind
 * here is byte-stable across runs and machines without any runtime
 * init step.
 *
 * For unknown kinds (defensive — validation rejects them earlier) we
 * return 1.0 so the texture acts as a passthrough.
 *
 * Coverage-only contract: every result is interpreted as an alpha
 * multiplier the rasterizer applies AFTER PaintSource sampling. None
 * of these functions touch RGB.
 */
export const sampleProceduralTextureAlpha = (
  kind: BrushTextureKind, u: number, v: number,
): number => {
  switch (kind) {
    case 'grain': {
      // Fractal value noise, biased toward the upper end so most pixels
      // stay painted but visible bristly dropouts come through. Blend a
      // slow canvas-fixed mottle with fine tooth so document mapping reads
      // as one continuous field instead of per-dab noise.
      const coarse = fbm2(u * 0.85, v * 0.85)
      const fine = fbm2(u * 4 + 17.1, v * 4 - 9.3)
      const n = coarse * 0.65 + fine * 0.35
      // A very low floor is intentional: document-mapped grain needs real
      // holes so overlapping stamps cannot immediately fill the texture
      // back into a solid stroke. Paper-grain remains the gentler option.
      const base = 0.02 + 0.98 * smoothstep(0.28, 0.78, n)
      const tooth = hash01(Math.floor(u * 6), Math.floor(v * 6))
      const dropout = tooth < 0.42 ? 0.04 + tooth * 0.35 : 1
      return clamp01(base * dropout)
    }
    case 'paper-grain': {
      // Finer, denser noise with shallower contrast — cold-press paper
      // tooth rather than bristly grain. Higher frequency, gentler
      // bias, smaller dynamic range.
      const n = fbm2(u * 7, v * 7)
      return clamp01(0.55 + 0.45 * (n - 0.5) * 2)
    }
    case 'chalk': {
      // Broken chunky breakup: low-frequency noise creates large
      // chalk-streak bands; a higher-frequency hash punches the
      // powdery dropouts. The combination reads as dry chalk on
      // toothy paper.
      const slow = fbm2(u * 2, v * 2)
      const fast = valueNoise2(u * 9, v * 9)
      const mass = slow * 0.7 + fast * 0.3
      // Hard-but-soft threshold — anything above 0.35 is full chalk;
      // below that ramps to zero. Smoothstep keeps edges painterly.
      return smoothstep(0.28, 0.55, mass)
    }
    case 'crayon': {
      // Directional wax streaks: dominant variation along U (stroke direction).
      // 3 cos periods per unit — broader, more natural streak spacing than
      // the prior 6-period version. A wax-crumble component adds fine speckle
      // on top. The weighted-streaks + grain mixture replaces the old product
      // structure so grain can add independent paper-tooth variation instead
      // of only dimming streaks. Lower floor (0.10) lets paper show through
      // in streak troughs, matching real crayon's broken-coverage character.
      const streaks = 0.5 + 0.5 * Math.cos(u * Math.PI * 3)
      const grain = valueNoise2(u * 4, v * 7)
      const crumble = valueNoise2(u * 12, v * 12)
      const base = 0.5 + 0.5 * smoothstep(0.15, 0.65, streaks)
      const mixed = base * 0.70 + grain * 0.30
      return clamp01(0.10 + 0.90 * mixed * (0.70 + 0.30 * crumble))
    }
    case 'weave': {
      // Woven horizontal + vertical thread structure with an
      // alternating over/under modulation per cell parity. Each axis
      // has a clear bright thread and a dark gap; the two axes
      // multiply so the gaps form visible holes between threads.
      // Cell parity decides which axis sits on top so the weave reads
      // like an actual interlace, not a uniform grid.
      const TWO_PI = Math.PI * 2
      // Thread profile: bright in the middle of each unit cell,
      // dark at the cell boundary (the "gap" between threads).
      // Raise to a power to sharpen the thread vs. gap contrast.
      const thx = Math.pow(0.5 + 0.5 * Math.cos(u * TWO_PI), 1.4)
      const thy = Math.pow(0.5 + 0.5 * Math.cos(v * TWO_PI), 1.4)
      const ix = Math.floor(u)
      const iy = Math.floor(v)
      // Over/under: on (ix+iy) even cells the horizontal thread is on
      // top; on odd cells the vertical one is. Modulate the LOSER
      // thread down so the weave reads as interlaced, not crossed.
      const horizontalOnTop = ((ix + iy) & 1) === 0
      const top = horizontalOnTop ? thx : thy
      const bottom = horizontalOnTop ? thy : thx
      // Combine: the on-top thread carries near-full alpha; the
      // under thread is dimmed but still visible (so the weave looks
      // continuous). Where neither thread is bright, gaps form holes.
      const woven = top * 0.95 + bottom * 0.45 * (1 - top * 0.85)
      return clamp01(0.12 + 0.88 * woven)
    }
    case 'canvas': {
      // Finer, more regular than weave — canvas tooth rather than
      // burlap thread. Crossed groove bands make the material read at
      // normal zoom, while the diagonal term prevents a sterile grid.
      const fx = Math.abs(wrap01(u * 4) - 0.5)
      const fy = Math.abs(wrap01(v * 4) - 0.5)
      const gx = smoothstep(0.08, 0.22, fx)
      const gy = smoothstep(0.08, 0.22, fy)
      const diag = 0.5 + 0.5 * Math.cos((u + v) * Math.PI * 4)
      const tooth = gx * (0.65 + 0.35 * gy) * 0.85 + diag * 0.15
      return clamp01(0.18 + 0.82 * tooth)
    }
    case 'dots': {
      // Repeated soft-disc lattice. One disc per unit cell, centered;
      // discs cover ~70% of each cell's footprint so the "holes" are
      // visible at common brush sizes. Smoothstep edge keeps the disk
      // boundary from aliasing on tile wrap.
      const wu = wrap01(u) - 0.5
      const wv = wrap01(v) - 0.5
      const r = Math.sqrt(wu * wu + wv * wv)
      // Outer radius 0.45, inner solid radius 0.30 → soft disk that
      // covers most of the cell but leaves a clear gap at the corners.
      return 1 - smoothstep(0.30, 0.45, r)
    }
    case 'speckle': {
      // Sparse pinprick dropouts: hash a fine lattice, threshold so
      // ~30% of cells become low-alpha pinpricks while the rest stay
      // painted. Useful for spray/splatter feel layered on a stroke.
      // Two-cell granularity keeps speckles distinct from grain.
      const cells = 24
      const ix = Math.floor(u * cells)
      const iy = Math.floor(v * cells)
      const h = hash01(ix, iy)
      // Roughly 30% of cells punch a hole; others stay full alpha. A
      // narrow ramp around the threshold avoids hard 1-pixel speckle
      // edges when the texture is sampled near a cell boundary.
      if (h > 0.3) return 1
      return smoothstep(0.0, 0.3, h) * 0.6
    }
    case 'sponge': {
      // Large irregular organic cells. Single-octave value noise on a
      // coarse lattice with an aggressive contrast curve produces the
      // blobby "holes you can see through" look without per-pixel
      // cost from extra octaves.
      const n = valueNoise2(u * 1.6, v * 1.6)
      // Smoothstep tightens cells without making them hard-edged; the
      // result is a soft sponge mask with visible holes.
      return smoothstep(0.30, 0.75, n)
    }
    case 'hatch': {
      // Parallel diagonal lines. The line equation is
      // `phase = u + v * slopeFactor`; smoothstep around each line's
      // center carves a narrow stripe. Slope is gentle so the line
      // direction reads as "/" rather than perfectly horizontal.
      // Rotation, when set, is applied upstream to (u, v) — we don't
      // duplicate the math here.
      const phase = u + v * 0.6
      const f = phase - Math.floor(phase)
      // Line band: full alpha when phase is far from the line center
      // (0.5), darkening down to ~0.25 at the line itself. Width of
      // the dark band is ~0.18 of one period.
      const dist = Math.abs(f - 0.5)
      const line = smoothstep(0.20, 0.42, dist)
      return clamp01(0.25 + 0.75 * line)
    }
    case 'crosshatch': {
      // Two hatch layers crossed. Multiplying the two layers darkens
      // every pixel that sits on EITHER line, so the result is a
      // denser dark grid than a single hatch — exactly what
      // crosshatch is supposed to read as.
      const aPhase = u + v * 0.6
      const bPhase = u - v * 0.6
      const fa = aPhase - Math.floor(aPhase)
      const fb = bPhase - Math.floor(bPhase)
      const da = Math.abs(fa - 0.5)
      const db = Math.abs(fb - 0.5)
      const lineA = smoothstep(0.20, 0.42, da)
      const lineB = smoothstep(0.20, 0.42, db)
      return clamp01(0.18 + 0.82 * lineA * lineB)
    }
    default:
      return 1
  }
}
