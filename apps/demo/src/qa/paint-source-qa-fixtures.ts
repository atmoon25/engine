/**
 * Deterministic fixtures used by PaintSource QA scenarios.
 *
 * Image-texture scenarios use a tiny generated RGBA8 buffer rather
 * than a host upload — keeps the harness free of file-system /
 * network side effects so the same scenarios run in the demo and
 * vitest with byte-identical output.
 *
 * Line-art fixtures for the selected-region scenarios are generated
 * algorithmically: two rectangles separated by a vertical bar make
 * an unambiguous left/right region pair, which is sufficient to
 * exercise the brush-lock pathway PR #51 introduced.
 */

/**
 * 16×16 RGBA8 checker pattern. Two saturated colors (cyan + magenta)
 * make sampling-space differences obvious in the panel thumbnail
 * even at thumbnail resolution.
 */
export const buildCheckerTextureRGBA8 = (
  size = 16,
  cellSize = 4,
  a: readonly [number, number, number, number] = [0, 200, 220, 255],
  b: readonly [number, number, number, number] = [220, 60, 200, 255],
): { width: number; height: number; data: Uint8Array } => {
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cell = (Math.floor(x / cellSize) + Math.floor(y / cellSize)) % 2
      const c = cell === 0 ? a : b
      const i = (y * size + x) * 4
      data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = c[3]
    }
  }
  return { width: size, height: size, data }
}

export type LineArtFixture = {
  readonly width: number
  readonly height: number
  /** Row-major top-down RGBA8 of the line art (black on white). */
  readonly rgba: Uint8Array
  /**
   * Left region binary mask, row-major top-down. 1 = inside-region,
   * 0 = outside (line art or right region or background).
   */
  readonly leftMask: Uint8Array
  /** Right region binary mask, same convention as {@link leftMask}. */
  readonly rightMask: Uint8Array
  /** Approximate "safe" sample point inside the left region. */
  readonly leftSample: { x: number; y: number }
  /** Approximate "safe" sample point inside the right region. */
  readonly rightSample: { x: number; y: number }
  /** Document-space x of the dividing line (column of black pixels). */
  readonly dividerX: number
}

/**
 * Two-region coloring page fixture: white background, single black
 * vertical bar at x=`dividerX`. The bar is 2 px wide so an expanded
 * mask still has a clear "outside" region either side.
 */
export const buildTwoRegionFixture = (
  width = 64,
  height = 32,
  dividerX = 32,
): LineArtFixture => {
  const rgba = new Uint8Array(width * height * 4)
  const leftMask = new Uint8Array(width * height)
  const rightMask = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const isLine = x >= dividerX && x <= dividerX + 1
      if (isLine) {
        // Black line art.
        rgba[i] = 0; rgba[i + 1] = 0; rgba[i + 2] = 0; rgba[i + 3] = 255
      } else {
        // White paper.
        rgba[i] = 255; rgba[i + 1] = 255; rgba[i + 2] = 255; rgba[i + 3] = 255
        const mi = y * width + x
        if (x < dividerX) leftMask[mi] = 1
        else rightMask[mi] = 1
      }
    }
  }
  return {
    width, height, rgba, leftMask, rightMask,
    leftSample: { x: Math.max(2, Math.floor(dividerX / 2)), y: Math.floor(height / 2) },
    rightSample: { x: Math.min(width - 2, Math.floor((dividerX + width) / 2)), y: Math.floor(height / 2) },
    dividerX,
  }
}
