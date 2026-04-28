import type { LayerId } from '../../types/ids.js'
import type { EngineResult } from '../../types/result.js'
import type { DrawingRenderer } from '../../types/renderer.js'
import type { SnapshotStore } from '../../document/snapshot-store.js'
import type { HistoryStore } from '../../history/store.js'
import type { StrokeSessionManager } from '../../stroke/session.js'
import type { EngineStateMachine } from '../state-machine.js'
import type {
  FillOperationResult, PaintSource,
} from '../../types/fill.js'
import { DEFAULT_FILL_LABEL, DEFAULT_MAX_FILL_PIXELS } from '../../types/fill.js'
import type { RegionMapAsset, RegionMapId, RegionId } from '../../types/region-map.js'
import type { RegionMapRegistry } from '../../regions/region-map-registry.js'
import type { PaintImageRegistry } from '../../paint/paint-image-registry.js'
import type { PaintRasterTileDelta, HistoryPayload } from '../../types/history.js'
import type { DocumentPoint, Rect } from '../../types/primitives.js'
import { ok, err } from '../../util/result.js'
import { findLayer } from '../../document/layer-lookup.js'
import {
  TILE_SIZE, tilesForRect,
} from '../../history/payloads/paint-raster-tile-delta.js'
import { colorRGBAToBytes } from './fill-algorithm.js'
import {
  resolvePaintSource, sampleResolvedPaintSourceAtPoint, sampledColorToBytes,
} from './paint-source.js'
import type { ResolvedPaintSource } from './paint-source.js'
import {
  extractTileFromDocumentBuffer, readLayerToDocumentBuffer,
  tileDeltaBytesFromTiles,
} from './raster-tile-buffer.js'
import { getRegionIdAtPointInMap } from '../../regions/region-map-evaluator.js'

export type RegionFillOpsContext = {
  store: SnapshotStore | null
  renderer: DrawingRenderer
  history: HistoryStore
  sessions: StrokeSessionManager
  stateMachine: EngineStateMachine
  regionMaps: RegionMapRegistry
  paintImages: PaintImageRegistry
  emitChanged: () => void
  emitHistoryChanged: () => void
  scheduleRender: () => void
}

/**
 * Optional caller-tunable knobs for region fill. Deliberately a strict
 * subset of {@link FillTuning}: tolerance / connectivity / gap-closing /
 * edge-expansion / speckle-cleanup do not apply to a deterministic
 * region fill, so they are not exposed.
 */
export type RegionFillOptions = {
  /**
   * Hard upper bound on changed pixel count. Defaults to
   * {@link DEFAULT_MAX_FILL_PIXELS}. Exceeding the budget returns
   * `budget_exceeded` with no partial commit. A non-finite or negative
   * value is rejected at the public boundary.
   */
  readonly maxPixels?: number
}

export type FillRegionInput = RegionFillOptions & {
  readonly layerId?: LayerId
  readonly regionMapId: RegionMapId
  readonly regionId: RegionId
  readonly paint: PaintSource
  readonly label?: string
}

export type FillRegionAtPointInput = RegionFillOptions & {
  readonly layerId?: LayerId
  readonly regionMapId: RegionMapId
  readonly point: DocumentPoint
  readonly paint: PaintSource
  readonly label?: string
}

const validateMaxPixels = (
  value: number | undefined,
): EngineResult<number> => {
  if (value !== undefined &&
      (!Number.isFinite(value) || value < 0)) {
    return err('invalid_argument',
      `maxPixels must be a finite non-negative number (got ${value})`)
  }
  return ok(Math.floor(value ?? DEFAULT_MAX_FILL_PIXELS))
}

export type FillRegionPixelsResult = {
  readonly changedPixelCount: number
  readonly bounds: Rect | null
  /** Set when the linear pass aborted because it would have crossed `maxPixels`. */
  readonly budgetExceeded?: boolean
}

