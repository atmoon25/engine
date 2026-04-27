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
 * Build a NEAREST-filtered RGBA8 texture from a 1-byte-per-pixel binary
 * mask. Mask bytes are zero/non-zero only — 0 stays 0, anything else
 * becomes 255. The source `binaryData` is laid out in document order
 * (row 0 = top); the upload reflects rows so that the result samples
 * 1:1 with the active stroke surface in v_uv space (FBO row 0 = doc
 * bottom). NEAREST filtering keeps the mask edge crisp — LINEAR would
 * smear the binary cut at the mask boundary into a gray fade.
 */
export const createMaskTexture2DFromBinary = (
  gl: WebGL2RenderingContext,
  width: number, height: number,
  binaryData: Uint8Array,
): Texture2D => {
  const rgba = new Uint8Array(width * height * 4)
  for (let docY = 0; docY < height; docY++) {
    const fboY = height - 1 - docY
    for (let x = 0; x < width; x++) {
      const v = binaryData[docY * width + x] ? 255 : 0
      const i = (fboY * width + x) * 4
      rgba[i] = v; rgba[i + 1] = v; rgba[i + 2] = v; rgba[i + 3] = v
    }
  }
  const handle = gl.createTexture()
  if (!handle) throw new Error('createMaskTexture2DFromBinary: createTexture failed')
  gl.bindTexture(gl.TEXTURE_2D, handle)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return { handle, width, height }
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
  // LINEAR filtering is required for Phase 3's semi-Lagrangian advect —
  // the shader samples pigmentA at a back-traced sub-texel position so
  // bilinear interpolation is the whole point. Phase 2 had set this to
  // NEAREST to dodge a cloudy-interior artefact that turned out to be
  // a different bug (double-premul in composite.blit, fixed in 8d1a9ca).
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return { handle, width, height }
}
