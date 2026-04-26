import { describe, it, expect } from 'vitest'
import {
  colorRGBAToBytes, runScanlineFill,
} from '../../src/engine/operations/fill-algorithm.js'

const W = 0
const B = 1
const R = 2

const makeImage = (
  rows: ReadonlyArray<ReadonlyArray<number>>,
): { pixels: Uint8Array; width: number; height: number } => {
  const height = rows.length
  const width = rows[0]!.length
  const pixels = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = rows[y]![x]!
      const i = (y * width + x) * 4
      if (v === W) {
        pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255; pixels[i + 3] = 255
      } else if (v === B) {
        pixels[i] = 0; pixels[i + 1] = 0; pixels[i + 2] = 0; pixels[i + 3] = 255
      } else if (v === R) {
        pixels[i] = 255; pixels[i + 1] = 0; pixels[i + 2] = 0; pixels[i + 3] = 255
      }
    }
  }
  return { pixels, width, height }
}

const pixelAt = (
  pixels: Uint8Array, width: number, x: number, y: number,
): [number, number, number, number] => {
  const i = (y * width + x) * 4
  return [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!, pixels[i + 3]!]
}

const RED_BYTES = colorRGBAToBytes({ r: 1, g: 0, b: 0, a: 1 })
const RED_LINEAR = { r: 1, g: 0, b: 0, a: 1 }

