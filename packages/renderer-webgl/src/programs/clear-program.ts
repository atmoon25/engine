export const clearTarget = (
  gl: WebGL2RenderingContext,
  r = 0, g = 0, b = 0, a = 0,
): void => {
  gl.disable(gl.BLEND)
  gl.clearColor(r, g, b, a)
  gl.clear(gl.COLOR_BUFFER_BIT)
}
