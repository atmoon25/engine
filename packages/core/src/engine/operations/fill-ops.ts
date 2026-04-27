import type { LayerId } from '../../types/ids.js'
import type { EngineResult } from '../../types/result.js'
import type { DrawingRenderer } from '../../types/renderer.js'
import type { SnapshotStore } from '../../document/snapshot-store.js'
import type { HistoryStore } from '../../history/store.js'
import type { StrokeSessionManager } from '../../stroke/session.js'
import type { EngineStateMachine } from '../state-machine.js'
import type {
  FillAtPointInput, FillOperationResult, FillSkippedReason, FillConstraint,
} from '../../types/fill.js'
import {
  DEFAULT_FILL_CONNECTIVITY, DEFAULT_FILL_LABEL,
  DEFAULT_FILL_TOLERANCE, DEFAULT_MAX_FILL_PIXELS,
  MAX_EDGE_EXPAND_PASSES, MAX_LINE_GAP_CLOSE_PASSES,
  MAX_SPECKLE_FILL_PASSES,
} from '../../types/fill.js'
import type { RasterConstraint } from '../../types/constraint.js'
import type { MaskAssetRegistry } from '../../constraints/mask-asset-registry.js'
import type { RegionMapRegistry } from '../../regions/region-map-registry.js'
import { resolveRasterConstraint } from '../../constraints/constraint-resolver.js'
import type { PaintRasterTileDelta, HistoryPayload } from '../../types/history.js'
import type { Rect } from '../../types/primitives.js'
import { ok, err } from '../../util/result.js'
import { findLayer } from '../../document/layer-lookup.js'
import {
  TILE_SIZE, tilesForRect,
} from '../../history/payloads/paint-raster-tile-delta.js'
import {
  colorRGBAToBytes, computeLineGapMask, runScanlineFill,
} from './fill-algorithm.js'

/**
 * Clamp a host-supplied pass count to [0, max]. Negative / NaN /
 * undefined collapse to 0; absurdly high values silently clamp at
 * `max` so a misbehaving caller can't ask for `passes: 9999` and
 * walk the document N×9999 times.
 */
const clampPasses = (value: number | undefined, max: number): number => {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return 0
  const n = Math.floor(value)
  return n > max ? max : n
}

export type FillOpsContext = {
  store: SnapshotStore | null
  renderer: DrawingRenderer
  history: HistoryStore
  sessions: StrokeSessionManager
  stateMachine: EngineStateMachine
  maskAssets: MaskAssetRegistry
  regionMaps: RegionMapRegistry
  emitChanged: () => void
  emitHistoryChanged: () => void
  scheduleRender: () => void
}

/**
 * Translate the legacy `alpha-mask` / `binary-mask` fill constraint
 * shapes into the unified {@link RasterConstraint} `mask-inline` form
 * so the shared resolver runs the same code path for every caller.
 *
 * Returns the input untouched when it's already a RasterConstraint
 * variant — in particular, `none`, `mask-inline`, `mask-ref`, and
 * `alpha-lock` pass straight through.
 */
const normalizeFillConstraint = (
  constraint: FillConstraint | undefined,
): RasterConstraint | undefined => {
  if (!constraint) return undefined
  if (constraint.kind === 'alpha-mask' && 'alpha' in constraint) {
    return {
      kind: 'mask-inline',
      source: {
        kind: 'alpha-mask',
        width: constraint.width,
        height: constraint.height,
        alpha: constraint.alpha,
        ...(constraint.threshold !== undefined ? { threshold: constraint.threshold } : {}),
      },
      mode: 'inside',
    }
  }
  if (constraint.kind === 'binary-mask' && 'data' in constraint) {
    return {
      kind: 'mask-inline',
      source: {
        kind: 'binary-mask',
        width: constraint.width,
        height: constraint.height,
        data: constraint.data,
      },
      mode: 'inside',
    }
  }
  return constraint as RasterConstraint
}

const SKIPPED_NOOP: ReadonlySet<FillSkippedReason> = new Set([
  'replacement_matches_target',
  'no_matching_pixels',
  'outside_bounds',
  'blocked_by_constraint',
])