describe('runScanlineFill — solid bucket fill primitive', () => {
  it('fills the interior of an enclosed black rectangle, leaves border untouched', () => {
    // Required visual fixture #1 from the spec: 5x5 enclosed white square.
    const { pixels, width, height } = makeImage([
      [B, B, B, B, B],
      [B, W, W, W, B],
      [B, W, W, W, B],
      [B, W, W, W, B],
      [B, B, B, B, B],
    ])
    const result = runScanlineFill({
      pixels, width, height,
      startX: 2, startY: 2,
      replacement: RED_BYTES,
      tolerance: 24,
      connectivity: 'four-way',
      constraint: { kind: 'none' },
      maxPixels: 1024,
    })
    expect(result.changedPixelCount).toBe(9)
    expect(result.bounds).toEqual({ x: 1, y: 1, width: 3, height: 3 })
    // Inside is now red.
    expect(pixelAt(pixels, width, 2, 2)).toEqual([255, 0, 0, 255])
    expect(pixelAt(pixels, width, 1, 1)).toEqual([255, 0, 0, 255])
    // Border untouched.
    expect(pixelAt(pixels, width, 0, 0)).toEqual([0, 0, 0, 255])
    expect(pixelAt(pixels, width, 4, 4)).toEqual([0, 0, 0, 255])
    expect(pixelAt(pixels, width, 2, 0)).toEqual([0, 0, 0, 255])
  })

  it('returns replacement_matches_target without mutating when colors match within tolerance', () => {
    const { pixels, width, height } = makeImage([
      [R, R],
      [R, R],
    ])
    const before = new Uint8Array(pixels)
    const result = runScanlineFill({
      pixels, width, height,
      startX: 0, startY: 0,
      replacement: RED_BYTES,
      tolerance: 24,
      connectivity: 'four-way',
      constraint: { kind: 'none' },
      maxPixels: 1024,
    })
    expect(result.changedPixelCount).toBe(0)
    expect(result.skippedReason).toBe('replacement_matches_target')
    expect(pixels).toEqual(before)
  })

  it('returns outside_bounds when seed is outside the buffer', () => {
    const { pixels, width, height } = makeImage([[W]])
    const result = runScanlineFill({
      pixels, width, height,
      startX: 5, startY: 5,
      replacement: RED_BYTES,
      tolerance: 24,
      connectivity: 'four-way',
      constraint: { kind: 'none' },
      maxPixels: 1024,
    })
    expect(result.changedPixelCount).toBe(0)
    expect(result.skippedReason).toBe('outside_bounds')
  })

  it('rejects NaN seed coordinates as outside_bounds', () => {
    const { pixels, width, height } = makeImage([[W]])
    const result = runScanlineFill({
      pixels, width, height,
      startX: Number.NaN, startY: 0,
      replacement: RED_BYTES,
      tolerance: 24,
      connectivity: 'four-way',
      constraint: { kind: 'none' },
      maxPixels: 1024,
    })
    expect(result.skippedReason).toBe('outside_bounds')
  })

  it('respects tolerance — anti-aliased boundary does not leak', () => {
    // Vertical AA boundary: column 0 = white, column 1 = mid-gray (128),
    // column 2 = black. With tol=24 a fill seeded in white must not cross
    // the gray boundary.
    const width = 3, height = 3
    const pixels = new Uint8Array(width * height * 4)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4
        if (x === 0) {
          pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255; pixels[i + 3] = 255
        } else if (x === 1) {
          pixels[i] = 128; pixels[i + 1] = 128; pixels[i + 2] = 128; pixels[i + 3] = 255
        } else {
          pixels[i] = 0; pixels[i + 1] = 0; pixels[i + 2] = 0; pixels[i + 3] = 255
        }
      }
    }
    const result = runScanlineFill({
      pixels, width, height,
      startX: 0, startY: 0,
      replacement: RED_BYTES,
      tolerance: 18,
      connectivity: 'four-way',
      constraint: { kind: 'none' },
      maxPixels: 1024,
    })
    expect(result.changedPixelCount).toBe(3)
    // Column 0 is red.
    expect(pixelAt(pixels, width, 0, 0)).toEqual([255, 0, 0, 255])
    // Column 1 (gray) untouched.
    expect(pixelAt(pixels, width, 1, 0)).toEqual([128, 128, 128, 255])
    // Column 2 (black) untouched.
    expect(pixelAt(pixels, width, 2, 0)).toEqual([0, 0, 0, 255])
  })

  it('forgiving tolerance crosses anti-aliased gray boundary', () => {
    const width = 3, height = 1
    const pixels = new Uint8Array(width * height * 4)
    pixels.set([255, 255, 255, 255], 0)
    pixels.set([128, 128, 128, 255], 4)
    pixels.set([0, 0, 0, 255], 8)
    const result = runScanlineFill({
      pixels, width, height,
      startX: 0, startY: 0,
      replacement: RED_BYTES,
      tolerance: 200,
      connectivity: 'four-way',
      constraint: { kind: 'none' },
      maxPixels: 1024,
    })
    expect(result.changedPixelCount).toBeGreaterThanOrEqual(2)
  })

  it('four-way connectivity does NOT leak through a 1-pixel diagonal gap', () => {
    // Required visual fixture #3 — diagonal gap.
    // Two filled regions touch only at a single diagonal corner; four-way
    // must treat them as separate.
    const { pixels, width, height } = makeImage([
      [W, W, B, B, B],
      [W, W, B, B, B],
      [B, B, W, W, W],
      [B, B, W, W, W],
      [B, B, W, W, W],
    ])
    const result = runScanlineFill({
      pixels, width, height,
      startX: 0, startY: 0,
      replacement: RED_BYTES,
      tolerance: 24,
      connectivity: 'four-way',
      constraint: { kind: 'none' },
      maxPixels: 1024,
    })
    // Only the top-left 2x2 white region should fill.
    expect(result.changedPixelCount).toBe(4)
    // Bottom-right white region untouched.
    expect(pixelAt(pixels, width, 4, 4)).toEqual([255, 255, 255, 255])
  })

  it('eight-way connectivity DOES leak through a 1-pixel diagonal gap', () => {
    const { pixels, width, height } = makeImage([
      [W, W, B, B, B],
      [W, W, B, B, B],
      [B, B, W, W, W],
      [B, B, W, W, W],
      [B, B, W, W, W],
    ])
    const result = runScanlineFill({
      pixels, width, height,
      startX: 0, startY: 0,
      replacement: RED_BYTES,
      tolerance: 24,
      connectivity: 'eight-way',
      constraint: { kind: 'none' },
      maxPixels: 1024,
    })
    // Both 2x2 + 3x3 white regions are reachable via the diagonal hop.
    expect(result.changedPixelCount).toBe(4 + 9)
    expect(pixelAt(pixels, width, 4, 4)).toEqual([255, 0, 0, 255])
  })

  it('respects an alpha-mask constraint — fill stays inside masked region', () => {
    // Required visual fixture #4 — masked fill.
    // 5x5 fully-white canvas, mask permits a centered 3x3 cross.
    const width = 5, height = 5
    const pixels = new Uint8Array(width * height * 4)
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255; pixels[i + 3] = 255
    }
    const alpha = new Uint8Array(width * height)
    const allow = (x: number, y: number) => { alpha[y * width + x] = 255 }
    // 3x3 centered region (1..3, 1..3).
    for (let y = 1; y <= 3; y++) {
      for (let x = 1; x <= 3; x++) allow(x, y)
    }
    const result = runScanlineFill({
      pixels, width, height,
      startX: 2, startY: 2,
      replacement: RED_BYTES,
      tolerance: 24,
      connectivity: 'four-way',
      constraint: { kind: 'alpha-mask', width, height, alpha, threshold: 128 },
      maxPixels: 1024,
    })
    expect(result.changedPixelCount).toBe(9)
    expect(pixelAt(pixels, width, 0, 0)).toEqual([255, 255, 255, 255])
    expect(pixelAt(pixels, width, 2, 2)).toEqual([255, 0, 0, 255])
    expect(pixelAt(pixels, width, 1, 1)).toEqual([255, 0, 0, 255])
  })

  it('returns blocked_by_constraint if the seed itself is masked off', () => {
    const width = 3, height = 3
    const pixels = new Uint8Array(width * height * 4).fill(255)
    const alpha = new Uint8Array(width * height) // all zero
    const before = new Uint8Array(pixels)
    const result = runScanlineFill({
      pixels, width, height,
      startX: 1, startY: 1,
      replacement: RED_BYTES,
      tolerance: 24,
      connectivity: 'four-way',
      constraint: { kind: 'alpha-mask', width, height, alpha, threshold: 128 },
      maxPixels: 1024,
    })
    expect(result.skippedReason).toBe('blocked_by_constraint')
    expect(pixels).toEqual(before)
  })

  it('returns max_pixels_exceeded and aborts early when the cap is hit', () => {
    // 32x32 all white, cap of 10 pixels.
    const width = 32, height = 32
    const pixels = new Uint8Array(width * height * 4).fill(255)
    const result = runScanlineFill({
      pixels, width, height,
      startX: 0, startY: 0,
      replacement: RED_BYTES,
      tolerance: 24,
      connectivity: 'four-way',
      constraint: { kind: 'none' },
      maxPixels: 10,
    })
    expect(result.changedPixelCount).toBe(0)
    expect(result.bounds).toBeNull()
    expect(result.skippedReason).toBe('max_pixels_exceeded')
  })

  it('handles a large fill (256x256) without recursion stack overflow', () => {
    const width = 256, height = 256
    const pixels = new Uint8Array(width * height * 4).fill(255)
    const result = runScanlineFill({
      pixels, width, height,
      startX: 0, startY: 0,
      replacement: RED_BYTES,
      tolerance: 24,
      connectivity: 'four-way',
      constraint: { kind: 'none' },
      maxPixels: width * height,
    })
    expect(result.changedPixelCount).toBe(width * height)
    expect(result.bounds).toEqual({ x: 0, y: 0, width, height })
  })

  it('binary-mask constraint blocks pixels with zero values', () => {
    const width = 3, height = 1
    const pixels = new Uint8Array(width * height * 4).fill(255)
    const data = new Uint8Array([1, 0, 1])
    const result = runScanlineFill({
      pixels, width, height,
      startX: 0, startY: 0,
      replacement: RED_BYTES,
      tolerance: 24,
      connectivity: 'four-way',
      constraint: { kind: 'binary-mask', width, height, data },
      maxPixels: 1024,
    })
    // Seed at (0,0) is allowed. Pixel 1 is blocked. Pixel 2 is unreachable
    // because pixel 1 stops the scan.
    expect(result.changedPixelCount).toBe(1)
    expect(pixelAt(pixels, width, 0, 0)).toEqual([255, 0, 0, 255])
    expect(pixelAt(pixels, width, 1, 0)).toEqual([255, 255, 255, 255])
    expect(pixelAt(pixels, width, 2, 0)).toEqual([255, 255, 255, 255])
  })

  it('produces deterministic results across runs', () => {
    // Run the same fill twice and confirm both results agree byte-for-byte.
    const build = () => makeImage([
      [B, B, B, B, B],
      [B, W, W, W, B],
      [B, W, B, W, B],
      [B, W, W, W, B],
      [B, B, B, B, B],
    ])
    const a = build()
    const b = build()
    runScanlineFill({
      pixels: a.pixels, width: a.width, height: a.height,
      startX: 1, startY: 1,
      replacement: RED_BYTES, tolerance: 24,
      connectivity: 'four-way', constraint: { kind: 'none' },
      maxPixels: 1024,
    })
    runScanlineFill({
      pixels: b.pixels, width: b.width, height: b.height,
      startX: 1, startY: 1,
      replacement: RED_BYTES, tolerance: 24,
      connectivity: 'four-way', constraint: { kind: 'none' },
      maxPixels: 1024,
    })
    expect(a.pixels).toEqual(b.pixels)
  })

  it('colorRGBAToBytes clamps and rounds normalized RGBA inputs', () => {
    expect(colorRGBAToBytes(RED_LINEAR)).toEqual({ r: 255, g: 0, b: 0, a: 255 })
    expect(colorRGBAToBytes({ r: -0.5, g: 2, b: 0.5, a: 0.999 }))
      .toEqual({ r: 0, g: 255, b: 128, a: 255 })
  })

  describe('edgeExpand post-pass', () => {
    // 1xN row: white interior — 230 — 200 — 150 — 0 (black line).
    // With strict tolerance=24, only the white pixel matches (230 is
    // delta 25, just outside). AA pixels at 230 / 200 / 150 form the
    // halo; 0 is the line. Soft tolerance 96 should eat 230 (delta 25)
    // and 200 (delta 55) over successive passes but leave 150
    // (delta 105) and 0 (delta 255) — i.e. eat the halo but not the line.
    const buildAARow = (): { pixels: Uint8Array; width: number; height: number } => {
      const width = 5, height = 1
      const pixels = new Uint8Array(width * height * 4)
      const row = [255, 230, 200, 150, 0]
      for (let x = 0; x < width; x++) {
        const v = row[x]!
        const i = x * 4
        pixels[i] = v; pixels[i + 1] = v; pixels[i + 2] = v; pixels[i + 3] = 255
      }
      return { pixels, width, height }
    }

    it('does NOT change the strict-tolerance result when edgeExpand is omitted (spec default)', () => {
      const { pixels, width, height } = buildAARow()
      const result = runScanlineFill({
        pixels, width, height,
        startX: 0, startY: 0,
        replacement: RED_BYTES,
        tolerance: 24,
        connectivity: 'four-way',
        constraint: { kind: 'none' },
        maxPixels: 1024,
      })
      expect(result.changedPixelCount).toBe(1)
      // Halo + line untouched.
      expect(pixelAt(pixels, width, 1, 0)).toEqual([230, 230, 230, 255])
      expect(pixelAt(pixels, width, 2, 0)).toEqual([200, 200, 200, 255])
      expect(pixelAt(pixels, width, 4, 0)).toEqual([0, 0, 0, 255])
    })

    it('absorbs the AA halo when edgeExpand=1 without touching the line', () => {
      const { pixels, width, height } = buildAARow()
      const result = runScanlineFill({
        pixels, width, height,
        startX: 0, startY: 0,
        replacement: RED_BYTES,
        tolerance: 24,
        connectivity: 'four-way',
        constraint: { kind: 'none' },
        maxPixels: 1024,
        edgeExpand: 1,
      })
      // Seed (255) + halo @ 230 = 2 pixels.
      expect(result.changedPixelCount).toBe(2)
      expect(pixelAt(pixels, width, 0, 0)).toEqual([255, 0, 0, 255])
      expect(pixelAt(pixels, width, 1, 0)).toEqual([255, 0, 0, 255])
      // 200 is delta 55 from 255 — within soft tolerance 96. But it's
      // NOT adjacent to the original fill (which only includes index 0)
      // until pass 2, so a single pass leaves it.
      expect(pixelAt(pixels, width, 2, 0)).toEqual([200, 200, 200, 255])
      expect(pixelAt(pixels, width, 4, 0)).toEqual([0, 0, 0, 255])
    })

    it('absorbs deeper halo when edgeExpand=2 but still stops at the line', () => {
      const { pixels, width, height } = buildAARow()
      const result = runScanlineFill({
        pixels, width, height,
        startX: 0, startY: 0,
        replacement: RED_BYTES,
        tolerance: 24,
        connectivity: 'four-way',
        constraint: { kind: 'none' },
        maxPixels: 1024,
        edgeExpand: 2,
      })
      // Pass 1 absorbs 230 (delta 25, adjacent to 255). Pass 2 absorbs
      // 200 (delta 55, now adjacent to the freshly-filled 230). 150 is
      // delta 105 — outside soft tolerance 96 — so the algorithm stops.
      expect(result.changedPixelCount).toBe(3)
      expect(pixelAt(pixels, width, 2, 0)).toEqual([255, 0, 0, 255])
      expect(pixelAt(pixels, width, 3, 0)).toEqual([150, 150, 150, 255])
      expect(pixelAt(pixels, width, 4, 0)).toEqual([0, 0, 0, 255])
    })

    it('respects the constraint mask during expansion', () => {
      const width = 5, height = 1
      const pixels = new Uint8Array(width * height * 4)
      // White everywhere — without a mask edgeExpand would fill the
      // whole row.
      for (let x = 0; x < width; x++) {
        const i = x * 4
        pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255; pixels[i + 3] = 255
      }
      // Mask only allows x=0 and x=1.
      const data = new Uint8Array([1, 1, 0, 0, 0])
      const result = runScanlineFill({
        pixels, width, height,
        startX: 0, startY: 0,
        replacement: RED_BYTES,
        tolerance: 24,
        connectivity: 'four-way',
        constraint: { kind: 'binary-mask', width, height, data },
        maxPixels: 1024,
        edgeExpand: 5,
      })
      // Mask hits before edge-expand can leak.
      expect(result.changedPixelCount).toBe(2)
      expect(pixelAt(pixels, width, 1, 0)).toEqual([255, 0, 0, 255])
      expect(pixelAt(pixels, width, 2, 0)).toEqual([255, 255, 255, 255])
    })

    it('clamps gracefully (no failure) when expansion would push past maxPixels', () => {
      // 4x4 white canvas with maxPixels=12 — main fill produces 16,
      // which would exceed... actually 16 > 12. Let me pick numbers
      // where main fill fits but expansion would push over.
      // Better: 3 white pixels in a row + 2 AA halo pixels on the right.
      // tolerance=24 fills the 3 white. edgeExpand=10 with maxPixels=4
      // should fill 1 halo pixel (changedPixelCount=4) and stop.
      const width = 6, height = 1
      const pixels = new Uint8Array(width * height * 4)
      const row = [255, 255, 255, 230, 200, 150]
      for (let x = 0; x < width; x++) {
        const v = row[x]!
        const i = x * 4
        pixels[i] = v; pixels[i + 1] = v; pixels[i + 2] = v; pixels[i + 3] = 255
      }
      const result = runScanlineFill({
        pixels, width, height,
        startX: 0, startY: 0,
        replacement: RED_BYTES,
        tolerance: 24,
        connectivity: 'four-way',
        constraint: { kind: 'none' },
        maxPixels: 4,
        edgeExpand: 10,
      })
      expect(result.changedPixelCount).toBe(4)
      expect(pixelAt(pixels, width, 0, 0)).toEqual([255, 0, 0, 255])
      expect(pixelAt(pixels, width, 3, 0)).toEqual([255, 0, 0, 255])
      // x=4 (200) NOT filled because cap was hit.
      expect(pixelAt(pixels, width, 4, 0)).toEqual([200, 200, 200, 255])
    })

    it('returns the same dirty bounds as a strict fill plus the expansion halo', () => {
      const { pixels, width, height } = buildAARow()
      const result = runScanlineFill({
        pixels, width, height,
        startX: 0, startY: 0,
        replacement: RED_BYTES,
        tolerance: 24,
        connectivity: 'four-way',
        constraint: { kind: 'none' },
        maxPixels: 1024,
        edgeExpand: 2,
      })
      // Three pixels at x=0,1,2, y=0.
      expect(result.bounds).toEqual({ x: 0, y: 0, width: 3, height: 1 })
    })

    it('absorbs a realistic pen-stroke AA gradient with the demo defaults', () => {
      // Profile typical of a soft pen / pencil brush: the 1-px gradient
      // fades 255 → 220 → 180 → 130 → 80 → 0. Strict tolerance=24 only
      // matches 255 (delta 35 to 220 is already past). The demo passes
      // edgeExpand=2 + edgeExpandTolerance=128 so we should eat the
      // 220 and 180 halo and stop at 130 (delta 125, just inside) — wait,
      // 255-130=125 ≤ 128, so 130 is absorbed too. Actually:
      //   - 220: delta 35 ≤ 128 ✓
      //   - 180: delta 75 ≤ 128 ✓
      //   - 130: delta 125 ≤ 128 ✓
      //   - 80: delta 175 > 128 ✗
      //   - 0: delta 255 > 128 ✗
      // With 2 expansion passes we reach as deep as the 4th pixel from
      // the seed (since each pass dilates by 1).
      const width = 7, height = 1
      const pixels = new Uint8Array(width * height * 4)
      const row = [255, 255, 220, 180, 130, 80, 0]
      for (let x = 0; x < width; x++) {
        const v = row[x]!
        const i = x * 4
        pixels[i] = v; pixels[i + 1] = v; pixels[i + 2] = v; pixels[i + 3] = 255
      }
      const result = runScanlineFill({
        pixels, width, height,
        startX: 0, startY: 0,
        replacement: RED_BYTES,
        tolerance: 24,
        connectivity: 'four-way',
        constraint: { kind: 'none' },
        maxPixels: 1024,
        edgeExpand: 2,
        edgeExpandTolerance: 128,
      })
      // Strict pass fills x=0 and x=1 (both 255).
      // Pass 1 absorbs x=2 (220, adjacent to 255).
      // Pass 2 absorbs x=3 (180, adjacent to freshly-filled 220).
      // x=4 (130) is reachable via tolerance but no longer adjacent
      // until a hypothetical pass 3, so 2 passes leaves it as halo.
      expect(result.changedPixelCount).toBe(4)
      expect(pixelAt(pixels, width, 3, 0)).toEqual([255, 0, 0, 255])
      expect(pixelAt(pixels, width, 4, 0)).toEqual([130, 130, 130, 255])
      expect(pixelAt(pixels, width, 5, 0)).toEqual([80, 80, 80, 255])
      expect(pixelAt(pixels, width, 6, 0)).toEqual([0, 0, 0, 255])
    })
  })
})
