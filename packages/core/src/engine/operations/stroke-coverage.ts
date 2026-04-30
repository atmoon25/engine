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
 * Per-pixel sampling helper that takes a SINGLE stamp — the one
 * currently being rasterized into the cache — not the whole stamp
 * list. Each stamp samples the PaintSource in its own frame
 * (document / stroke-local / stamp-local) and the rasterizer
 * source-overs the contribution onto the cache pixel. A later
 * stamp that touches the same pixel uses ITS OWN frame for ITS
 * contribution; the bytes already deposited are blended under as
 * normal premultiplied source-over.
 *
 * This is the difference from the v1 colorize path that picked the
 * "currently nearest" stamp at recolor time and reintroduced
 * preview/final divergence under stroke / stamp sampling. Source-
 * over here is a per-stamp deposition, not a retroactive re-sample.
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
     * When provided, the rasterizer composes pixels INLINE: every
     * stamp samples the PaintSource in its own frame and source-
     * overs its contribution onto the existing cache pixel. The
     * colored, premultiplied RGBA bytes are stored in the tile and
     * read back via getColoredTiles().
     *
     * Source-over within the stroke gives the natural brush UX —
     * drawing back over your own active stroke layers newer stamps
     * on top of older ones. Preview / final parity still holds
     * because the cache pixels are the single source of truth: the
     * renderer's preview API receives these exact bytes and
     * finalize commits them verbatim onto the layer. Pixels that
     * later stamps don't touch keep their bytes unchanged.
     *
     * When omitted (`null`), the cache only tracks coverage alpha
     * and falls back to the legacy "highest coverage wins" rule;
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
   * pen-up. Each stamp's contribution is source-over'd into the
   * cache as it rasterizes — see the constructor doc for the
   * stability contract.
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
        if (this.paint && tile.pixels) {
          // Paint-aware path: each stamp's contribution source-overs
          // onto whatever is already in the cache pixel, so drawing
          // back over your own stroke layers newer stamps on top of
          // older ones (the natural "brush stacking" UX).
          //
          // Preview / final parity: the cache pixels are still the
          // single source of truth — the renderer's preview API
          // receives these exact bytes and finalize commits them
          // verbatim onto the layer. A pixel not touched by any
          // later stamp keeps its bytes unchanged, so the existing
          // parity guarantee ("preview at moment T equals layer
          // commit for pixels not subsequently re-touched") holds.
          //
          // The `tile.alpha` byte tracks the colored pixel's alpha
          // channel, so external coverage-only consumers see a
          // consistent view. Under source-over alpha is monotonic-
          // increasing, so `next >= prev` always holds.
          const composited = this.compositePixelInline(
            tile.pixels, localIdx, x, y, alpha, meta,
          )
          if (composited.changed) {
            tile.alpha[localIdx] = composited.alpha
            touched.add(k)
            this.dirty.add(k)
          } else if (!touched.has(k)) {
            // Constraint-rejected pixel or zero-alpha sample — record
            // the touch so the renderer's preview push still includes
            // the tile.
            touched.add(k)
          }
          continue
        }
        // Legacy coverage-only path (no paint): keep the original
        // monotonic-max semantics. External callers run the standalone
        // colorize helper which assumes "the stamp with the highest
        // coverage owns the pixel."
        const next = alpha > prev ? Math.round(alpha) : prev
        if (next !== prev) {
          tile.alpha[localIdx] = next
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
   *   - `document`   — canvas-fixed alpha field. UV is in raw doc
   *     pixels, so `(docX, docY)` ⇒ same alpha regardless of which
   *     stroke or stamp painted it. Two overlapping strokes reveal
   *     the same scratch-off paper grid; stamp pose and stroke
   *     direction do not move the texture.
   *   - `per-stroke` — stroke-local alpha field. The texture
   *     follows the stroke path: U is `cumulativeStrokeDistance +
   *     (pixel - stamp.position) · tangent`, V is the pixel's
   *     perpendicular distance from the stamp center along that
   *     tangent. Phase resets per stroke (cumulative distance
   *     starts at 0 each `beginStroke`); the U axis rotates with
   *     the stamp tangent so reversing stroke direction reverses
   *     the pattern. Separate strokes do **not** line up to a
   *     shared canvas-fixed pattern — each stroke carries its own
   *     continuous stroke-axis pattern. (That's what `document`
   *     is for.)
   *   - `per-stamp`  — dab-local alpha field. Stamp-local UV with
   *     one full texture revolution per stamp footprint, so the
   *     texture re-anchors on every dab.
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
      // True stroke-local UV: project the pixel's offset from the
      // owning stamp's center onto the stamp's tangent (U) and
      // perpendicular (V), then add the stamp's cumulative stroke
      // distance so adjacent stamps don't reset the pattern
      // mid-stroke — the texture flows continuously along the
      // stroke path.
      //
      // `cumulativeStrokeDistance` resets to 0 each `beginStroke`
      // and the tangent rotates with the path, so separate strokes
      // carry independent U origins and orientations: they do NOT
      // line up to the same canvas-fixed pattern (that's what
      // `document` is for). No seed offset — the path itself is
      // the phase.
      const period = Math.max(1e-6, tex.scale * naturalPeriod)
      const dx = docX - stamp.position.x
      const dy = docY - stamp.position.y
      const tdx = stamp.tangent.dx
      const tdy = stamp.tangent.dy
      const along = stamp.cumulativeStrokeDistance + (dx * tdx + dy * tdy)
      const perp = -dx * tdy + dy * tdx
      u = along / period
      v = perp / period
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
   * Sample the resolved PaintSource at this pixel using the supplied
   * stamp's frame, then **source-over** the stamp's contribution
   * onto the existing premultiplied pixel in the cache. The result
   * is written back as premultiplied RGBA8.
   *
   * Premultiplied storage matches the engine's layer-texture
   * convention (see `composite-program.ts` — the composite blender
   * uses `(ONE, ONE_MINUS_SRC_ALPHA)` and depends on `src.rgb`
   * already being `color×alpha`). The cache pixels are pushed
   * directly to the renderer's preview API and committed verbatim
   * at finalize, so preview and final stay byte-identical.
   *
   * Source-over compositing within the stroke gives the natural
   * brush UX: drawing back over your own stroke layers newer
   * stamps on top of older ones, instead of "the stamp with the
   * highest coverage permanently owns the pixel." Because alpha
   * is monotonic-increasing under source-over, pixels not touched
   * by later stamps keep their bytes unchanged — preview / final
   * parity for those pixels still holds.
   *
   * Constraint-disallowed pixels are skipped so the cache stays
   * zero outside the mask, matching the preview / finalize gate.
   *
   * Returns whether the pixel was actually updated and the new
   * alpha byte the caller should write into `tile.alpha[localIdx]`.
   */
  private compositePixelInline(
    pixels: Uint8Array, localIdx: number,
    docX: number, docY: number, coverage255: number,
    stamp: StrokeStampMetadata,
  ): { changed: boolean; alpha: number } {
    const out4 = localIdx * 4
    if (this.constraint.kind === 'mask') {
      const allowed = isPixelAllowedByConstraint(
        this.constraint, docY * this.constraint.width + docX,
      )
      if (!allowed) return { changed: false, alpha: pixels[out4 + 3] ?? 0 }
    }
    const sampled = sampleAtPixelForStamp(
      this.paint!, this.samplingSpace,
      docX + 0.5, docY + 0.5,
      stamp,
    )
    const sa = sampled.a
    if (sa <= 0) return { changed: false, alpha: pixels[out4 + 3] ?? 0 }
    // New stamp contribution — premultiplied src in [0, 1].
    const srcA = clamp01Local((coverage255 / 255) * sa)
    if (srcA <= 0) return { changed: false, alpha: pixels[out4 + 3] ?? 0 }
    const srcR = sampled.r * srcA
    const srcG = sampled.g * srcA
    const srcB = sampled.b * srcA
    // Existing premultiplied dst in [0, 1].
    const dstR = (pixels[out4]     ?? 0) / 255
    const dstG = (pixels[out4 + 1] ?? 0) / 255
    const dstB = (pixels[out4 + 2] ?? 0) / 255
    const dstA = (pixels[out4 + 3] ?? 0) / 255
    // Premultiplied source-over:
    //   out.rgb = src.rgb + dst.rgb * (1 - src.a)
    //   out.a   = src.a   + dst.a   * (1 - src.a)
    const inv = 1 - srcA
    let outR = srcR + dstR * inv
    let outG = srcG + dstG * inv
    let outB = srcB + dstB * inv
    let outA = srcA + dstA * inv
    if (this.brushCoverage.texture) {
      // Brush texture is a coverage mask, not paint pigment. At very
      // dense spacing, repeatedly source-overing the same document-mapped
      // texture sample would eventually repaint low-alpha grain/canvas
      // holes into opacity. Keep the color stacking result, but cap the
      // pixel's in-stroke coverage to the strongest single textured
      // contribution so document/per-stroke textures remain visible even
      // under heavily overlapping dabs.
      const cappedA = Math.max(dstA, srcA)
      if (outA > cappedA && outA > 1e-6) {
        const k = cappedA / outA
        outR *= k
        outG *= k
        outB *= k
        outA = cappedA
      }
    }
    pixels[out4]     = toByteLocal(outR)
    pixels[out4 + 1] = toByteLocal(outG)
    pixels[out4 + 2] = toByteLocal(outB)
    pixels[out4 + 3] = toByteLocal(outA)
    return { changed: true, alpha: pixels[out4 + 3] ?? 0 }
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