/**
 * Pure region-fill primitive. Walks every pixel of `working` and rewrites
 * it to `replacement` whenever the corresponding region map cell equals
 * `regionId`. Skips pixels that are already byte-identical to the
 * replacement so the result distinguishes "intentional fill that didn't
 * change anything" from "no matching pixels".
 *
 * Deterministic: no traversal, no flood, no tolerance — every region
 * pixel is rewritten in a single linear pass.
 *
 * Budget: if more than `maxPixels` pixels would change, the pass aborts
 * and returns `budgetExceeded: true`. The caller is responsible for
 * discarding `working` (we mutate in place; partial bytes will be
 * present). Mirrors {@link runScanlineFill}'s caller contract.
 */
export const fillRegionPixels = (input: {
  readonly working: Uint8Array
  readonly width: number
  readonly height: number
  readonly regionData: Uint8Array | Uint16Array
  readonly regionId: RegionId
  readonly replacement: { r: number; g: number; b: number; a: number }
  /**
   * Optional per-pixel paint sampler. When supplied, every region pixel
   * receives `paintSampler(x, y)` instead of the constant `replacement`.
   * Used by gradient PaintSources. Solid fills omit it for the fast
   * constant-color + identity-skip path.
   */
  readonly paintSampler?: (x: number, y: number) => { r: number; g: number; b: number; a: number }
  readonly maxPixels: number
}): FillRegionPixelsResult => {
  const { working, width, height, regionData, regionId, replacement, maxPixels } = input
  const paintSampler = input.paintSampler ?? null
  // Belt-and-braces: NaN / negative would silently disable the budget
  // check below. Fail-closed at zero. Public API also validates — this
  // is for direct algorithm callers in tests.
  const cap = Number.isFinite(maxPixels)
    ? Math.max(0, Math.floor(maxPixels))
    : 0
  const total = width * height
  let changed = 0
  let minX = width, minY = height, maxX = -1, maxY = -1
  const r = replacement.r, g = replacement.g, b = replacement.b, a = replacement.a
  for (let i = 0; i < total; i++) {
    if (regionData[i] !== regionId) continue
    const px = i * 4
    let nr = r, ng = g, nb = b, na = a
    const x = i % width
    const y = (i - x) / width
    if (paintSampler !== null) {
      const c = paintSampler(x, y)
      nr = c.r; ng = c.g; nb = c.b; na = c.a
    }
    // Identity-skip applies to BOTH paths — for solids it's the
    // existing fast no-op; for gradients it suppresses no-op history
    // when the sampled bytes already match (e.g. user re-applies the
    // same gradient to the same region twice). Cost is one byte
    // compare per region pixel either way.
    if (working[px] === nr && working[px + 1] === ng
        && working[px + 2] === nb && working[px + 3] === na) {
      continue
    }
    if (changed >= cap) {
      return { changedPixelCount: 0, bounds: null, budgetExceeded: true }
    }
    working[px] = nr
    working[px + 1] = ng
    working[px + 2] = nb
    working[px + 3] = na
    changed++
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  if (changed === 0) {
    return { changedPixelCount: 0, bounds: null }
  }
  const bounds: Rect = {
    x: minX, y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  }
  return { changedPixelCount: changed, bounds }
}

const validateRegionFillCommon = (
  ctx: RegionFillOpsContext,
  opName: 'fillRegion' | 'fillRegionAtPoint',
  layerIdOpt: LayerId | undefined,
): EngineResult<{
  readonly layerId: LayerId
  readonly width: number
  readonly height: number
}> => {
  const allowed = ctx.stateMachine.assertOpAllowed(opName)
  if (!allowed.ok) return allowed
  if (ctx.sessions.hasActive()) {
    return err('blocked', 'Cannot region fill while a stroke is active')
  }
  if (!ctx.store) return err('invalid_state', 'no document open')
  const snapshot = ctx.store.getSnapshot()
  const targetLayerId: LayerId | null = layerIdOpt ?? snapshot.activeLayerId ?? null
  if (!targetLayerId) {
    return err('missing_target', 'no target layer (no active layer set)')
  }
  const layer = findLayer(snapshot, targetLayerId)
  if (!layer) return err('missing_target', `layer ${targetLayerId} not found`)
  if (layer.locked) return err('blocked', `layer ${targetLayerId} is locked`)
  if (layer.kind !== 'paint_raster' && layer.kind !== 'material_raster') {
    return err('invalid_argument',
      `layer ${targetLayerId} is not a raster-editable layer (kind: ${layer.kind})`)
  }
  return ok({
    layerId: targetLayerId,
    width: snapshot.size.width,
    height: snapshot.size.height,
  })
}

export const fillRegionOp = (
  ctx: RegionFillOpsContext,
  input: FillRegionInput,
): EngineResult<FillOperationResult> => {
  if (!input || typeof input !== 'object') {
    return err('invalid_argument', 'fillRegion input is required')
  }
  if (typeof input.regionMapId !== 'string' || input.regionMapId.length === 0) {
    return err('invalid_argument', 'fillRegion regionMapId must be a non-empty string')
  }
  if (!Number.isFinite(input.regionId) ||
      Math.floor(input.regionId) !== input.regionId ||
      input.regionId <= 0) {
    return err('invalid_argument',
      `fillRegion regionId must be a positive integer (got ${input.regionId})`)
  }
  const paintResolved = resolvePaintSource(input.paint, {
    paintImages: ctx.paintImages,
  })
  if (!paintResolved.ok) return paintResolved
  const maxPixelsResult = validateMaxPixels(input.maxPixels)
  if (!maxPixelsResult.ok) return maxPixelsResult
  const validated = validateRegionFillCommon(ctx, 'fillRegion', input.layerId)
  if (!validated.ok) return validated
  const { layerId: targetLayerId, width, height } = validated.value

  const map = ctx.regionMaps.get(input.regionMapId)
  if (!map) {
    return err('missing_target',
      `region map '${input.regionMapId}' not registered`)
  }
  if (map.width !== width || map.height !== height) {
    return err('invalid_argument',
      `region map '${input.regionMapId}' size ${map.width}x${map.height} ` +
      `does not match document ${width}x${height}`)
  }
  if (!map.regionIds.includes(input.regionId)) {
    // Region id is not present in the map — nothing to do, no history.
    return ok({ changedPixelCount: 0, bounds: null, skippedReason: 'missing_region' })
  }

  return commitRegionFill({
    ctx,
    targetLayerId, width, height,
    map, regionId: input.regionId,
    paint: paintResolved.value,
    label: input.label ?? DEFAULT_FILL_LABEL,
    maxPixels: maxPixelsResult.value,
  })
}

export const fillRegionAtPointOp = (
  ctx: RegionFillOpsContext,
  input: FillRegionAtPointInput,
): EngineResult<FillOperationResult> => {
  if (!input || typeof input !== 'object') {
    return err('invalid_argument', 'fillRegionAtPoint input is required')
  }
  if (typeof input.regionMapId !== 'string' || input.regionMapId.length === 0) {
    return err('invalid_argument',
      'fillRegionAtPoint regionMapId must be a non-empty string')
  }
  if (!input.point ||
      !Number.isFinite(input.point.x) || !Number.isFinite(input.point.y)) {
    return err('invalid_argument', 'fillRegionAtPoint point must have finite x/y')
  }
  const paintResolved = resolvePaintSource(input.paint, {
    paintImages: ctx.paintImages,
  })
  if (!paintResolved.ok) return paintResolved
  const maxPixelsResult = validateMaxPixels(input.maxPixels)
  if (!maxPixelsResult.ok) return maxPixelsResult
  const validated = validateRegionFillCommon(ctx, 'fillRegionAtPoint', input.layerId)
  if (!validated.ok) return validated
  const { layerId: targetLayerId, width, height } = validated.value

  const map = ctx.regionMaps.get(input.regionMapId)
  if (!map) {
    return err('missing_target',
      `region map '${input.regionMapId}' not registered`)
  }
  if (map.width !== width || map.height !== height) {
    return err('invalid_argument',
      `region map '${input.regionMapId}' size ${map.width}x${map.height} ` +
      `does not match document ${width}x${height}`)
  }
  const hit = getRegionIdAtPointInMap(map, input.point)
  if (!hit.ok) return hit
  const regionId = hit.value
  if (regionId <= 0) {
    return ok({ changedPixelCount: 0, bounds: null, skippedReason: 'no_region' })
  }
  return commitRegionFill({
    ctx,
    targetLayerId, width, height,
    map, regionId,
    paint: paintResolved.value,
    label: input.label ?? DEFAULT_FILL_LABEL,
    maxPixels: maxPixelsResult.value,
  })
}

const commitRegionFill = (params: {
  readonly ctx: RegionFillOpsContext
  readonly targetLayerId: LayerId
  readonly width: number
  readonly height: number
  readonly map: RegionMapAsset
  readonly regionId: RegionId
  readonly paint: ResolvedPaintSource
  readonly label: string
  readonly maxPixels: number
}): EngineResult<FillOperationResult> => {
  const { ctx, targetLayerId, width, height, map, regionId, paint, label, maxPixels } = params

  // Solid path: cache the byte color once and skip per-pixel sampling.
  // Gradient path: install a per-pixel sampler against the resolved
  // (validated, sorted) paint source. The replacement bytes are the
  // sampled color at the document origin in the gradient case — a
  // representative value for the algorithm's identity-skip heuristic.
  const replacement = paint.kind === 'solid'
    ? colorRGBAToBytes(paint.color)
    : sampledColorToBytes(
        sampleResolvedPaintSourceAtPoint(paint, { x: 0.5, y: 0.5 }),
      )
  const paintSampler = paint.kind === 'solid'
    ? undefined
    : (x: number, y: number) => sampledColorToBytes(
        sampleResolvedPaintSourceAtPoint(paint, { x: x + 0.5, y: y + 0.5 }),
      )

  const { buffer, tileBefore } = readLayerToDocumentBuffer(
    ctx.renderer, targetLayerId, width, height,
  )
  const working = new Uint8Array(buffer)
  const algoResult = fillRegionPixels({
    working,
    width, height,
    regionData: map.data,
    regionId,
    replacement,
    ...(paintSampler !== undefined ? { paintSampler } : {}),
    maxPixels,
  })

  if (algoResult.budgetExceeded) {
    // Discard the working copy without touching the renderer or
    // history — partial commits are not allowed.
    return err('budget_exceeded',
      `fillRegion would exceed maxPixels=${maxPixels}`)
  }
  if (algoResult.changedPixelCount === 0) {
    // Region exists in the map but every matching pixel already has the
    // replacement byte — legitimate no-op, no history.
    const result: FillOperationResult = {
      changedPixelCount: 0,
      bounds: null,
      skippedReason: 'replacement_matches_target',
    }
    return ok(result)
  }

  const dirty = algoResult.bounds!
  const affectedTiles = tilesForRect(dirty, { width, height }, TILE_SIZE)
  const beforeTiles: PaintRasterTileDelta['tiles'][number][] = []
  const afterTiles: PaintRasterTileDelta['tiles'][number][] = []
  for (const t of affectedTiles) {
    const beforePixels = tileBefore.get(`${t.tileX}:${t.tileY}`)
      ?? new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
    const afterPixels = extractTileFromDocumentBuffer(
      working, width, height, t.tileX, t.tileY,
    )
    beforeTiles.push({
      tileX: t.tileX, tileY: t.tileY, tileSize: TILE_SIZE,
      pixels: beforePixels,
    })
    afterTiles.push({
      tileX: t.tileX, tileY: t.tileY, tileSize: TILE_SIZE,
      pixels: afterPixels,
    })
    ctx.renderer.writeLayerTile(
      targetLayerId, t.tileX, t.tileY, TILE_SIZE, afterPixels,
    )
  }

  const undoPayload: HistoryPayload = {
    kind: 'paint_raster_tile_delta',
    data: { layerId: targetLayerId, tiles: beforeTiles },
  }
  const redoPayload: HistoryPayload = {
    kind: 'paint_raster_tile_delta',
    data: { layerId: targetLayerId, tiles: afterTiles },
  }
  const approxBytes =
    tileDeltaBytesFromTiles(beforeTiles) +
    tileDeltaBytesFromTiles(afterTiles)
  ctx.history.record({
    kind: 'fill_pixels',
    affectedLayerIds: [targetLayerId],
    undoPayload, redoPayload,
    approxBytes,
    metadata: { label, regionMapId: map.id, regionId },
  })

  ctx.emitChanged()
  ctx.emitHistoryChanged()
  ctx.scheduleRender()

  const opResult: FillOperationResult = {
    changedPixelCount: algoResult.changedPixelCount,
    bounds: dirty,
  }
  return ok(opResult)
}

