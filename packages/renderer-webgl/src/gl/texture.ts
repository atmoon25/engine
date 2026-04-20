export type Texture2D = {
  readonly handle: WebGLTexture
  readonly width: number
  readonly height: number
}

export type TextureWrapMode = 'clamp' | 'repeat'

export const createTexture2D = (
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  initialPixels: Uint8Array | null = null,
  wrapMode: TextureWrapMode = 'clamp',
): Texture2D => {
  const handle = gl.createTexture()
  if (!handle) throw new Error('createTexture failed')
  gl.bindTexture(gl.TEXTURE_2D, handle)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, initialPixels)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  const wrap = wrapMode === 'repeat' ? gl.REPEAT : gl.CLAMP_TO_EDGE
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
  return { handle, width, height }
}

/** Uploads an ImageBitmap or ImageData into a new repeating texture. */
export const createTextureFromBitmap = (
  gl: WebGL2RenderingContext,
  bitmap: ImageBitmap | ImageData,
): Texture2D => {
  const handle = gl.createTexture()
  if (!handle) throw new Error('createTexture failed')
  gl.bindTexture(gl.TEXTURE_2D, handle)
  const width = bitmap.width
  const height = bitmap.height
  if (typeof ImageBitmap !== 'undefined' && bitmap instanceof ImageBitmap) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, bitmap)
  } else {
    const data = (bitmap as ImageData).data
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT)
  return { handle, width, height }
}

export const uploadPixels = (
  gl: WebGL2RenderingContext,
  texture: Texture2D,
  x: number, y: number,
  width: number, height: number,
  pixels: Uint8Array,
): void => {
  gl.bindTexture(gl.TEXTURE_2D, texture.handle)
  gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
}

/** Read pixels from the currently bound framebuffer at (x,y,width,height). */
export const readPixels = (
  gl: WebGL2RenderingContext,
  x: number, y: number, width: number, height: number,
): Uint8Array => {
  const out = new Uint8Array(width * height * 4)
  gl.readPixels(x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, out)
  return out
}

export const disposeTexture = (gl: WebGL2RenderingContext, texture: Texture2D | null): void => {
  if (texture) gl.deleteTexture(texture.handle)
}

/**
 * Half-float RGBA texture for wet-paint simulation surfaces. Requires
 * `EXT_color_buffer_float` / `EXT_color_buffer_half_float` to be renderable;
 * callers should probe the extension before constructing one and degrade if
 * unavailable.
 */
export const createFloatTexture2D = (
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
): Texture2D => {
  const handle = gl.createTexture()
  if (!handle) throw new Error('createTexture (float) failed')
  gl.bindTexture(gl.TEXTURE_2D, handle)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null)
  // NEAREST filter on the wet-sim float textures: the K-M compositor reads
  // these at the same 1:1 resolution as they were rendered, and LINEAR
  // bilinear sampling at exact texel centers still touched float16
  // precision on some drivers, introducing micro-noise that read as
  // cloudy interior mottling on otherwise uniform strokes. Phase 3's
  // advect pass re-opens the question (semi-Lagrangian needs LINEAR); at
  // that point we'll filter-per-pass rather than per-texture.
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return { handle, width, height }
}
