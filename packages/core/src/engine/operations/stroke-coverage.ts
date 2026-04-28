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

import type { LockedStrokeConfig } from '../../types/stroke.js'
import type { Size } from '../../types/primitives.js'
import type { StampCommand } from '../../types/renderer.js'

/**
 * Default coverage tile size. Matches the engine's history tile-delta
 * tile size so finalize can commit coverage tiles directly without an
 * extra resampling step.
 */
export const COVERAGE_TILE_SIZE = 128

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
export class StrokeCoverageCache {
  private readonly tiles = new Map<string, StrokeCoverageTile>()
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
  ) {}

  getTileSize(): number { return this.tileSize }
  getDocumentSize(): Size { return this.documentSize }
  getStrokeOpacity(): number { return this.strokeOpacity }
  getHardness(): number { return this.hardness }

  /** Iterate all touched tiles. */
  getTiles(): readonly StrokeCoverageTile[] {
    return Array.from(this.tiles.values())
  }

  /** Read a tile by coord (or null if untouched). */
  getTile(tileX: number, tileY: number): StrokeCoverageTile | null {
    return this.tiles.get(tileKey(tileX, tileY)) ?? null
  }

  hasTile(tileX: number, tileY: number): boolean {
    return this.tiles.has(tileKey(tileX, tileY))
  }

  hasAnyTiles(): boolean { return this.tiles.size > 0 }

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
      this.recordStampMetadata(stamp)
      this.rasterizeStamp(stamp, touched)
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

  private recordStampMetadata(stamp: StampCommand): void {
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
    this.stampsList.push({
      index: this.stampsList.length,
      position: { x: stamp.position.x, y: stamp.position.y },
      size: stamp.size,
      aspect: stamp.aspect,
      rotation: stamp.rotation,
      opacity: stamp.opacity,
      cumulativeStrokeDistance: this.cumulativeDistance,
      tangent: { dx, dy },
    })
    this.lastEmittedPosition = { x: stamp.position.x, y: stamp.position.y }
  }

  private rasterizeStamp(stamp: StampCommand, touched: Set<string>): void {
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
        const alpha = fall * stampAlpha255
        if (alpha <= 0) continue
        const k = tileKey(tx, ty)
        let tile = this.tiles.get(k)
        if (!tile) {
          tile = {
            tileX: tx,
            tileY: ty,
            tileSize: ts,
            alpha: new Uint8Array(ts * ts),
          }
          this.tiles.set(k, tile)
        }
        const localIdx = localTileY * ts + (x - tx * ts)
        const prev = tile.alpha[localIdx] ?? 0
        const next = alpha > prev ? Math.round(alpha) : prev
        if (next !== prev) {
          tile.alpha[localIdx] = next
          touched.add(k)
          this.dirty.add(k)
        } else if (!touched.has(k)) {
          // First touch on a tile that already had this exact byte —
          // record the touch so the colorizer revisits the tile and
          // includes it in the preview push.
          touched.add(k)
        }
      }
    }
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
  return new StrokeCoverageCache(documentSize, COVERAGE_TILE_SIZE, strokeOpacity, hardness)
}
