/**
 * Stroke coverage rasterizer.
 *
 * The brush coverage half of the
 * `BrushCoverageMask × PaintSource × Composite` stroke model.
 * Coverage tiles say *where* and *how strongly* the brush touched the
 * canvas — they carry no color. PaintSource sampling (in
 * `paint-source-stroke.ts`) decides RGB; the engine's finalize path
 * reads BEFORE tiles, source-overs the colored preview pixels, and
 * writes AFTER tiles (in `stroke-ops.ts`).
 *
 * Storage is sparse: a tiny stamp on a huge document allocates only
 * the touched 128×128 tiles, never a full-document buffer. Each stamp
 * is rasterized by inverse-rotating into the brush's local frame,
 * normalizing by aspect, and applying the brush's hardness falloff
 * curve. Coverage accumulates as `max(existing, sampled)` so
 * overlapping stamps never exceed `stamp.opacity × strokeOpacity`
 * (matching how the existing alpha-blended stamp shader behaves
 * within a single stroke).
 *
 * The CPU implementation is the v1 reference. A future GPU coverage
 * provider can swap in transparently as long as it produces the same
 * tile-grid-aligned RGBA-coverage output the colorizer expects.
 */

import type {
  LockedStrokeConfig, PaintSourceStrokeSamplingSpace,
} from '../../types/stroke.js'
import type { ColorRGBA, Size } from '../../types/primitives.js'
import type { StampCommand } from '../../types/renderer.js'
import type { ResolvedRasterConstraint } from '../../types/constraint.js'
import {
  sampleResolvedPaintSourceAtPoint,
  type ResolvedPaintSource,
} from './paint-source.js'
import { isPixelAllowedByConstraint } from '../../constraints/constraint-evaluator.js'
import {
  emptyBrushCoverage, sampleAlphaSourceClamped, sampleAlphaSourceWrapped,
  sampleProceduralTextureAlpha,
  type ResolvedBrushCoverage, type ResolvedBrushTextureCoverage,
} from './brush-coverage-assets.js'

/**
 * Default coverage tile size. Matches the engine's history tile-delta
 * tile size so finalize can commit coverage tiles directly without an
 * extra resampling step.
 */
export const COVERAGE_TILE_SIZE = 128

/**
 * Period in document pixels for procedural brush textures (`grain`,
 * `weave`, `dots`) under `'document'` and `'per-stroke'` mapping at
 * `texture.scale = 1`. Sized so the procedural pattern's natural
 * structure (16-cell grain, full-cycle weave, dot lattice) reads at
 * brush-stroke scale rather than collapsing to per-pixel noise. Asset
 * textures use their own pixel width as the natural period instead.
 */
export const PROCEDURAL_TEXTURE_NATURAL_PERIOD = 64

/**
 * Single coverage tile. `alpha[i]` is the brush coverage at the doc
 * pixel `(tileX * tileSize + (i % tileSize), tileY * tileSize + (tileSize - 1 - Math.floor(i / tileSize)))`,
 * scaled to [0, 255]. 0 means untouched; 255 means fully covered.
 *
 * Layout note: row 0 of the buffer is the **bottom** row of the doc
 * tile (y-up / FBO order). This matches the engine-wide tile byte
 * convention used by `readLayerTile` / `writeLayerTile` /
 * `applyConstraintToTiles`, so tiles flow through the renderer
 * without an extra y-flip.
 *
 * Pixels outside the document still occupy a tile slot (so the
 * coverage buffer matches the layer tile geometry exactly), but the
 * colorizer / finalizer skip them via the document-bounds check.
 */
export type StrokeCoverageTile = {
  readonly tileX: number
  readonly tileY: number
  readonly tileSize: number
  readonly alpha: Uint8Array
}

/**
 * Per-pixel sampling helper that takes a SINGLE stamp (the one that
 * won this pixel's coverage), not the whole stamp list. Stable
 * ownership: the stamp passed in here is the only thing that ever
 * decides this pixel's sample basis. A later, unrelated stamp that
 * happens to land in the same tile cannot retroactively change the
 * sampling space of an earlier-painted pixel.
 *
 * This is the difference from the v1 colorize path that picked the
 * "currently nearest" stamp at recolor time and reintroduced
 * preview/final divergence under stroke / stamp sampling.
 */
