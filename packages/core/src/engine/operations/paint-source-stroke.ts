/**
 * PaintSource stroke compositing — the second half of the
 * `BrushCoverageMask × PaintSource × Composite` model.
 *
 * The brush coverage system (in `stroke-coverage.ts`) writes alpha
 * into sparse tiles. This module turns those tiles into colored
 * preview tiles by sampling the resolved PaintSource through the
 * coverage alpha. The same colored tiles flow into the renderer's
 * preview API while the stroke is active AND into the layer at
 * finalize, so preview and final cannot diverge.
 *
 * Three sampling spaces decide where each pixel reads from:
 *
 *  - 'document' — sample the resolved paint at the document-space
 *    pixel position. Two strokes that overlap on the canvas see the
 *    same underlying field — same mental model as a fill.
 *  - 'stroke'   — sample at stroke-local U,V. U is the cumulative
 *    path distance up to the nearest-stamp's tangent projection; V
 *    is the perpendicular projection. Tangents come from per-stamp
 *    metadata; segment-approximate is fine for v1.
 *  - 'stamp'    — sample at stamp-local x,y. Pattern repeats
 *    centered on every dab.
 */

import type { ColorRGBA, DocumentPoint, Size } from '../../types/primitives.js'
import type {
  ResolvedRasterConstraint,
} from '../../types/constraint.js'
import type { ResolvedPaintSource } from './paint-source.js'
import { sampleResolvedPaintSourceAtPoint } from './paint-source.js'
import type { PaintSourceStrokeSamplingSpace } from '../../types/stroke.js'
import type { LayerId } from '../../types/ids.js'
import type { DrawingRenderer } from '../../types/renderer.js'
import type { HistoryPayload } from '../../types/history.js'
import { isPixelAllowedByConstraint } from '../../constraints/constraint-evaluator.js'
import type {
  StrokeCoverageCache, StrokeStampMetadata,
} from './stroke-coverage.js'

export type ColoredStrokeTile = {
  readonly tileX: number
  readonly tileY: number
  readonly tileSize: number
  /** Pre-multiplied or straight RGBA8; matches layer texture format. */
  readonly pixels: Uint8Array
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)
const toByte = (v: number): number => Math.round(clamp01(v) * 255)

/**
 * Find the stamp closest to `(x, y)` in stamp metadata. Returns the
 * index for stroke-space and stamp-space sampling. Linear scan; v1
 * stroke counts (a few thousand stamps for a long stroke) are well
 * inside the budget.
 */
const nearestStampIndex = (
  stamps: readonly StrokeStampMetadata[],
  x: number, y: number,
): number => {
  if (stamps.length === 0) return -1
  let bestIdx = 0
  let bestDistSq = Number.POSITIVE_INFINITY
  for (let i = 0; i < stamps.length; i++) {
    const s = stamps[i]!
    const dx = x - s.position.x
    const dy = y - s.position.y
    const d2 = dx * dx + dy * dy
    if (d2 < bestDistSq) {
      bestDistSq = d2
      bestIdx = i
    }
  }
  return bestIdx
}

const sampleAtPosition = (
  paint: ResolvedPaintSource,
  samplingSpace: PaintSourceStrokeSamplingSpace,
  px: number, py: number,
  stamps: readonly StrokeStampMetadata[],
): ColorRGBA => {
  if (samplingSpace === 'document' || stamps.length === 0) {
    const pt: DocumentPoint = { x: px, y: py }
    return sampleResolvedPaintSourceAtPoint(paint, pt)
  }
  const idx = nearestStampIndex(stamps, px, py)
  const stamp = stamps[idx]!
  const dx = px - stamp.position.x
  const dy = py - stamp.position.y
  if (samplingSpace === 'stamp') {
    // Stamp-local: the pattern repeats centered on every dab.
    return sampleResolvedPaintSourceAtPoint(paint, { x: dx, y: dy })
  }
  // 'stroke' — project pixel onto the stamp's tangent for U,
  // perpendicular for V. Add the stamp's cumulative path distance so
  // the pattern phase progresses along the path.
  const tdx = stamp.tangent.dx
  const tdy = stamp.tangent.dy
  const u = stamp.cumulativeStrokeDistance + (dx * tdx + dy * tdy)
  const v = -dx * tdy + dy * tdx
  return sampleResolvedPaintSourceAtPoint(paint, { x: u, y: v })
}

export type ColorCoverageWithPaintSourceInput = {
  readonly cache: StrokeCoverageCache
  readonly paint: ResolvedPaintSource
  readonly samplingSpace: PaintSourceStrokeSamplingSpace
  readonly documentSize: Size
  /**
   * Optional list of tile coordinates to color. When omitted every
   * tile in the coverage cache is colored. Use `cache.drainDirty()`
   * to color only tiles touched by the current `appendInput`.
   */
  readonly tilesToColor?: readonly { readonly tileX: number; readonly tileY: number }[]
  /**
   * Optional resolved constraint. Pixels disallowed by the constraint
   * are written as alpha 0 in the preview tile so the user never sees
   * paint outside a selected region (matching what finalize will
   * commit).
   */
  readonly constraint?: ResolvedRasterConstraint
}

