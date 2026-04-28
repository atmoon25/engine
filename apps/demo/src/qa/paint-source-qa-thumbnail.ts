/**
 * Build a small RGBA8 thumbnail (row-major top-down) of the QA mock
 * renderer's stored layer tiles. Used by the panel UI for at-a-glance
 * scenario preview, and by the report payload as an opaque blob the
 * caller can render into a 2D canvas.
 *
 * The mock renderer stores tiles in y-up FBO order (see
 * {@link PaintSourceQAMockRenderer.readLayerTile}); the thumbnail
 * flips them top-down so the same buffer can be handed to
 * {@link CanvasRenderingContext2D.putImageData} without any further
 * massaging.
 */

import type { PaintSourceQAMockRenderer } from './paint-source-mock-renderer.js'
import type { PaintSourceQAThumbnail } from './paint-source-qa-types.js'

export const buildLayerThumbnail = (
  renderer: PaintSourceQAMockRenderer,
  layerId: string,
  docWidth: number,
  docHeight: number,
  tileSize: number,
  background: readonly [number, number, number, number] = [255, 255, 255, 255],
): PaintSourceQAThumbnail => {
  const rgba = new Uint8Array(docWidth * docHeight * 4)
  // Pre-fill with the background so transparent tiles show up white in
  // the panel.
  for (let i = 0; i < docWidth * docHeight; i++) {
    rgba[i * 4] = background[0]
    rgba[i * 4 + 1] = background[1]
    rgba[i * 4 + 2] = background[2]
    rgba[i * 4 + 3] = background[3]
  }
  const tilesX = Math.ceil(docWidth / tileSize)
  const tilesY = Math.ceil(docHeight / tileSize)
  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      const tile = renderer.readLayerTile(layerId, tx, ty, tileSize)
      // tile is y-up: row 0 is doc-y = ty * tileSize + (tileSize - 1)
      for (let row = 0; row < tileSize; row++) {
        const docY = ty * tileSize + (tileSize - 1 - row)
        if (docY < 0 || docY >= docHeight) continue
        for (let col = 0; col < tileSize; col++) {
          const docX = tx * tileSize + col
          if (docX < 0 || docX >= docWidth) continue
          const srcIdx = (row * tileSize + col) * 4
          const a = tile[srcIdx + 3] ?? 0
          if (a === 0) continue
          const dstIdx = (docY * docWidth + docX) * 4
          // Source-over the painted pixels onto the background.
          // Bytes are premultiplied (engine convention), so
          // dst = src + dst * (1 - srcAlpha).
          const inv = 1 - a / 255
          rgba[dstIdx] = Math.round((tile[srcIdx] ?? 0) + (rgba[dstIdx] ?? 0) * inv)
          rgba[dstIdx + 1] = Math.round((tile[srcIdx + 1] ?? 0) + (rgba[dstIdx + 1] ?? 0) * inv)
          rgba[dstIdx + 2] = Math.round((tile[srcIdx + 2] ?? 0) + (rgba[dstIdx + 2] ?? 0) * inv)
          rgba[dstIdx + 3] = 255
        }
      }
    }
  }
  return { width: docWidth, height: docHeight, rgba }
}
