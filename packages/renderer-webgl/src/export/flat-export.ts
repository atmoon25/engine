import type {
  AffineMatrix, DocumentSnapshot, FlatExportOptions, FlatExportResult, Size,
} from '@drawtopia/engine-core'
import type { LayerTextureStore } from '../surfaces/layer-textures.js'
import type { PresentProgram } from '../programs/present-program.js'
import type { ScratchPool } from '../surfaces/scratch-pool.js'
import { readPixels } from '../gl/texture.js'

const identity: AffineMatrix = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }

export type FlatExportDeps = {
  gl: WebGL2RenderingContext
  layers: LayerTextureStore
  present: PresentProgram
  scratch: ScratchPool
  snapshot: DocumentSnapshot | null
}

const computeOutputSize = (snapshot: DocumentSnapshot, options: FlatExportOptions): Size => {
  const scale = options.scale ?? 1
  switch (options.region.kind) {
    case 'document':
    case 'viewport':
      return { width: Math.max(1, Math.round(snapshot.size.width * scale)), height: Math.max(1, Math.round(snapshot.size.height * scale)) }
    case 'crop':
      return { width: Math.max(1, Math.round(options.region.width * scale)), height: Math.max(1, Math.round(options.region.height * scale)) }
  }
}

export const exportFlat = async (
  deps: FlatExportDeps,
  options: FlatExportOptions,
): Promise<FlatExportResult> => {
  const snapshot = deps.snapshot
  if (!snapshot) throw new Error('no document attached')
  const out = computeOutputSize(snapshot, options)
  const slot = deps.scratch.acquire(out)
  try {
    slot.framebuffer.bind()
    deps.gl.viewport(0, 0, out.width, out.height)
    deps.gl.disable(deps.gl.BLEND)
    if (options.background.kind === 'solid') {
      deps.gl.clearColor(options.background.r, options.background.g, options.background.b, options.background.a)
    } else {
      deps.gl.clearColor(0, 0, 0, 0)
    }
    deps.gl.clear(deps.gl.COLOR_BUFFER_BIT)
    deps.layers.forEachInOrder(snapshot.layerOrder, entry => {
      if (!entry.layer.visible) return
      if (entry.layer.kind !== 'paint_raster' && entry.layer.kind !== 'material_raster') return
      deps.present.draw(entry.texture, entry.layer.opacity, snapshot.size, out, identity)
    })
    const rgba = readPixels(deps.gl, 0, 0, out.width, out.height)
    const blob = await encodeBlob(rgba, out.width, out.height, options.format, options.quality ?? 0.92)
    return { format: options.format, blob, width: out.width, height: out.height }
  } finally {
    slot.release()
  }
}

const encodeBlob = async (rgba: Uint8Array, width: number, height: number, format: 'png' | 'webp' | 'jpeg', quality: number): Promise<Blob> => {
  const flipped = flipY(rgba, width, height)
  const clamped = new Uint8ClampedArray(flipped.length)
  clamped.set(flipped)
  const data = new ImageData(clamped, width, height)
  const offscreen = new OffscreenCanvas(width, height)
  const ctx = offscreen.getContext('2d')
  if (!ctx) throw new Error('OffscreenCanvas 2d context unavailable')
  ctx.putImageData(data, 0, 0)
  const type = format === 'png' ? 'image/png' : format === 'jpeg' ? 'image/jpeg' : 'image/webp'
  return await offscreen.convertToBlob({ type, quality })
}

const flipY = (data: Uint8Array, width: number, height: number): Uint8Array => {
  const row = width * 4
  const out = new Uint8Array(data.length)
  for (let y = 0; y < height; y++) {
    const src = (height - 1 - y) * row
    const dst = y * row
    out.set(data.subarray(src, src + row), dst)
  }
  return out
}
