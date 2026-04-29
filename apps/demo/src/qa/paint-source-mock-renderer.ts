/**
 * In-memory `DrawingRenderer` impl used by the PaintSource QA harness.
 * Mirrors the surface of the core package's test mock renderer so the
 * harness can run scenarios deterministically without WebGL — both in
 * vitest (Node) and in the demo's QA panel.
 *
 * The harness reads back two byte buffers per scenario:
 *   - `getPreviewTile(strokeId, tileX, tileY)` — what the engine asked
 *     the renderer to display while a PaintSource stroke was active,
 *     captured *before* finalize so preview/final parity can be
 *     compared against the committed layer pixels.
 *   - `readLayerTile(layerId, tileX, tileY, tileSize)` — RGBA bytes the
 *     engine wrote into the layer texture, used to count stroke pixels,
 *     verify undo/redo round-trips, and detect outside-mask painting.
 *
 * Wet-sim, FX, and viewport calls are no-ops; the harness never
 * exercises wet brushes.
 */

import type {
  BrushTextureSource, DrawingRenderer, FlatExportOptions, FlatExportResult,
  RendererMemoryStats, StampCommand,
} from '@drawtopia/engine-core'

// Re-export the engine's tile size constant so the panel doesn't need to
// hard-code 128 in two places.
export const QA_TILE_SIZE = 128

const TILE_BYTES = (size: number): number => size * size * 4

export type QAPreviewTile = {
  readonly strokeId: string
  readonly tileX: number
  readonly tileY: number
  readonly tileSize: number
  readonly pixels: Uint8Array
}

/**
 * Minimal in-memory renderer. All callbacks are no-ops except the
 * five the QA harness reads back from: tile read/write, preview tile
 * push, active stroke discard, and the document size hookup.
 */
export class PaintSourceQAMockRenderer implements DrawingRenderer {
  private readonly layerTiles = new Map<string, Uint8Array>()
  private readonly previewTiles = new Map<string, QAPreviewTile>()

  private docWidth = 0
  private docHeight = 0

  initialize(_canvas: HTMLCanvasElement): void {}
  dispose(): void {
    this.layerTiles.clear()
    this.previewTiles.clear()
  }
  attachDocument(snapshot: { readonly size: { readonly width: number; readonly height: number } }): void {
    this.docWidth = snapshot.size.width
    this.docHeight = snapshot.size.height
  }
  detachDocument(): void {
    this.layerTiles.clear()
  }
  resizeDocument(size: { readonly width: number; readonly height: number }): void {
    this.docWidth = size.width
    this.docHeight = size.height
  }
  ensureLayerTexture(): void {}
  releaseLayerTexture(id: string): void {
    for (const key of Array.from(this.layerTiles.keys())) {
      if (key.startsWith(`${id}:`)) this.layerTiles.delete(key)
    }
  }
  registerBrushTexture(_assetRef: string, _source: BrushTextureSource): void {}
  releaseBrushTexture(_assetRef: string): void {}
  registerPaperTexture(_paperId: string, _source: BrushTextureSource): void {}
  releasePaperTexture(_paperId: string): void {}
  getMemoryStats(): RendererMemoryStats {
    return {
      layerTextureBytes: 0, layerCount: 0, activeStrokeBytes: 0,
      scratchPoolBytes: 0, scratchSlotCount: 0,
      brushTextureBytes: 0, brushTextureCount: 0,
      wetSimBytes: 0, wetSimLayerCount: 0,
    }
  }
  beginActiveStroke(): void {}
  drawStamps(_strokeId: string, _stamps: readonly StampCommand[]): void {}
  /**
   * Solid-color stroke commit path. The engine still calls this for
   * non-PaintSource strokes; the harness rarely exercises it, but we
   * honor it as a no-op so non-PaintSource regression scenarios run
   * to completion without errors. The engine's PaintSource finalize
   * path bypasses this and writes tiles directly via {@link
   * writeLayerTile}, which is what the harness's parity assertions
   * read back from.
   */
  compositeActiveStrokeIntoLayer(): void {}
  discardActiveStroke(strokeId: string): void {
    for (const key of Array.from(this.previewTiles.keys())) {
      if (key.startsWith(`${strokeId}:`)) this.previewTiles.delete(key)
    }
  }
  previewPaintSourceStrokeTiles(
    strokeId: string,
    tiles: readonly { readonly tileX: number; readonly tileY: number; readonly tileSize: number; readonly pixels: Uint8Array }[],
  ): void {
    for (const t of tiles) {
      const stored: QAPreviewTile = {
        strokeId,
        tileX: t.tileX,
        tileY: t.tileY,
        tileSize: t.tileSize,
        // Defensive copy — the engine reuses its internal scratch buffer
        // across appendInput calls.
        pixels: new Uint8Array(t.pixels),
      }
      this.previewTiles.set(`${strokeId}:${t.tileX}:${t.tileY}`, stored)
    }
  }
  /** Snapshot the current preview tile, or null when none recorded. */
  getPreviewTile(strokeId: string, tileX: number, tileY: number): QAPreviewTile | null {
    return this.previewTiles.get(`${strokeId}:${tileX}:${tileY}`) ?? null
  }
  /** All preview tiles currently in flight for `strokeId`. */
  getPreviewTiles(strokeId: string): readonly QAPreviewTile[] {
    const out: QAPreviewTile[] = []
    for (const [key, tile] of this.previewTiles) {
      if (key.startsWith(`${strokeId}:`)) out.push(tile)
    }
    return out
  }
  /** Number of preview tiles still in flight; used by cancel-behavior assertions. */
  countPreviewTiles(strokeId: string): number {
    let n = 0
    for (const key of this.previewTiles.keys()) {
      if (key.startsWith(`${strokeId}:`)) n++
    }
    return n
  }
  readLayerTile(layerId: string, tileX: number, tileY: number, tileSize: number): Uint8Array {
    const key = `${layerId}:${tileX}:${tileY}`
    const existing = this.layerTiles.get(key)
    const out = new Uint8Array(TILE_BYTES(tileSize))
    if (existing) out.set(existing.subarray(0, out.length))
    return out
  }
  writeLayerTile(
    layerId: string,
    tileX: number,
    tileY: number,
    _tileSize: number,
    pixels: Uint8Array,
  ): void {
    const key = `${layerId}:${tileX}:${tileY}`
    this.layerTiles.set(key, new Uint8Array(pixels))
  }
  presentScene(): void {}
  async exportFlat(_options: FlatExportOptions): Promise<FlatExportResult> {
    return {
      format: 'png',
      blob: new Blob([new Uint8Array()], { type: 'image/png' }),
      width: this.docWidth,
      height: this.docHeight,
    }
  }
  onContextLost(_handler: () => void): () => void { return () => {} }
  onContextRestored(_handler: () => void): () => void { return () => {} }

  /**
   * Diagnostic: capture every tile of a given layer that has been
   * touched. Used to render scenario thumbnails in the QA panel and
   * to verify undo/redo round-trip equality.
   */
  snapshotLayer(layerId: string): Map<string, Uint8Array> {
    const out = new Map<string, Uint8Array>()
    for (const [key, value] of this.layerTiles) {
      if (key.startsWith(`${layerId}:`)) out.set(key, new Uint8Array(value))
    }
    return out
  }
}