export const sampleAtPixelForStamp = (
  paint: ResolvedPaintSource,
  samplingSpace: PaintSourceStrokeSamplingSpace,
  px: number, py: number,
  stamp: StrokeStampMetadata,
): ColorRGBA => {
  if (samplingSpace === 'document') {
    return sampleResolvedPaintSourceAtPoint(paint, { x: px, y: py })
  }
  const dx = px - stamp.position.x
  const dy = py - stamp.position.y
  if (samplingSpace === 'stamp') {
    return sampleResolvedPaintSourceAtPoint(paint, { x: dx, y: dy })
  }
  // 'stroke' — project pixel onto the owning stamp's tangent for U,
  // perpendicular for V; add the stamp's cumulative path distance so
  // the pattern phase progresses along the stroke path.
  const tdx = stamp.tangent.dx
  const tdy = stamp.tangent.dy
  const u = stamp.cumulativeStrokeDistance + (dx * tdx + dy * tdy)
  const v = -dx * tdy + dy * tdx
  return sampleResolvedPaintSourceAtPoint(paint, { x: u, y: v })
}

export type ColoredStrokeTileRO = {
  readonly tileX: number
  readonly tileY: number
  readonly tileSize: number
  readonly pixels: Uint8Array
}

export type StrokeStampMetadata = {
  readonly index: number
  readonly position: { readonly x: number; readonly y: number }
  readonly size: number
  readonly aspect: number
  readonly rotation: number
  readonly opacity: number
  readonly cumulativeStrokeDistance: number
  readonly tangent: { readonly dx: number; readonly dy: number }
  /**
   * Per-stroke seed copied from {@link StampCommand.texStrokeSeed}.
   * Same value for every stamp emitted by a single stroke; used by
   * the per-stroke texture mapping path as a stable phase offset
   * applied to the document-mapped UV so adjacent strokes land on
   * different phases of the same canvas-fixed pattern.
   */
  readonly texStrokeSeed: number
}

const tileKey = (tileX: number, tileY: number): string => `${tileX}:${tileY}`

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

const hardnessFalloff = (normalizedDist: number, hardness: number): number => {
  // normalizedDist is sqrt(local.x² + local.y²) / radius — outside the
  // unit disk is fully transparent; inside, hardness ∈ [0,1] selects
  // the falloff curve. hardness === 1 is a hard-edged disk; hardness
  // === 0 is a smooth Gaussian-ish fade. The blend matches the
  // existing stamp fragment shader closely enough for byte-comparable
  // preview / finalize pixels.
  if (normalizedDist >= 1) return 0
  if (normalizedDist <= 0) return 1
  // Hard cut-off mass — anything inside `hardness * radius` is full alpha.
  const hardCore = hardness
  if (normalizedDist <= hardCore) return 1
  const t = (normalizedDist - hardCore) / Math.max(1e-6, 1 - hardCore)
  // Smooth falloff: cosine ramp gives a perceptually even halo without
  // a noticeable midpoint plateau.
  const fall = 0.5 * (1 + Math.cos(Math.PI * t))
  return clamp01(fall)
}

/**
 * Sparse, mutable stroke coverage cache. One instance per active
 * PaintSource stroke. The cache holds:
 *
 *  - touched tiles, keyed by `(tileX, tileY)`
 *  - per-stamp metadata (cumulative path length, tangent, etc.) so
 *    `colorCoverageWithPaintSource` can resolve `'stroke'` and
 *    `'stamp'` sampling spaces
 *  - a dirty set of tile keys recolored since the last drain — the
 *    engine drains it after each `appendInput` to push only changed
 *    tiles to the renderer preview API.
 */
type MutableStrokeTile = {
  readonly tileX: number
  readonly tileY: number
  readonly tileSize: number
  readonly alpha: Uint8Array
  /**
   * RGBA8 colored bytes, y-up. Allocated lazily only when the cache
   * was constructed paint-aware (i.e. the rasterizer colors inline).
   * `null` for coverage-only caches; external callers can colorize
   * via `colorCoverageWithPaintSource` instead.
   */
  pixels: Uint8Array | null
}

const clamp01Local = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)
const toByteLocal = (v: number): number => Math.round(clamp01Local(v) * 255)

