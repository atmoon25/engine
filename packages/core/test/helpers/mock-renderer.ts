import type {
  BrushTextureSource, DrawingRenderer, RendererCapabilities,
  RendererMemoryStats, StampCommand,
} from '../../src/types/renderer.js'
import type { DocumentSnapshot } from '../../src/types/document.js'
import type { LayerId, StrokeId } from '../../src/types/ids.js'
import type { Layer } from '../../src/types/layer.js'
import type { LockedStrokeConfig } from '../../src/types/stroke.js'
import type { Size } from '../../src/types/primitives.js'
import type { ViewportTransform, ViewportState } from '../../src/types/viewport.js'
import type { FlatExportOptions, FlatExportResult } from '../../src/types/export.js'
import type {
  ResolvedWatercolorParams, WetSplatCommand,
} from '../../src/types/wet-sim.js'

const TILE_BYTES = (size: number): number => size * size * 4

export type MockPreviewTile = {
  readonly strokeId: StrokeId
  readonly tileX: number
  readonly tileY: number
  readonly tileSize: number
  readonly pixels: Uint8Array
}

export type MockRendererOptions = {
  /**
   * When true, the mock advertises `supportsConstrainedWetStrokes`
   * via {@link DrawingRenderer.getCapabilities} — needed for engine
   * tests that exercise constrained watercolor strokes (the engine
   * refuses those at `beginStroke` if the renderer hasn't
   * advertised wet-mask support). Defaults to false to preserve the
   * existing test that asserts the engine refuses constrained
   * watercolor strokes against a default mock.
   */
  readonly supportsConstrainedWetStrokes?: boolean
  /**
   * When true, the mock advertises `supportsTexturedWetSplatDeposit`
   * via {@link DrawingRenderer.getCapabilities} — needed for engine
   * tests that exercise watercolor strokes with brush texture or
   * custom-tip coverage. Without this flag the engine refuses
   * textured / custom-tip watercolor strokes at `beginStroke` so
   * the host can't accidentally ship a watercolor brush whose
   * texture quietly disappears on a renderer that doesn't honour it.
   * Defaults to false so the existing test that asserts the engine
   * rejects textured wet deposit against a default mock keeps working.
   */
  readonly supportsTexturedWetSplatDeposit?: boolean
  /**
   * When true, the mock advertises
   * `supportsPerPixelWetPaintSourceDeposit` via
   * {@link DrawingRenderer.getCapabilities} — needed for engine
   * tests that exercise watercolor + non-solid PaintSource +
   * `paintSamplingSpace: 'stamp'`. The engine emits a per-stamp
   * pigment footprint when this is advertised so the wet-deposit
   * shader can derive per-pixel K. Defaults to false so the
   * existing rejection test for stamp-local sampling continues to
   * pass.
   */
  readonly supportsPerPixelWetPaintSourceDeposit?: boolean
}

export type MockWetSplatLog = {
  readonly layerId: LayerId
  readonly splats: readonly WetSplatCommand[]
  readonly params: ResolvedWatercolorParams
}

export class MockRenderer implements DrawingRenderer {
  readonly calls: string[] = []
  private readonly layerTiles = new Map<string, Uint8Array>()
  private readonly stampLog: { strokeId: StrokeId; stamps: StampCommand[] }[] = []
  private readonly activeConfigs: { strokeId: StrokeId; config: LockedStrokeConfig }[] = []
  private readonly previewTiles = new Map<string, MockPreviewTile>()
  private readonly previewLog: MockPreviewTile[] = []
  private contextLostHandlers: (() => void)[] = []
  private contextRestoredHandlers: (() => void)[] = []
  private docSize: Size = { width: 0, height: 0 }
  private layerCount = 0
  private brushTextureCount = 0
  private readonly wetSplatLog: MockWetSplatLog[] = []
  private readonly activeWetLayers = new Set<LayerId>()
  private readonly options: MockRendererOptions

  constructor(options: MockRendererOptions = {}) {
    this.options = options
  }

