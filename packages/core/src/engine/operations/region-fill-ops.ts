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
import { DEFAULT_FILL_LABEL } from '../../types/fill.js'
import type { RegionMapAsset, RegionMapId, RegionId } from '../../types/region-map.js'
import type { RegionMapRegistry } from '../../regions/region-map-registry.js'
import type { PaintRasterTileDelta, HistoryPayload } from '../../types/history.js'
import type { DocumentPoint, Rect } from '../../types/primitives.js'
import { ok, err } from '../../util/result.js'
import { findLayer } from '../../document/layer-lookup.js'
import {
  TILE_SIZE, tilesForRect,
} from '../../history/payloads/paint-raster-tile-delta.js'
import { colorRGBAToBytes } from './fill-algorithm.js'
import { getRegionIdAtPointInMap } from '../../regions/region-map-evaluator.js'

export type RegionFillOpsContext = {
  store: SnapshotStore | null
  renderer: DrawingRenderer
  history: HistoryStore
  sessions: StrokeSessionManager
  stateMachine: EngineStateMachine
  regionMaps: RegionMapRegistry
  emitChanged: () => void
  emitHistoryChanged: () => void
  scheduleRender: () => void
}

export type FillRegionInput = {
  readonly layerId?: LayerId
  readonly regionMapId: RegionMapId
  readonly regionId: RegionId
  readonly paint: PaintSource
  readonly label?: string
}

export type FillRegionAtPointInput = {
  readonly layerId?: LayerId
  readonly regionMapId: RegionMapId
  readonly point: DocumentPoint
  readonly paint: PaintSource
  readonly label?: string
}

/**
 * Read every persistent tile of the layer into a doc-sized RGBA8 buffer
 * and a `tileBefore` map keyed by `tileX:tileY`. The renderer returns
 * tile pixels in OpenGL FBO (y-up) row order; doc-space is y-down, so
 * each tile row is reflected vertically as it's spliced in. The raw
 * FBO-order bytes are kept in `tileBefore` so we can write them back
 * through the renderer at undo time without a second flip.
 */
const readLayerToBuffer = (
  renderer: DrawingRenderer,
  layerId: LayerId,
  width: number, height: number,
): { buffer: Uint8Array; tileBefore: Map<string, Uint8Array> } => {
  const buffer = new Uint8Array(width * height * 4)
  const tileBefore = new Map<string, Uint8Array>()
  const allTiles = tilesForRect(
    { x: 0, y: 0, width, height },
    { width, height },
    TILE_SIZE,
  )
  for (const t of allTiles) {
    const tilePixels = renderer.readLayerTile(layerId, t.tileX, t.tileY, TILE_SIZE)
    tileBefore.set(`${t.tileX}:${t.tileY}`, tilePixels)
    const baseX = t.tileX * TILE_SIZE
    const baseY = t.tileY * TILE_SIZE
    const copyW = Math.min(TILE_SIZE, width - baseX)
    const copyH = Math.min(TILE_SIZE, height - baseY)
    if (copyW <= 0 || copyH <= 0) continue
    for (let r = 0; r < copyH; r++) {
      const fboRow = TILE_SIZE - 1 - r
      const srcStart = fboRow * TILE_SIZE * 4
      const srcEnd = srcStart + copyW * 4
      const dstStart = ((baseY + r) * width + baseX) * 4
      buffer.set(tilePixels.subarray(srcStart, srcEnd), dstStart)
    }
  }
  return { buffer, tileBefore }
}

const extractTileFromBuffer = (
  buffer: Uint8Array, width: number, height: number,
  tileX: number, tileY: number,
): Uint8Array => {
  const out = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
  const baseX = tileX * TILE_SIZE
  const baseY = tileY * TILE_SIZE
  const copyW = Math.min(TILE_SIZE, width - baseX)
  const copyH = Math.min(TILE_SIZE, height - baseY)
  if (copyW <= 0 || copyH <= 0) return out
  for (let r = 0; r < copyH; r++) {
    const fboRow = TILE_SIZE - 1 - r
    const srcStart = ((baseY + r) * width + baseX) * 4
    const srcEnd = srcStart + copyW * 4
    const dstStart = fboRow * TILE_SIZE * 4
    out.set(buffer.subarray(srcStart, srcEnd), dstStart)
  }
  return out
}

const tileDeltaBytesFromTiles = (
  tiles: ReadonlyArray<{ pixels: Uint8Array }>,
): number => tiles.reduce((sum, t) => sum + t.pixels.byteLength, 0)

export type FillRegionPixelsResult = {
  readonly changedPixelCount: number
  readonly bounds: Rect | null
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
 */
export const fillRegionPixels = (input: {
  readonly working: Uint8Array
  readonly width: number
  readonly height: number
  readonly regionData: Uint8Array | Uint16Array
  readonly regionId: RegionId
  readonly replacement: { r: number; g: number; b: number; a: number }
}): FillRegionPixelsResult => {
  const { working, width, height, regionData, regionId, replacement } = input
  const total = width * height
  let changed = 0
  let minX = width, minY = height, maxX = -1, maxY = -1
  const r = replacement.r, g = replacement.g, b = replacement.b, a = replacement.a
  for (let i = 0; i < total; i++) {
    if (regionData[i] !== regionId) continue
    const px = i * 4
    if (working[px] === r && working[px + 1] === g &&
        working[px + 2] === b && working[px + 3] === a) {
      continue
    }
    working[px] = r
    working[px + 1] = g
    working[px + 2] = b
    working[px + 3] = a
    changed++
    const x = i % width
    const y = (i - x) / width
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
  layerIdOpt: LayerId | undefined,
): EngineResult<{
  readonly layerId: LayerId
  readonly width: number
  readonly height: number
}> => {
  const allowed = ctx.stateMachine.assertOpAllowed('fillAtPoint')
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
  if (!input.paint || input.paint.kind !== 'solid') {
    return err('invalid_argument', 'only solid PaintSource is supported in v1')
  }
  const validated = validateRegionFillCommon(ctx, input.layerId)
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
    paint: input.paint,
    label: input.label ?? DEFAULT_FILL_LABEL,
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
  if (!input.paint || input.paint.kind !== 'solid') {
    return err('invalid_argument', 'only solid PaintSource is supported in v1')
  }
  const validated = validateRegionFillCommon(ctx, input.layerId)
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
    paint: input.paint,
    label: input.label ?? DEFAULT_FILL_LABEL,
  })
}

const commitRegionFill = (params: {
  readonly ctx: RegionFillOpsContext
  readonly targetLayerId: LayerId
  readonly width: number
  readonly height: number
  readonly map: RegionMapAsset
  readonly regionId: RegionId
  readonly paint: PaintSource
  readonly label: string
}): EngineResult<FillOperationResult> => {
  const { ctx, targetLayerId, width, height, map, regionId, paint, label } = params
  if (paint.kind !== 'solid') {
    return err('invalid_argument', 'only solid PaintSource is supported in v1')
  }

  const replacement = colorRGBAToBytes(paint.color)
  const { buffer, tileBefore } = readLayerToBuffer(
    ctx.renderer, targetLayerId, width, height,
  )
  const working = new Uint8Array(buffer)
  const algoResult = fillRegionPixels({
    working,
    width, height,
    regionData: map.data,
    regionId,
    replacement,
  })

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
    const afterPixels = extractTileFromBuffer(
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