export class StrokeCoverageCache {
  private readonly tiles = new Map<string, MutableStrokeTile>()
  /** Tiles touched since the last `drainDirty()` call. */
  private readonly dirty = new Set<string>()
  private readonly stampsList: StrokeStampMetadata[] = []
  private cumulativeDistance = 0
  private lastEmittedPosition: { x: number; y: number } | null = null

  constructor(
    private readonly documentSize: Size,
    private readonly tileSize: number = COVERAGE_TILE_SIZE,
    private readonly strokeOpacity: number = 1,
    private readonly hardness: number = 0.4,
    /**
     * When provided, the rasterizer colors pixels INLINE using the
     * stamp that won each pixel's coverage. The colored RGBA bytes
     * are stored in the tile and read back via getColoredTiles().
     * This guarantees per-pixel ownership stability — a pixel's
     * color can only change when its coverage strictly increases
     * (i.e. a new stamp wins), never because a later, unrelated
     * stamp landed in the same tile.
     *
     * When omitted (`null`), the cache only tracks coverage alpha;
     * callers that need RGBA can run the standalone
     * `colorCoverageWithPaintSource` helper externally. The engine
     * always constructs paint-aware caches for PaintSource strokes.
     */
    private readonly paint: ResolvedPaintSource | null = null,
    private readonly samplingSpace: PaintSourceStrokeSamplingSpace = 'document',
    private readonly constraint: ResolvedRasterConstraint = { kind: 'none' },
    /**
     * Resolved brush-asset coverage (custom shape/tip alpha, brush
     * texture/grain alpha). Folded into the per-pixel coverage byte
     * before the PaintSource is sampled, so a textured / custom-tip
     * brush masks the source the same way preview and final see it.
     * Defaults to the no-op bundle so existing analytic-only strokes
     * keep their byte-stable behavior.
     */
    private readonly brushCoverage: ResolvedBrushCoverage = emptyBrushCoverage(),
  ) {}

  getTileSize(): number { return this.tileSize }
  getDocumentSize(): Size { return this.documentSize }
  getStrokeOpacity(): number { return this.strokeOpacity }
  getHardness(): number { return this.hardness }

  /** Iterate all touched tiles' coverage views. */
  getTiles(): readonly StrokeCoverageTile[] {
    const out: StrokeCoverageTile[] = []
    for (const t of this.tiles.values()) {
      out.push({
        tileX: t.tileX, tileY: t.tileY,
        tileSize: t.tileSize, alpha: t.alpha,
      })
    }
    return out
  }

  /** Read a tile's coverage view by coord (or null if untouched). */
  getTile(tileX: number, tileY: number): StrokeCoverageTile | null {
    const t = this.tiles.get(tileKey(tileX, tileY))
    if (!t) return null
    return {
      tileX: t.tileX, tileY: t.tileY,
      tileSize: t.tileSize, alpha: t.alpha,
    }
  }

  hasTile(tileX: number, tileY: number): boolean {
    return this.tiles.has(tileKey(tileX, tileY))
  }

  hasAnyTiles(): boolean { return this.tiles.size > 0 }

  /** True iff the cache was constructed paint-aware. */
  isPaintAware(): boolean { return this.paint !== null }

  /**
   * Read all touched tiles' RGBA bytes (y-up). Returns an empty list
   * when the cache was constructed coverage-only — callers that need
   * RGBA in that case should use `colorCoverageWithPaintSource`.
   *
   * The returned tiles are the **single source of truth** for both
   * preview and finalize: the engine pushes these to the renderer
   * mid-stroke and source-overs the same bytes onto the layer at
   * pen-up. Per-pixel ownership is monotonic — see the constructor
   * doc for the stability contract.
   */
  getColoredTiles(): readonly ColoredStrokeTileRO[] {
    const out: ColoredStrokeTileRO[] = []
    if (!this.paint) return out
    for (const tile of this.tiles.values()) {
      if (!tile.pixels) continue
      out.push({
        tileX: tile.tileX,
        tileY: tile.tileY,
        tileSize: tile.tileSize,
        pixels: tile.pixels,
      })
    }
    return out
  }

  /** Read a single colored tile by coord, or null if untouched. */
  getColoredTile(tileX: number, tileY: number): ColoredStrokeTileRO | null {
    if (!this.paint) return null
    const t = this.tiles.get(tileKey(tileX, tileY))
    if (!t || !t.pixels) return null
    return { tileX: t.tileX, tileY: t.tileY, tileSize: t.tileSize, pixels: t.pixels }
  }

