import { describe, it, expect } from 'vitest'
import {
  countNonTransparentPixels,
  countPixelsInsideMask,
  countPixelsOutsideMask,
  measureRedFringe,
  comparePreviewToFinal,
  tilesEqual,
  countPremultiplicationViolations,
  totalAbsoluteByteDelta,
} from './paint-source-assertions.js'

const TILE = 4

const blankTile = (): Uint8Array => new Uint8Array(TILE * TILE * 4)

const setPixel = (
  tile: Uint8Array,
  col: number,
  fboRow: number,
  rgba: readonly [number, number, number, number],
): void => {
  const i = (fboRow * TILE + col) * 4
  tile[i] = rgba[0]
  tile[i + 1] = rgba[1]
  tile[i + 2] = rgba[2]
  tile[i + 3] = rgba[3]
}

describe('countNonTransparentPixels', () => {
  it('returns 0 for an all-transparent tile', () => {
    expect(countNonTransparentPixels(blankTile(), TILE)).toBe(0)
  })

  it('counts exactly the alpha-non-zero pixels', () => {
    const tile = blankTile()
    setPixel(tile, 0, 0, [255, 0, 0, 255])
    setPixel(tile, 1, 0, [0, 0, 0, 1])
    setPixel(tile, 2, 0, [0, 0, 0, 0])
    expect(countNonTransparentPixels(tile, TILE)).toBe(2)
  })
})

describe('countPixelsOutsideMask / countPixelsInsideMask', () => {
  // Mask matches doc-y top-down. Allow only the top-left 2×2.
  // FBO rows for tile (0,0) at TILE=4: doc-y = 3 - fboRow.
  const mask = new Uint8Array(TILE * TILE)
  // Allowed region: doc x∈[0,1], y∈[0,1] → row 0 and row 1.
  for (let y = 0; y <= 1; y++) {
    for (let x = 0; x <= 1; x++) mask[y * TILE + x] = 1
  }

  it('catches intentional outside-mask pixels', () => {
    const tile = blankTile()
    // Paint at doc (0, 0) → fboRow = TILE-1 = 3, col = 0. Inside mask.
    setPixel(tile, 0, 3, [255, 0, 0, 255])
    // Paint at doc (3, 3) → fboRow = 0, col = 3. Outside mask.
    setPixel(tile, 3, 0, [255, 0, 0, 255])
    expect(countPixelsInsideMask(tile, TILE, 0, 0, mask, TILE, TILE)).toBe(1)
    expect(countPixelsOutsideMask(tile, TILE, 0, 0, mask, TILE, TILE)).toBe(1)
  })

  it('counts pixels outside the mask bounds as outside', () => {
    const tile = blankTile()
    // Tile (1, 0) at TILE=4 covers doc x∈[4..7]. Mask is 4×4 (doc x∈[0..3]).
    setPixel(tile, 0, 3, [255, 0, 0, 255])
    expect(countPixelsOutsideMask(tile, TILE, 1, 0, mask, TILE, TILE)).toBe(1)
  })

  it('returns 0 when no non-transparent pixels exist', () => {
    expect(countPixelsOutsideMask(blankTile(), TILE, 0, 0, mask, TILE, TILE)).toBe(0)
  })
})

describe('measureRedFringe', () => {
  it('returns 0 fringe for pure red pixels', () => {
    const tile = blankTile()
    for (let i = 0; i < TILE * TILE; i++) {
      const idx = i * 4
      tile[idx] = 255
      tile[idx + 1] = 0
      tile[idx + 2] = 0
      tile[idx + 3] = 255
    }
    const m = measureRedFringe(tile)
    expect(m.sampleCount).toBe(TILE * TILE)
    expect(m.fringePixelCount).toBe(0)
    expect(m.maxFringeScore).toBe(0)
  })

  it('catches intentional yellow fringe', () => {
    const tile = blankTile()
    setPixel(tile, 0, 0, [255, 0, 0, 255]) // clean red
    setPixel(tile, 1, 0, [255, 200, 0, 255]) // strong green leak → yellow
    const m = measureRedFringe(tile)
    expect(m.sampleCount).toBe(2)
    expect(m.fringePixelCount).toBe(1)
    expect(m.maxFringeScore).toBeGreaterThan(150)
  })

  it('ignores tiny rounding fringe under the absolute floor', () => {
    const tile = blankTile()
    // r=10 → threshold = max(2, 1) = 2 → g=2 within budget.
    setPixel(tile, 0, 0, [10, 2, 2, 255])
    expect(measureRedFringe(tile).fringePixelCount).toBe(0)
  })
})