  initialize(_canvas: HTMLCanvasElement): void {
    this.calls.push('initialize')
  }
  dispose(): void { this.calls.push('dispose') }
  getCapabilities(): RendererCapabilities {
    return {
      ...(this.options.supportsConstrainedWetStrokes !== undefined
        ? { supportsConstrainedWetStrokes: this.options.supportsConstrainedWetStrokes }
        : {}),
      ...(this.options.supportsTexturedWetSplatDeposit !== undefined
        ? { supportsTexturedWetSplatDeposit: this.options.supportsTexturedWetSplatDeposit }
        : {}),
      ...(this.options.supportsPerPixelWetPaintSourceDeposit !== undefined
        ? { supportsPerPixelWetPaintSourceDeposit: this.options.supportsPerPixelWetPaintSourceDeposit }
        : {}),
    }
  }
  attachDocument(snapshot: DocumentSnapshot): void {
    this.calls.push('attachDocument')
    this.docSize = snapshot.size
  }
  detachDocument(): void {
    this.calls.push('detachDocument')
    this.layerTiles.clear()
  }
  resizeDocument(size: Size): void {
    this.calls.push(`resizeDocument:${size.width}x${size.height}`)
    this.docSize = size
  }
  ensureLayerTexture(layer: Layer, _size: Size): void {
    this.calls.push(`ensureLayerTexture:${layer.id}`)
    this.layerCount++
  }
  releaseLayerTexture(id: LayerId): void {
    this.calls.push(`releaseLayerTexture:${id}`)
    this.layerCount = Math.max(0, this.layerCount - 1)
    for (const key of Array.from(this.layerTiles.keys())) {
      if (key.startsWith(`${id}:`)) this.layerTiles.delete(key)
    }
  }
  registerBrushTexture(assetRef: string, _source: BrushTextureSource): void {
    this.calls.push(`registerBrushTexture:${assetRef}`)
    this.brushTextureCount++
  }
  releaseBrushTexture(assetRef: string): void {
    this.calls.push(`releaseBrushTexture:${assetRef}`)
    this.brushTextureCount = Math.max(0, this.brushTextureCount - 1)
  }
  getMemoryStats(): RendererMemoryStats {
    const layerBytes = this.layerCount * this.docSize.width * this.docSize.height * 4
    return {
      layerTextureBytes: layerBytes,
      layerCount: this.layerCount,
      activeStrokeBytes: this.docSize.width * this.docSize.height * 4,
      scratchPoolBytes: 0,
      scratchSlotCount: 0,
      brushTextureBytes: this.brushTextureCount * 256 * 256 * 4,
      brushTextureCount: this.brushTextureCount,
      wetSimBytes: 0,
      wetSimLayerCount: 0,
    }
  }
  beginActiveStroke(id: StrokeId, config: LockedStrokeConfig): void {
    this.calls.push(`beginActiveStroke:${id}`)
    this.activeConfigs.push({ strokeId: id, config })
  }
  getActiveConfigLog(): readonly { strokeId: StrokeId; config: LockedStrokeConfig }[] {
    return this.activeConfigs
  }
  drawStamps(id: StrokeId, stamps: readonly StampCommand[]): void {
    this.calls.push(`drawStamps:${id}:${stamps.length}`)
    this.stampLog.push({ strokeId: id, stamps: [...stamps] })
  }
  compositeActiveStrokeIntoLayer(strokeId: StrokeId, layerId: LayerId): void {
    this.calls.push(`composite:${strokeId}->${layerId}`)
    const key = `${layerId}:0:0`
    const existing = this.layerTiles.get(key) ?? new Uint8Array(TILE_BYTES(128))
    const next = new Uint8Array(existing.length)
    next.set(existing)
    next[0] = (existing[0] ?? 0) + 1
    this.layerTiles.set(key, next)
  }
  discardActiveStroke(id: StrokeId): void {
    this.calls.push(`discardActiveStroke:${id}`)
    // Drop any preview tiles tied to this stroke; finalize/cancel both
    // call discardActiveStroke, so this is the cleanup path the
    // preview API contract relies on.
    for (const key of Array.from(this.previewTiles.keys())) {
      if (key.startsWith(`${id}:`)) this.previewTiles.delete(key)
    }
  }
  previewPaintSourceStrokeTiles(
    id: StrokeId,
    tiles: readonly { tileX: number; tileY: number; tileSize: number; pixels: Uint8Array }[],
  ): void {
    this.calls.push(`previewPaintSourceStrokeTiles:${id}:${tiles.length}`)
    for (const t of tiles) {
      const stored: MockPreviewTile = {
        strokeId: id,
        tileX: t.tileX,
        tileY: t.tileY,
        tileSize: t.tileSize,
        pixels: new Uint8Array(t.pixels),
      }
      this.previewTiles.set(`${id}:${t.tileX}:${t.tileY}`, stored)
      this.previewLog.push(stored)
    }
  }
  getPreviewTile(id: StrokeId, tileX: number, tileY: number): MockPreviewTile | null {
    return this.previewTiles.get(`${id}:${tileX}:${tileY}`) ?? null
  }
  getPreviewTiles(id: StrokeId): readonly MockPreviewTile[] {
    const out: MockPreviewTile[] = []
    for (const [key, tile] of this.previewTiles) {
      if (key.startsWith(`${id}:`)) out.push(tile)
    }
    return out
  }
  getPreviewLog(): readonly MockPreviewTile[] { return this.previewLog }
  readLayerTile(layerId: LayerId, tileX: number, tileY: number, tileSize: number): Uint8Array {
    const key = `${layerId}:${tileX}:${tileY}`
    const existing = this.layerTiles.get(key)
    const out = new Uint8Array(TILE_BYTES(tileSize))
    if (existing) out.set(existing.subarray(0, out.length))
    return out
  }
  writeLayerTile(layerId: LayerId, tileX: number, tileY: number, _tileSize: number, pixels: Uint8Array): void {
    const key = `${layerId}:${tileX}:${tileY}`
    this.layerTiles.set(key, new Uint8Array(pixels))
  }
  beginWetLayer(layerId: LayerId, _params: ResolvedWatercolorParams): void {
    this.calls.push(`beginWetLayer:${layerId}`)
    this.activeWetLayers.add(layerId)
  }
  endWetLayer(layerId: LayerId): void {
    this.calls.push(`endWetLayer:${layerId}`)
    this.activeWetLayers.delete(layerId)
  }
  depositWetSplat(
    layerId: LayerId,
    splats: readonly WetSplatCommand[],
    params: ResolvedWatercolorParams,
  ): void {
    this.calls.push(`depositWetSplat:${layerId}:${splats.length}`)
    // Deep-copy the splats so test assertions can't be invalidated by
    // a later batch mutating the array (the engine builds a new array
    // per call already, but defensive copies are cheap).
    this.wetSplatLog.push({
      layerId,
      splats: splats.map(s => ({
        position: { ...s.position },
        size: s.size,
        opacity: s.opacity,
        rotation: s.rotation,
        aspect: s.aspect,
        flow: s.flow,
        pigmentLoad: s.pigmentLoad,
        kmColor: { ...s.kmColor },
        texStrokeSeed: s.texStrokeSeed,
        cumulativeStrokeDistance: s.cumulativeStrokeDistance,
        tangent: { ...s.tangent },
        ...(s.pigmentFootprint ? {
          pigmentFootprint: {
            width: s.pigmentFootprint.width,
            height: s.pigmentFootprint.height,
            // Defensive copy: tests can introspect bytes without
            // worrying about the engine reusing buffers across batches.
            pixels: new Uint8Array(s.pigmentFootprint.pixels),
          },
        } : {}),
      })),
      params,
    })
  }
  discardWetLayer(layerId: LayerId): void {
    this.calls.push(`discardWetLayer:${layerId}`)
    this.activeWetLayers.delete(layerId)
  }
  isWetLayer(layerId: LayerId): boolean {
    return this.activeWetLayers.has(layerId)
  }
  getWetSplatLog(): readonly MockWetSplatLog[] { return this.wetSplatLog }
  presentScene(_viewport: ViewportTransform, _state: ViewportState): void {
    this.calls.push('presentScene')
  }
  async exportFlat(_options: FlatExportOptions): Promise<FlatExportResult> {
    this.calls.push('exportFlat')
    const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' })
    return { format: 'png', blob, width: this.docSize.width, height: this.docSize.height }
  }
  onContextLost(handler: () => void): () => void {
    this.contextLostHandlers.push(handler)
    return () => { this.contextLostHandlers = this.contextLostHandlers.filter(h => h !== handler) }
  }
  onContextRestored(handler: () => void): () => void {
    this.contextRestoredHandlers.push(handler)
    return () => { this.contextRestoredHandlers = this.contextRestoredHandlers.filter(h => h !== handler) }
  }
  triggerContextLost(): void { for (const h of this.contextLostHandlers) h() }
  triggerContextRestored(): void { for (const h of this.contextRestoredHandlers) h() }
  getStampLog(): readonly { strokeId: StrokeId; stamps: StampCommand[] }[] { return this.stampLog }
}