  /** Read the per-stamp metadata list (chronological order). */
  getStampMetadata(): readonly StrokeStampMetadata[] {
    return this.stampsList
  }

  /**
   * Pull the set of tile keys touched since the last drain. The
   * engine uses this to send only changed tiles to the renderer's
   * preview API; the dirty set resets on each call.
   */
  drainDirty(): readonly { readonly tileX: number; readonly tileY: number }[] {
    if (this.dirty.size === 0) return []
    const out: { tileX: number; tileY: number }[] = []
    for (const k of this.dirty) {
      const colon = k.indexOf(':')
      const tx = Number(k.substring(0, colon))
      const ty = Number(k.substring(colon + 1))
      out.push({ tileX: tx, tileY: ty })
    }
    this.dirty.clear()
    return out
  }

  /** Drop everything. Used by cancelStroke / engine teardown. */
  clear(): void {
    this.tiles.clear()
    this.dirty.clear()
    this.stampsList.length = 0
    this.cumulativeDistance = 0
    this.lastEmittedPosition = null
  }

  /**
   * Rasterize `stamps` into the sparse tile cache. Returns the list
   * of tile coords this batch touched (so callers can recolor only
   * those tiles).
   *
   * Each stamp:
   *   1. computes its bounding rect (post-aspect, post-rotation),
   *   2. iterates only the document pixels it can touch,
   *   3. inverse-rotates each pixel into the brush's local frame,
   *   4. tests the unit-disk distance + hardness falloff,
   *   5. accumulates max-alpha into the touched tile.
   */
  addStamps(stamps: readonly StampCommand[]): readonly { readonly tileX: number; readonly tileY: number }[] {
    const touched = new Set<string>()
    for (const stamp of stamps) {
      const meta = this.recordStampMetadata(stamp)
      this.rasterizeStamp(stamp, meta, touched)
    }
    const out: { tileX: number; tileY: number }[] = []
    for (const k of touched) {
      const colon = k.indexOf(':')
      const tx = Number(k.substring(0, colon))
      const ty = Number(k.substring(colon + 1))
      out.push({ tileX: tx, tileY: ty })
    }
    return out
  }

  private recordStampMetadata(stamp: StampCommand): StrokeStampMetadata {
    let dx = 1, dy = 0
    if (this.lastEmittedPosition) {
      const px = stamp.position.x - this.lastEmittedPosition.x
      const py = stamp.position.y - this.lastEmittedPosition.y
      const len = Math.hypot(px, py)
      if (len > 1e-6) {
        dx = px / len
        dy = py / len
        this.cumulativeDistance += len
      }
    }
    const meta: StrokeStampMetadata = {
      index: this.stampsList.length,
      position: { x: stamp.position.x, y: stamp.position.y },
      size: stamp.size,
      aspect: stamp.aspect,
      rotation: stamp.rotation,
      opacity: stamp.opacity,
      cumulativeStrokeDistance: this.cumulativeDistance,
      tangent: { dx, dy },
      texStrokeSeed: stamp.texStrokeSeed,
    }
    this.stampsList.push(meta)
    this.lastEmittedPosition = { x: stamp.position.x, y: stamp.position.y }
    return meta
  }