/**
 * Render colored preview tiles for a coverage cache.
 *
 * Two paths:
 *
 *   - **Paint-aware cache** (the engine's PaintSource stroke path):
 *     the rasterizer already colored each pixel inline using the
 *     stamp that won its coverage, and stored the RGBA bytes in the
 *     tile. We just hand those bytes back. This is the parity-stable
 *     path — a previously previewed pixel never recolors when later
 *     stamps land in the same tile, so preview = final under stroke
 *     and stamp sampling spaces.
 *
 *   - **Coverage-only cache** (legacy / external callers): the
 *     rasterizer only stored alpha. We recompute by sampling the
 *     resolved PaintSource per pixel, picking the "currently
 *     nearest" stamp for sampling-space-aware coordinates. This path
 *     is only safe when the full stamp list is final at call time
 *     (e.g. one-shot tests / debug). The engine never uses this for
 *     mid-stroke previews.
 */
export const colorCoverageWithPaintSource = (
  input: ColorCoverageWithPaintSourceInput,
): readonly ColoredStrokeTile[] => {
  const { cache, paint, samplingSpace, documentSize, constraint } = input
  const tileSize = cache.getTileSize()

  // Fast path: paint-aware cache returns the bytes the rasterizer
  // already wrote inline. No re-sample, no nearest-stamp lookup —
  // the per-pixel ownership is locked at rasterize time.
  if (cache.isPaintAware()) {
    const out: ColoredStrokeTile[] = []
    if (input.tilesToColor) {
      for (const t of input.tilesToColor) {
        const stored = cache.getColoredTile(t.tileX, t.tileY)
        if (!stored) continue
        out.push({
          tileX: stored.tileX,
          tileY: stored.tileY,
          tileSize: stored.tileSize,
          pixels: stored.pixels,
        })
      }
      return out
    }
    for (const stored of cache.getColoredTiles()) {
      out.push({
        tileX: stored.tileX,
        tileY: stored.tileY,
        tileSize: stored.tileSize,
        pixels: stored.pixels,
      })
    }
    return out
  }

  // Legacy recompute path (coverage-only cache).
  const stamps = cache.getStampMetadata()
  const tilesIter = input.tilesToColor
    ? input.tilesToColor.map(t => cache.getTile(t.tileX, t.tileY))
    : cache.getTiles()
  const out: ColoredStrokeTile[] = []
  for (const tile of tilesIter) {
    if (!tile) continue
    const pixels = new Uint8Array(tileSize * tileSize * 4)
    const tileOriginX = tile.tileX * tileSize
    const tileOriginY = tile.tileY * tileSize
    // Output tiles follow the engine's y-up convention so they flow
    // straight to writeLayerTile / previewPaintSourceStrokeTiles
    // without an extra flip. Row r of the output buffer corresponds
    // to doc y = tileOriginY + (tileSize - 1 - r).
    for (let r = 0; r < tileSize; r++) {
      const docY = tileOriginY + (tileSize - 1 - r)
      if (docY < 0 || docY >= documentSize.height) continue
      for (let lx = 0; lx < tileSize; lx++) {
        const localIdx = r * tileSize + lx
        const cov = tile.alpha[localIdx] ?? 0
        if (cov === 0) continue
        const docX = tileOriginX + lx
        if (docX < 0 || docX >= documentSize.width) continue
        if (constraint && !isPixelAllowedByConstraint(constraint,
          docY * (constraint.kind === 'mask' ? constraint.width : documentSize.width) + docX)) {
          continue
        }
        const sampled = sampleAtPosition(
          paint, samplingSpace,
          docX + 0.5, docY + 0.5,
          stamps,
        )
        const sampledA = sampled.a
        if (sampledA <= 0) continue
        const a = clamp01((cov / 255) * sampledA)
        if (a <= 0) continue
        const out4 = localIdx * 4
        // Premultiplied bytes — matches the engine's tile byte
        // convention so this output flows through writeLayerTile and
        // the WebGL composite shader (which expects premul) without
        // brightening the preview relative to the final commit.
        pixels[out4]     = toByte(sampled.r * a)
        pixels[out4 + 1] = toByte(sampled.g * a)
        pixels[out4 + 2] = toByte(sampled.b * a)
        pixels[out4 + 3] = toByte(a)
      }
    }
    out.push({
      tileX: tile.tileX,
      tileY: tile.tileY,
      tileSize,
      pixels,
    })
  }
  return out
}

export type CommitPaintSourceStrokeInput = {
  readonly renderer: DrawingRenderer
  readonly layerId: LayerId
  readonly cache: StrokeCoverageCache
  readonly paint: ResolvedPaintSource
  readonly samplingSpace: PaintSourceStrokeSamplingSpace
  readonly documentSize: Size
  readonly constraint: ResolvedRasterConstraint
}