describe('comparePreviewToFinal', () => {
  it('reports zero mismatches when tiles are identical', () => {
    const preview = blankTile()
    setPixel(preview, 0, 0, [255, 0, 0, 255])
    setPixel(preview, 1, 0, [0, 255, 0, 128])
    const final = new Uint8Array(preview)
    const m = comparePreviewToFinal(preview, final)
    expect(m.comparedPixelCount).toBe(2)
    expect(m.mismatchPixelCount).toBe(0)
  })

  it('only compares pixels non-transparent in the preview', () => {
    const preview = blankTile()
    setPixel(preview, 0, 0, [255, 0, 0, 255])
    const final = blankTile()
    // Final has paint where preview was empty — should NOT count.
    setPixel(final, 0, 0, [255, 0, 0, 255])
    setPixel(final, 1, 0, [123, 45, 67, 200])
    const m = comparePreviewToFinal(preview, final)
    expect(m.comparedPixelCount).toBe(1)
    expect(m.mismatchPixelCount).toBe(0)
  })

  it('catches a divergence in committed bytes', () => {
    const preview = blankTile()
    setPixel(preview, 0, 0, [255, 0, 0, 255])
    const final = blankTile()
    setPixel(final, 0, 0, [200, 0, 0, 255])
    expect(comparePreviewToFinal(preview, final).mismatchPixelCount).toBe(1)
    expect(comparePreviewToFinal(preview, final, 100).mismatchPixelCount).toBe(0)
  })
})

describe('tilesEqual', () => {
  it('byte-equates two equally sized buffers', () => {
    const a = new Uint8Array([1, 2, 3, 4])
    const b = new Uint8Array([1, 2, 3, 4])
    const c = new Uint8Array([1, 2, 3, 5])
    expect(tilesEqual(a, b)).toBe(true)
    expect(tilesEqual(a, c)).toBe(false)
    expect(tilesEqual(a, new Uint8Array(2))).toBe(false)
  })
})

describe('countPremultiplicationViolations', () => {
  it('returns 0 for premultiplied-correct pixels', () => {
    const tile = blankTile()
    setPixel(tile, 0, 0, [128, 0, 0, 128])
    setPixel(tile, 1, 0, [255, 255, 255, 255])
    expect(countPremultiplicationViolations(tile)).toBe(0)
  })

  it('flags straight-alpha RGB > A as violations', () => {
    const tile = blankTile()
    setPixel(tile, 0, 0, [255, 0, 0, 128])
    expect(countPremultiplicationViolations(tile)).toBe(1)
  })
})

describe('totalAbsoluteByteDelta', () => {
  it('returns 0 for byte-identical tiles', () => {
    const a = new Uint8Array([1, 2, 3, 4])
    const b = new Uint8Array([1, 2, 3, 4])
    expect(totalAbsoluteByteDelta(a, b)).toBe(0)
  })

  it('sums absolute deltas across all bytes', () => {
    const a = new Uint8Array([0, 0, 0, 0])
    const b = new Uint8Array([10, 5, 0, 0])
    expect(totalAbsoluteByteDelta(a, b)).toBe(15)
  })

  it('returns Infinity for length mismatches', () => {
    expect(totalAbsoluteByteDelta(new Uint8Array(4), new Uint8Array(8))).toBe(Number.POSITIVE_INFINITY)
  })
})