  private rasterizeStamp(
    stamp: StampCommand,
    meta: StrokeStampMetadata,
    touched: Set<string>,
  ): void {
    const radius = Math.max(0.5, stamp.size * 0.5)
    if (radius <= 0) return
    const aspect = stamp.aspect <= 0 ? 1 : stamp.aspect
    // Pre-rotation half-extents in stamp-local coordinates: the ellipse
    // is `radius` along x and `radius * 1/aspect` along y when aspect <
    // 1 squashes the y axis (matches the renderer's convention in
    // StampCommand).
    const halfX = radius
    const halfY = radius / Math.max(1e-6, aspect)
    const cos = Math.cos(stamp.rotation)
    const sin = Math.sin(stamp.rotation)
    // World-axis-aligned bounding rect after rotation.
    const boundX = Math.abs(halfX * cos) + Math.abs(halfY * sin)
    const boundY = Math.abs(halfX * sin) + Math.abs(halfY * cos)
    const minX = Math.max(0, Math.floor(stamp.position.x - boundX))
    const maxX = Math.min(this.documentSize.width - 1, Math.ceil(stamp.position.x + boundX))
    const minY = Math.max(0, Math.floor(stamp.position.y - boundY))
    const maxY = Math.min(this.documentSize.height - 1, Math.ceil(stamp.position.y + boundY))
    if (minX > maxX || minY > maxY) return

    const stampAlphaScalar = clamp01(stamp.opacity) * clamp01(this.strokeOpacity)
    if (stampAlphaScalar <= 0) return
    const stampAlpha255 = stampAlphaScalar * 255

    const invHalfX = 1 / halfX
    const invHalfY = 1 / halfY
    const ts = this.tileSize
    const cx = stamp.position.x
    const cy = stamp.position.y

    const shapeAlpha = this.brushCoverage.shapeAlpha
    const tex = this.brushCoverage.texture

    // Pre-compute texture rotation cos/sin so the sampler doesn't call
    // Math.cos/sin per pixel. Identity when no rotation is set.
    const texRotCos = tex && tex.rotation !== 0 ? Math.cos(tex.rotation) : 1
    const texRotSin = tex && tex.rotation !== 0 ? Math.sin(tex.rotation) : 0

    for (let y = minY; y <= maxY; y++) {
      const ty = Math.floor(y / ts)
      // Tile bytes follow the engine's y-up convention: row 0 is the
      // bottom of the doc tile, matching readLayerTile / writeLayerTile.
      const localTileY = ts - 1 - (y - ty * ts)
      // Pre-compute the y-portion of the rotated coordinate.
      const dyPx = y + 0.5 - cy
      for (let x = minX; x <= maxX; x++) {
        const tx = Math.floor(x / ts)
        const dxPx = x + 0.5 - cx
        // Inverse rotation: take pixel offset (dxPx, dyPx) into the
        // brush's local frame.
        const lx = dxPx * cos + dyPx * sin
        const ly = -dxPx * sin + dyPx * cos
        const nx = lx * invHalfX
        const ny = ly * invHalfY
        const dist = Math.sqrt(nx * nx + ny * ny)
        if (dist >= 1) continue
        const fall = hardnessFalloff(dist, this.hardness)
        if (fall <= 0) continue
        let coverage = fall
        if (shapeAlpha) {
          // Stamp-local UV in [0,1]. nx/ny live in [-1, 1] inside the
          // unit ellipse; map linearly to UV. Outside the ellipse is
          // already gated by `dist >= 1` above.
          const u = (nx + 1) * 0.5
          const v = (ny + 1) * 0.5
          coverage *= sampleAlphaSourceClamped(shapeAlpha, u, v)
          if (coverage <= 0) continue
        }
        if (tex) {
          coverage *= this.sampleTextureAlpha(
            tex, texRotCos, texRotSin, lx, ly, meta,
            x + 0.5, y + 0.5,
          )
          if (coverage <= 0) continue
        }
        const alpha = coverage * stampAlpha255
        if (alpha <= 0) continue
        const k = tileKey(tx, ty)
        let tile = this.tiles.get(k)
        if (!tile) {
          tile = {
            tileX: tx,
            tileY: ty,
            tileSize: ts,
            alpha: new Uint8Array(ts * ts),
            // Allocate the colored buffer eagerly with the tile so
            // partial-tile preview pushes always see a full
            // tileSize×tileSize byte slab — saves a per-pixel
            // null-check in the renderer.
            pixels: this.paint ? new Uint8Array(ts * ts * 4) : null,
          }
          this.tiles.set(k, tile)
        }
        const localIdx = localTileY * ts + (x - tx * ts)
        const prev = tile.alpha[localIdx] ?? 0
        const next = alpha > prev ? Math.round(alpha) : prev
        if (next !== prev) {
          tile.alpha[localIdx] = next
          // Inline coloring: this pixel's color CAN change only when
          // its coverage strictly increases — i.e. when this stamp
          // has won ownership. Later stamps that don't beat the
          // current alpha never touch this pixel's RGBA bytes, so
          // mid-stroke previews are byte-stable for stroke / stamp
          // sampling spaces under multi-batch appends.
          if (this.paint && tile.pixels) {
            this.colorPixelInline(tile.pixels, localIdx, x, y, next, meta)
          }
          touched.add(k)
          this.dirty.add(k)
        } else if (!touched.has(k)) {
          // First touch on a tile that already had this exact byte —
          // record the touch so the renderer's preview push still
          // includes the tile (its bytes haven't changed, but a
          // brand-new `appendInput` should always result in a
          // preview-tile push for the touched tiles).
          touched.add(k)
        }
      }
    }
  }