export type CommitPaintSourceStrokeResult = {
  readonly undoPayload: HistoryPayload
  readonly redoPayload: HistoryPayload
  readonly approxBytes: number
  readonly noOp: boolean
}

const tilesEqualBytes = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/**
 * Tile-local finalize: for every coverage-touched tile, read BEFORE
 * pixels from the layer, source-over the colored preview pixels (re-
 * sampled from the same coverage + PaintSource), and write the
 * result back. Compares AFTER vs BEFORE byte-for-byte to detect a
 * fully-clipped no-op so the engine can skip recording an empty
 * history entry.
 *
 * Preview and final share the same colored tile data, so what the
 * user saw mid-stroke is exactly what lands in the layer. No second
 * compute pass; no full-document layer read; no full-document
 * stroke buffer.
 */
export const commitPaintSourceStrokeTiles = (
  input: CommitPaintSourceStrokeInput,
): CommitPaintSourceStrokeResult => {
  const { renderer, layerId, cache, paint, samplingSpace, documentSize, constraint } = input
  const colored = colorCoverageWithPaintSource({
    cache, paint, samplingSpace, documentSize,
    constraint,
  })
  const undoTiles: { tileX: number; tileY: number; tileSize: number; pixels: Uint8Array }[] = []
  const redoTiles: { tileX: number; tileY: number; tileSize: number; pixels: Uint8Array }[] = []
  let approxBytes = 0
  let anyDifferent = false
  for (const ct of colored) {
    const before = renderer.readLayerTile(layerId, ct.tileX, ct.tileY, ct.tileSize)
    const after = new Uint8Array(before.length)
    after.set(before)
    const tileSize = ct.tileSize
    // Tiles use the engine's y-up byte convention — buffer row 0 is the
    // doc tile's bottom row. Map the buffer row r back to doc y so the
    // constraint check lines up against the doc-y-down constraint mask.
    for (let r = 0; r < tileSize; r++) {
      const docY = ct.tileY * tileSize + (tileSize - 1 - r)
      if (docY < 0 || docY >= documentSize.height) continue
      for (let lx = 0; lx < tileSize; lx++) {
        const docX = ct.tileX * tileSize + lx
        if (docX < 0 || docX >= documentSize.width) continue
        const idx = (r * tileSize + lx) * 4
        const sa = ct.pixels[idx + 3] ?? 0
        if (sa === 0) continue
        // Constraint already applied during coloring, but keep a
        // belt-and-braces guard so a renderer mock that mutates
        // tiles can never write outside the mask.
        if (constraint.kind === 'mask') {
          const allow = isPixelAllowedByConstraint(constraint,
            docY * constraint.width + docX)
          if (!allow) continue
        }
        const sr = ct.pixels[idx]     ?? 0
        const sg = ct.pixels[idx + 1] ?? 0
        const sb = ct.pixels[idx + 2] ?? 0
        const dr = after[idx]     ?? 0
        const dg = after[idx + 1] ?? 0
        const db = after[idx + 2] ?? 0
        const da = after[idx + 3] ?? 0
        // Premultiplied source-over: both `ct.pixels` and `after`
        // are already (color·alpha, alpha). Layer textures carry
        // premul bytes per the engine convention, and the colorize
        // step writes premul too — so the blend below matches what
        // the WebGL composite shader does on screen, and preview is
        // byte-identical to the final commit.
        //
        //   out.rgb = src.rgb + dst.rgb * (1 - src.a)
        //   out.a   = src.a + dst.a * (1 - src.a)
        const inv = (255 - sa) / 255
        const outR = sr + dr * inv
        const outG = sg + dg * inv
        const outB = sb + db * inv
        const outA = sa + da * inv
        after[idx]     = outR < 0 ? 0 : outR > 255 ? 255 : Math.round(outR)
        after[idx + 1] = outG < 0 ? 0 : outG > 255 ? 255 : Math.round(outG)
        after[idx + 2] = outB < 0 ? 0 : outB > 255 ? 255 : Math.round(outB)
        after[idx + 3] = outA < 0 ? 0 : outA > 255 ? 255 : Math.round(outA)
      }
    }
    if (!tilesEqualBytes(before, after)) {
      anyDifferent = true
      undoTiles.push({
        tileX: ct.tileX, tileY: ct.tileY, tileSize: ct.tileSize,
        pixels: before,
      })
      redoTiles.push({
        tileX: ct.tileX, tileY: ct.tileY, tileSize: ct.tileSize,
        pixels: after,
      })
      renderer.writeLayerTile(layerId, ct.tileX, ct.tileY, ct.tileSize, after)
      approxBytes += before.byteLength + after.byteLength
    }
  }
  return {
    undoPayload: {
      kind: 'paint_raster_tile_delta',
      data: { layerId, tiles: undoTiles },
    },
    redoPayload: {
      kind: 'paint_raster_tile_delta',
      data: { layerId, tiles: redoTiles },
    },
    approxBytes,
    noOp: !anyDifferent,
  }
}