/**
 * Build the document-sized RGBA8 buffer by reading the layer's persistent
 * tiles. The renderer returns each tile in OpenGL **y-up** (FBO) order —
 * row 0 of the tile buffer is the BOTTOM row of the tile in document
 * space, row N-1 is the TOP. The fill algorithm operates in document
 * (y-down) space, so each tile row is reflected vertically as it is
 * spliced into the doc buffer. Out-of-document bytes (when tile size
 * exceeds the doc edge) stay zero.
 *
 * The raw FBO-order tile bytes are kept in `tileBefore` so the history
 * undo payload can write them straight back through the renderer without
 * a second flip.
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
      // FBO orientation: row 0 of tilePixels is the bottom row of the
      // doc tile. Map doc-y row `r` (top-down) to its FBO sibling.
      const fboRow = TILE_SIZE - 1 - r
      const srcStart = fboRow * TILE_SIZE * 4
      const srcEnd = srcStart + copyW * 4
      const dstStart = ((baseY + r) * width + baseX) * 4
      buffer.set(tilePixels.subarray(srcStart, srcEnd), dstStart)
    }
  }
  return { buffer, tileBefore }
}

/**
 * Extract a tile-sized RGBA8 buffer from the doc-sized buffer at the given
 * tile coordinates, converting back to the renderer's FBO (y-up) format.
 * Out-of-doc bytes stay zero — the renderer's tile-write path ignores them.
 */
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