  /**
   * Sample the brush texture's alpha at this pixel according to the
   * texture's mapping mode. Returns `[0, 1]`.
   *
   * Period semantics — `tex.scale = 1` means "one texel per doc
   * pixel" so the texture's natural visual structure is preserved:
   *
   *   - asset textures use `tex.alpha.width` (the asset's pixel
   *     dimensions) as the natural period;
   *   - procedural textures (`grain` / `weave` / `dots`) use
   *     {@link PROCEDURAL_TEXTURE_NATURAL_PERIOD} (64 doc pixels).
   *
   * Mappings — each mode samples lazily (no full-document buffer)
   * and matches the public `BrushTextureMapping` mental model:
   *
   *   - `document`   — UV in raw document pixels. Same `(docX, docY)`
   *     ⇒ same alpha, regardless of which stroke or stamp painted it.
   *     Two overlapping strokes line up to the same canvas grid —
   *     the "scratch-off paper" feel.
   *   - `per-stroke` — UV is **stroke-local**: U is the pixel's
   *     position along the stroke's tangent at the owning stamp,
   *     plus the stamp's cumulative path distance, so the pattern
   *     flows continuously along the stroke. V is the pixel's
   *     perpendicular distance from the stamp's center along that
   *     tangent. Pattern phase resets per stroke (cumulative
   *     distance starts at 0 each `beginStroke`), so two separate
   *     strokes do NOT line up to the same canvas-fixed pattern —
   *     they each carry their own continuous stroke-axis pattern.
   *     A `texStrokeSeed`-derived constant is added to break ties
   *     when two strokes happen to share `cumulative=0` at the
   *     pen-down point.
   *   - `per-stamp`  — stamp-local UV with one full texture
   *     revolution per stamp footprint. Each dab re-anchors the
   *     pattern at its own center.
   *
   * `'rolling'` is rejected at lock time so it never reaches here.
   */
  private sampleTextureAlpha(
    tex: ResolvedBrushTextureCoverage,
    texRotCos: number, texRotSin: number,
    lx: number, ly: number,
    stamp: StrokeStampMetadata,
    docX: number, docY: number,
  ): number {
    const naturalPeriod = tex.alpha?.width ?? PROCEDURAL_TEXTURE_NATURAL_PERIOD
    let u: number
    let v: number
    if (tex.mapping === 'document') {
      const period = Math.max(1e-6, tex.scale * naturalPeriod)
      u = docX / period
      v = docY / period
    } else if (tex.mapping === 'per-stroke') {
      // Stroke-local UV. Project the pixel's offset from the owning
      // stamp's center onto the stamp's tangent (U) and perpendicular
      // (V). Add the stamp's cumulative stroke distance so adjacent
      // stamps don't reset the pattern mid-stroke — the texture flows
      // continuously along the stroke path.
      //
      // `cumulativeStrokeDistance` resets to 0 each `beginStroke`, so
      // separate strokes carry independent U origins; they do NOT
      // line up to the same canvas-fixed pattern (that's what
      // `document` is for).
      //
      // Layer in a stable per-stroke phase derived from the stamp's
      // `texStrokeSeed` so two strokes that happen to start at the
      // same pen-down point still see different phases of the
      // pattern — keeps overlapping retraces from accidentally
      // landing on identical bytes.
      const period = Math.max(1e-6, tex.scale * naturalPeriod)
      const dx = docX - stamp.position.x
      const dy = docY - stamp.position.y
      const tdx = stamp.tangent.dx
      const tdy = stamp.tangent.dy
      const seed = Number.isFinite(stamp.texStrokeSeed) ? stamp.texStrokeSeed : 0
      const phaseU = (seed * 7.13) * naturalPeriod
      const phaseV = (seed * 3.77) * naturalPeriod
      const along = stamp.cumulativeStrokeDistance + (dx * tdx + dy * tdy)
      const perp = -dx * tdy + dy * tdx
      u = (along + phaseU) / period
      v = (perp + phaseV) / period
    } else {
      // per-stamp: stamp-local lx, ly. One full texture revolution
      // across the stamp footprint at scale=1 — the texture re-anchors
      // on every dab. Shift by 0.5 so UV in [0, 1] spans the stamp
      // without wrapping mid-dab.
      const period = Math.max(1e-6, tex.scale * Math.max(1, stamp.size))
      u = lx / period + 0.5
      v = ly / period + 0.5
    }
    if (texRotSin !== 0) {
      const ru = u * texRotCos + v * texRotSin
      const rv = -u * texRotSin + v * texRotCos
      u = ru
      v = rv
    }
    let a: number
    if (tex.alpha) {
      a = sampleAlphaSourceWrapped(tex.alpha, u, v)
    } else {
      a = sampleProceduralTextureAlpha(tex.kind, u, v)
    }
    if (tex.opacity >= 1) return a
    // Lerp toward 1 by (1 - opacity): a fully-opaque texture mask the
    // coverage at `a`; a transparent-strength texture leaves coverage
    // unchanged. Keeps the math closed-form on the hot path.
    const inv = 1 - tex.opacity
    return inv + tex.opacity * a
  }

