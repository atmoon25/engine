export const createStaticBuffer = (
  gl: WebGL2RenderingContext,
  data: BufferSource,
  target: number = gl.ARRAY_BUFFER,
): WebGLBuffer => {
  const buf = gl.createBuffer()
  if (!buf) throw new Error('createBuffer failed')
  gl.bindBuffer(target, buf)
  gl.bufferData(target, data, gl.STATIC_DRAW)
  return buf
}

export const createStreamBuffer = (
  gl: WebGL2RenderingContext,
  byteLength: number,
  target: number = gl.ARRAY_BUFFER,
): WebGLBuffer => {
  const buf = gl.createBuffer()
  if (!buf) throw new Error('createBuffer failed')
  gl.bindBuffer(target, buf)
  gl.bufferData(target, byteLength, gl.DYNAMIC_DRAW)
  return buf
}

export const uploadBuffer = (
  gl: WebGL2RenderingContext,
  buffer: WebGLBuffer,
  data: BufferSource,
  target: number = gl.ARRAY_BUFFER,
  offset = 0,
): void => {
  gl.bindBuffer(target, buffer)
  gl.bufferSubData(target, offset, data)
}

export const disposeBuffer = (gl: WebGL2RenderingContext, buffer: WebGLBuffer | null): void => {
  if (buffer) gl.deleteBuffer(buffer)
}