export const fillAtPointOp = (
  ctx: FillOpsContext,
  input: FillAtPointInput,
): EngineResult<FillOperationResult> => {
  const allowed = ctx.stateMachine.assertOpAllowed('fillAtPoint')
  if (!allowed.ok) return allowed
  if (ctx.sessions.hasActive()) {
    return err('blocked', 'Cannot bucket fill while a stroke is active')
  }
  if (!ctx.store) return err('invalid_state', 'no document open')
  const snapshot = ctx.store.getSnapshot()

  if (!input || typeof input !== 'object') {
    return err('invalid_argument', 'fill input is required')
  }
  if (!input.point ||
      !Number.isFinite(input.point.x) || !Number.isFinite(input.point.y)) {
    return err('invalid_argument', 'fill point must have finite x/y')
  }
  if (!input.paint || input.paint.kind !== 'solid') {
    return err('invalid_argument', 'only solid PaintSource is supported in v1')
  }

  const targetLayerId: LayerId | null =
    input.layerId ?? snapshot.activeLayerId ?? null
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

  const { width, height } = snapshot.size
  // Unified constraint resolution: legacy `alpha-mask` / `binary-mask`
  // shapes get mapped to `mask-inline`; everything goes through the
  // shared resolver so there is one validate-and-copy path. After this
  // point the fill algorithm sees a ResolvedRasterConstraint that the
  // host can no longer mutate.
  const normalizedConstraint = normalizeFillConstraint(input.constraint)
  const resolved = resolveRasterConstraint({
    ...(normalizedConstraint !== undefined ? { constraint: normalizedConstraint } : {}),
    documentWidth: width,
    documentHeight: height,
    targetLayerId,
    maskRegistry: ctx.maskAssets,
    regionMapRegistry: ctx.regionMaps,
  })
  if (!resolved.ok) return resolved
  const constraint = resolved.value

  const tolerance = input.tolerance ?? DEFAULT_FILL_TOLERANCE
  const connectivity = input.connectivity ?? DEFAULT_FILL_CONNECTIVITY
  // Reject NaN / Infinity / negative explicitly. Without this, a host
  // UI that parses an empty / malformed user input field as NaN would
  // sail straight through `??` (NaN is not nullish) and silently
  // disable the budget guard inside the algorithm.
  if (input.maxPixels !== undefined &&
      (!Number.isFinite(input.maxPixels) || input.maxPixels < 0)) {
    return err('invalid_argument',
      `maxPixels must be a finite non-negative number (got ${input.maxPixels})`)
  }
  const maxPixels = Math.floor(input.maxPixels ?? DEFAULT_MAX_FILL_PIXELS)
  const label = input.label ?? DEFAULT_FILL_LABEL
  const replacement = colorRGBAToBytes(input.paint.color)

  // Read the layer up-front into a doc-sized RGBA8 buffer. Tiles also
  // come back as the BEFORE snapshot for history.
  const { buffer, tileBefore } = readLayerToBuffer(
    ctx.renderer, targetLayerId, width, height,
  )

  // Run fill on a working copy. The engine never partially commits — if
  // `maxPixels` is exceeded we discard the working copy without writing.
  const working = new Uint8Array(buffer)

  // Optional pre-pass: identify bright pixels surrounded by dark
  // (line) neighbors and lock them off, so fill cannot consume the
  // sub-pixel gaps a sketchy / pencil brush leaves inside its strokes.
  const gapClosing = input.gapClosing
  const lineGapPasses = clampPasses(gapClosing?.passes, MAX_LINE_GAP_CLOSE_PASSES)
  const lockedPixels = lineGapPasses > 0
    ? computeLineGapMask(buffer, width, height, {
        passes: lineGapPasses,
        ...(gapClosing?.darkThreshold !== undefined
          ? { darkThreshold: gapClosing.darkThreshold } : {}),
        ...(gapClosing?.darkNeighbors !== undefined
          ? { darkNeighborCount: gapClosing.darkNeighbors } : {}),
      })
    : null

  const edgeExpansion = input.edgeExpansion
  const speckleCleanup = input.speckleCleanup
  const edgeExpandPasses = clampPasses(edgeExpansion?.passes, MAX_EDGE_EXPAND_PASSES)
  const speckleFillPasses = clampPasses(speckleCleanup?.passes, MAX_SPECKLE_FILL_PASSES)

  const algoResult = runScanlineFill({
    pixels: working,
    width, height,
    startX: input.point.x,
    startY: input.point.y,
    replacement,
    tolerance,
    connectivity,
    constraint,
    maxPixels,
    edgeExpand: edgeExpandPasses,
    ...(edgeExpansion?.tolerance !== undefined
      ? { edgeExpandTolerance: edgeExpansion.tolerance } : {}),
    ...(lockedPixels !== null ? { lockedPixels } : {}),
    speckleFill: speckleFillPasses,
    ...(speckleCleanup?.tolerance !== undefined
      ? { speckleFillTolerance: speckleCleanup.tolerance } : {}),
    ...(speckleCleanup?.filledNeighbors !== undefined
      ? { speckleFillNeighbors: speckleCleanup.filledNeighbors } : {}),
  })

  if (algoResult.changedPixelCount === 0) {
    const skipped = algoResult.skippedReason
    if (skipped === 'max_pixels_exceeded') {
      // Treat this as a structured failure rather than a no-op success —
      // hosts need to surface "fill too large" to the user. No partial
      // writes happened because we worked on a copy.
      return err('budget_exceeded',
        `fill would exceed maxPixels=${maxPixels}`)
    }
    if (skipped === 'outside_bounds') {
      return err('invalid_argument',
        `seed point (${input.point.x}, ${input.point.y}) is outside the document`)
    }
    // replacement_matches_target / no_matching_pixels / blocked_by_constraint
    // are legitimate no-ops. Return success without touching history.
    const result: FillOperationResult = SKIPPED_NOOP.has(skipped!)
      ? { changedPixelCount: 0, bounds: null, skippedReason: skipped! }
      : { changedPixelCount: 0, bounds: null }
    return ok(result)
  }

  const dirty = algoResult.bounds!
  // Determine which TILE_SIZE-aligned tiles intersect the dirty rect.
  const affectedTiles = tilesForRect(dirty, { width, height }, TILE_SIZE)

  // Build BEFORE / AFTER tile arrays for the history payload, then commit
  // each AFTER tile to the renderer.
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
    metadata: { label, connectivity, tolerance },
  })

  ctx.emitChanged()
  ctx.emitHistoryChanged()
  ctx.scheduleRender()

  const opResult: FillOperationResult = {
    changedPixelCount: algoResult.changedPixelCount,
    bounds: dirty as Rect,
  }
  return ok(opResult)
}