  /**
   * Sample the resolved PaintSource for a single pixel using the
   * stamp that just won this pixel's coverage, and write
   * **premultiplied** RGBA8 into the tile's colored buffer.
   *
   * Why premultiplied: the engine's layer textures and the
   * active-stroke surface both store premultiplied bytes (see
   * `composite-program.ts` — the composite blender uses
   * `(ONE, ONE_MINUS_SRC_ALPHA)` and depends on src.rgb already
   * being color×alpha). Writing straight RGB here would make the
   * preview render brighter than the same pixel after it lands in
   * the layer at finalize.
   *
   * Constraint-disallowed pixels stay at zero — preview and
   * finalize both gate on the colored alpha byte, so a forbidden
   * pixel never reaches the user even if its coverage byte is
   * non-zero.
   */
  private colorPixelInline(
    pixels: Uint8Array, localIdx: number,
    docX: number, docY: number, coverage255: number,
    stamp: StrokeStampMetadata,
  ): void {
    const out4 = localIdx * 4
    if (this.constraint.kind === 'mask') {
      const allowed = isPixelAllowedByConstraint(
        this.constraint, docY * this.constraint.width + docX,
      )
      if (!allowed) {
        pixels[out4] = 0; pixels[out4 + 1] = 0
        pixels[out4 + 2] = 0; pixels[out4 + 3] = 0
        return
      }
    }
    const sampled = sampleAtPixelForStamp(
      this.paint!, this.samplingSpace,
      docX + 0.5, docY + 0.5,
      stamp,
    )
    const sa = sampled.a
    if (sa <= 0) {
      pixels[out4] = 0; pixels[out4 + 1] = 0
      pixels[out4 + 2] = 0; pixels[out4 + 3] = 0
      return
    }
    const a = clamp01Local((coverage255 / 255) * sa)
    // Premultiply RGB by alpha — see colorPixelInline doc for why.
    pixels[out4]     = toByteLocal(sampled.r * a)
    pixels[out4 + 1] = toByteLocal(sampled.g * a)
    pixels[out4 + 2] = toByteLocal(sampled.b * a)
    pixels[out4 + 3] = toByteLocal(a)
  }
}

/**
 * Construct a coverage cache from the stroke's locked config. Pulls
 * stroke opacity and hardness from the brush so coverage matches what
 * the rest of the stroke pipeline declared.
 */
export const createStrokeCoverageCacheFromConfig = (
  config: LockedStrokeConfig,
  documentSize: Size,
): StrokeCoverageCache => {
  const strokeOpacity = config.brush.composite?.strokeOpacity ?? 1
  const hardness = config.brush.shape.hardness ?? 0.4
  // Always construct paint-aware when the locked config carries a
  // resolved PaintSource. The rasterizer then colors pixels inline
  // using the winning stamp, which is the parity-stable path.
  return new StrokeCoverageCache(
    documentSize, COVERAGE_TILE_SIZE, strokeOpacity, hardness,
    config.resolvedPaint ?? null,
    config.resolvedPaintSamplingSpace ?? 'document',
    config.resolvedConstraint,
    config.resolvedBrushCoverage ?? emptyBrushCoverage(),
  )
}
