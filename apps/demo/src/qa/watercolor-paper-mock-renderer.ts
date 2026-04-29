/**
 * Wet-pipeline mock renderer used by the Phase 3 watercolor paper QA
 * scenarios. Distinct from {@link PaintSourceQAMockRenderer} because
 * those scenarios deliberately don't exercise the wet-sim module —
 * Phase 3 paper texture only matters when the stroke routes into the
 * watercolor pipeline.
 *
 * Records every wet splat batch and every paper-texture registration
 * so the test file can assert on what the engine forwarded to the
 * renderer (resolved paper params, paper id, granulation, paper grain
 * strength, etc.). No GPU is involved.
 */

import type {
  BrushTextureSource, DrawingRenderer, FlatExportOptions, FlatExportResult,
  LayerId, RendererCapabilities, RendererMemoryStats, ResolvedWatercolorParams,
  StampCommand, StrokeId, WetSplatCommand,
} from '@drawtopia/engine-core'

const TILE_BYTES = (size: number): number => size * size * 4

export type WetMockRendererOptions = {
  readonly supportsConstrainedWetStrokes?: boolean
  readonly supportsTexturedWetSplatDeposit?: boolean
  readonly supportsPerPixelWetPaintSourceDeposit?: boolean
  readonly supportsWatercolorPaperTexture?: boolean
}

export type WetSplatBatch = {
  readonly layerId: LayerId
  readonly splats: readonly WetSplatCommand[]
  readonly params: ResolvedWatercolorParams
}

export class WatercolorPaperQAMockRenderer implements DrawingRenderer {
  readonly calls: string[] = []
  private readonly layerTiles = new Map<string, Uint8Array>()
  private readonly wetSplatLog: WetSplatBatch[] = []
  private readonly paperRegistrations: { paperId: string; source: BrushTextureSource }[] = []
  private docWidth = 0
  private docHeight = 0
  private readonly options: WetMockRendererOptions

  constructor(options: WetMockRendererOptions = {}) {
    this.options = options
  }

  initialize(_canvas: HTMLCanvasElement): void {}
  dispose(): void {
    this.layerTiles.clear()
  }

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
      ...(this.options.supportsWatercolorPaperTexture !== undefined
        ? { supportsWatercolorPaperTexture: this.options.supportsWatercolorPaperTexture }
        : {}),
    }
  }

  attachDocument(snapshot: { readonly size: { readonly width: number; readonly height: number } }): void {
    this.docWidth = snapshot.size.width
    this.docHeight = snapshot.size.height
  }
  detachDocument(): void { this.layerTiles.clear() }
  resizeDocument(size: { readonly width: number; readonly height: number }): void {
    this.docWidth = size.width
    this.docHeight = size.height
  }
  ensureLayerTexture(): void {}
  releaseLayerTexture(id: LayerId): void {
    for (const key of Array.from(this.layerTiles.keys())) {
      if (key.startsWith(`${id}:`)) this.layerTiles.delete(key)
    }
  }
  registerBrushTexture(assetRef: string, _source: BrushTextureSource): void {
    this.calls.push(`registerBrushTexture:${assetRef}`)
  }
  releaseBrushTexture(_assetRef: string): void {}
  registerPaperTexture(paperId: string, source: BrushTextureSource): void {
    this.calls.push(`registerPaperTexture:${paperId}`)
    this.paperRegistrations.push({
      paperId,
      source: source.kind === 'rgba'
        ? { kind: 'rgba', width: source.width, height: source.height, pixels: new Uint8Array(source.pixels) }
        : source,
    })
  }
  releasePaperTexture(_paperId: string): void {}
  getPaperRegistrations(): readonly { paperId: string; source: BrushTextureSource }[] {
    return this.paperRegistrations
  }
  getMemoryStats(): RendererMemoryStats {
    return {
      layerTextureBytes: 0, layerCount: 0, activeStrokeBytes: 0,
      scratchPoolBytes: 0, scratchSlotCount: 0,
      brushTextureBytes: 0, brushTextureCount: 0,
      wetSimBytes: 0, wetSimLayerCount: 0,
    }
  }
  beginActiveStroke(): void {}
  drawStamps(_strokeId: StrokeId, _stamps: readonly StampCommand[]): void {}
  compositeActiveStrokeIntoLayer(): void {}
  discardActiveStroke(): void {}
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
  beginWetLayer(_layerId: LayerId): void {}
  endWetLayer(_layerId: LayerId): void {}
  depositWetSplat(layerId: LayerId, splats: readonly WetSplatCommand[], params: ResolvedWatercolorParams): void {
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
            pixels: new Uint8Array(s.pigmentFootprint.pixels),
          },
        } : {}),
      })),
      params,
    })
  }
  discardWetLayer(_layerId: LayerId): void {}
  isWetLayer(_layerId: LayerId): boolean { return false }
  getWetSplatLog(): readonly WetSplatBatch[] { return this.wetSplatLog }
  presentScene(): void {}
  async exportFlat(_options: FlatExportOptions): Promise<FlatExportResult> {
    return {
      format: 'png',
      blob: new Blob([new Uint8Array()], { type: 'image/png' }),
      width: this.docWidth, height: this.docHeight,
    }
  }
  onContextLost(_handler: () => void): () => void { return () => {} }
  onContextRestored(_handler: () => void): () => void { return () => {} }
}
