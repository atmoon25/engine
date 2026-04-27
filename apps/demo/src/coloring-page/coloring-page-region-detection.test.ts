import { describe, it, expect } from 'vitest'
import {
  COLORING_PAGE_REGION_DEFAULTS,
  detectRegionsFromRGBA,
  RegionDetectionCancelledError,
  type DetectionPhase,
} from './coloring-page-region-detection.js'
import { buildAlphaKeyedLineArtRGBA } from './coloring-page-region-preprocessor.js'

const BLACK = [0, 0, 0, 255] as const
const WHITE = [255, 255, 255, 255] as const

/**
 * Helper: build an RGBA8 buffer from a string-art grid where each
 * character is one pixel. `B` = black (line), `W` = white (colorable).
 * Whitespace between rows is stripped.
 */
const grid = (rows: readonly string[]): {
  rgba: Uint8Array; width: number; height: number;
} => {
  const cleaned = rows.map(r => r.replace(/\s+/g, ''))
  const width = cleaned[0]!.length
  const height = cleaned.length
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    const row = cleaned[y]!
    for (let x = 0; x < width; x++) {
      const c = row[x]!
      const px = (y * width + x) * 4
      const color = c === 'B' ? BLACK : WHITE
      rgba[px] = color[0]
      rgba[px + 1] = color[1]
      rgba[px + 2] = color[2]
      rgba[px + 3] = color[3]
    }
  }
  return { rgba, width, height }
}

describe('detectRegionsFromRGBA', () => {
  it('separates connected colorable regions and treats line pixels as 0', () => {
    // 5x6 fixture: a 2x2 white block, a black-line frame around it,
    // and a separate single white pixel two pixels away. The gap is
    // wide enough that 8-way connectivity does not merge them.
    //   B B B B B B
    //   B W W B B B
    //   B W W B B B
    //   B B B B B B
    //   B B B B W B
    //   B B B B B B
    const { rgba, width, height } = grid([
      'BBBBBB',
      'BWWBBB',
      'BWWBBB',
      'BBBBBB',
      'BBBBWB',
      'BBBBBB',
    ])
    const result = detectRegionsFromRGBA(rgba, width, height)
    expect(result.imageWidth).toBe(6)
    expect(result.imageHeight).toBe(6)
    expect(result.regionCount).toBe(2)
    // Region map: 2x2 white block in the upper-left = region 1.
    expect(result.regionMapData[1 * 6 + 1]).toBe(1)
    expect(result.regionMapData[1 * 6 + 2]).toBe(1)
    expect(result.regionMapData[2 * 6 + 1]).toBe(1)
    expect(result.regionMapData[2 * 6 + 2]).toBe(1)
    // Single white pixel in row 4 = region 2.
    expect(result.regionMapData[4 * 6 + 4]).toBe(2)
    // Frame is region 0.
    expect(result.regionMapData[0 * 6 + 0]).toBe(0)
    expect(result.regionMapData[5 * 6 + 5]).toBe(0)
    // lineMask: 1 wherever it's a black pixel.
    expect(result.lineMask[0 * 6 + 0]).toBe(1)
    expect(result.lineMask[1 * 6 + 1]).toBe(0)
  })

  it('region ids start at 1 (0 reserved for REGION_NONE)', () => {
    const { rgba, width, height } = grid([
      'BBBB',
      'BWWB',
      'BBBB',
    ])
    const result = detectRegionsFromRGBA(rgba, width, height)
    expect(result.regionCount).toBe(1)
    // Every colorable pixel must have id >= 1.
    for (let i = 0; i < result.regionMapData.length; i++) {
      if (result.lineMask[i] === 0) {
        expect(result.regionMapData[i]).toBeGreaterThanOrEqual(1)
      } else {
        expect(result.regionMapData[i]).toBe(0)
      }
    }
    // regionBounds includes only positive ids.
    expect(result.regionBounds.every(b => b.regionId >= 1)).toBe(true)
  })

  it('default eight-way connectivity merges diagonal neighbors', () => {
    // Two white pixels touching only at a diagonal corner. With
    // eight-way they're one region; four-way would split them.
    //   W B
    //   B W
    const { rgba, width, height } = grid([
      'WB',
      'BW',
    ])
    const eight = detectRegionsFromRGBA(rgba, width, height)
    expect(eight.regionCount).toBe(1)
    const four = detectRegionsFromRGBA(rgba, width, height, { connectivity: 'four-way' })
    expect(four.regionCount).toBe(2)
  })

  it('computes per-region bounds correctly', () => {
    const { rgba, width, height } = grid([
      'BBBBBB',
      'BWWBWB',
      'BWWBWB',
      'BBBBWB',
      'BBBBBB',
    ])
    const result = detectRegionsFromRGBA(rgba, width, height)
    expect(result.regionCount).toBe(2)
    const r1 = result.regionBounds.find(b => b.regionId === 1)!
    expect(r1.minX).toBe(1); expect(r1.maxX).toBe(2)
    expect(r1.minY).toBe(1); expect(r1.maxY).toBe(2)
    const r2 = result.regionBounds.find(b => b.regionId === 2)!
    expect(r2.minX).toBe(4); expect(r2.maxX).toBe(4)
    expect(r2.minY).toBe(1); expect(r2.maxY).toBe(3)
  })

  it('emits a fresh version stamp on every call', () => {
    const a = detectRegionsFromRGBA(grid(['BWB']).rgba, 3, 1)
    const b = detectRegionsFromRGBA(grid(['BWB']).rgba, 3, 1)
    expect(a.version).not.toBe(b.version)
  })

  it('uses Drawtopia-derived defaults', () => {
    expect(COLORING_PAGE_REGION_DEFAULTS.alphaThreshold).toBe(80)
    expect(COLORING_PAGE_REGION_DEFAULTS.darkThreshold).toBe(180)
    expect(COLORING_PAGE_REGION_DEFAULTS.maskDilationRadius).toBe(2)
    expect(COLORING_PAGE_REGION_DEFAULTS.nearestRegionMaxRadius).toBe(20)
    expect(COLORING_PAGE_REGION_DEFAULTS.maxCachedMasks).toBe(8)
    expect(COLORING_PAGE_REGION_DEFAULTS.imageSmoothingEnabled).toBe(false)
    expect(COLORING_PAGE_REGION_DEFAULTS.connectivity).toBe('eight-way')
  })

  it('rejects ill-formed inputs', () => {
    expect(() => detectRegionsFromRGBA(new Uint8Array(0), 0, 0)).toThrow()
    expect(() => detectRegionsFromRGBA(new Uint8Array(3), 1, 1)).toThrow()
  })

  describe('runtime hooks', () => {
    /** Build a moderately sized buffer so all three passes get a chance
     * to fire their progress checkpoint at least once. */
    const buildBuffer = (w: number, h: number): Uint8Array => {
      const buf = new Uint8Array(w * h * 4)
      // Simple checkerboard-ish pattern to create at least a couple
      // of regions.
      for (let i = 0; i < w * h; i++) {
        const isLine = (i % 7 === 0)
        const px = i * 4
        if (isLine) {
          buf[px] = 0; buf[px + 1] = 0; buf[px + 2] = 0; buf[px + 3] = 255
        } else {
          buf[px] = 255; buf[px + 1] = 255; buf[px + 2] = 255; buf[px + 3] = 255
        }
      }
      return buf
    }

    it('reports progress for all three phases when onProgress is supplied', () => {
      const w = 8, h = 8
      const buf = buildBuffer(w, h)
      const phases = new Set<DetectionPhase>()
      detectRegionsFromRGBA(buf, w, h, undefined, {
        onProgress: (p) => {
          expect(p.total).toBe(w * h)
          expect(p.completed).toBeGreaterThan(0)
          expect(p.completed).toBeLessThanOrEqual(p.total)
          phases.add(p.phase)
        },
      })
      expect(phases.has('classify')).toBe(true)
      expect(phases.has('union')).toBe(true)
      expect(phases.has('assign')).toBe(true)
    })

    it('throws RegionDetectionCancelledError when isCancelled returns true', () => {
      const w = 8, h = 8
      const buf = buildBuffer(w, h)
      let count = 0
      expect(() => detectRegionsFromRGBA(buf, w, h, undefined, {
        // Trip cancellation after the first checkpoint of pass 1.
        isCancelled: () => { count++; return count > 1 },
      })).toThrow(RegionDetectionCancelledError)
    })

    it('hooks default to no-op (algorithm output unchanged)', () => {
      const w = 4, h = 4
      const buf = buildBuffer(w, h)
      const a = detectRegionsFromRGBA(buf, w, h)
      const b = detectRegionsFromRGBA(buf, w, h, undefined, {})
      expect(a.regionCount).toBe(b.regionCount)
      expect(Array.from(a.regionMapData)).toEqual(Array.from(b.regionMapData))
    })
  })
})

describe('buildAlphaKeyedLineArtRGBA', () => {
  /** Helper: build a 1x4 buffer of black, white, mid-grey, half-alpha-grey. */
  const buildSample = (): Uint8Array => {
    const buf = new Uint8Array(4 * 4)
    // px0: pure black, opaque
    buf[0] = 0; buf[1] = 0; buf[2] = 0; buf[3] = 255
    // px1: pure white, opaque
    buf[4] = 255; buf[5] = 255; buf[6] = 255; buf[7] = 255
    // px2: 50% grey, opaque
    buf[8] = 128; buf[9] = 128; buf[10] = 128; buf[11] = 255
    // px3: pure black, half input alpha
    buf[12] = 0; buf[13] = 0; buf[14] = 0; buf[15] = 128
    return buf
  }

  it('keys white background to transparent', () => {
    const out = buildAlphaKeyedLineArtRGBA(buildSample())
    expect(out[7]).toBe(0) // white alpha → 0
  })

  it('leaves dark outline pixels fully opaque', () => {
    const out = buildAlphaKeyedLineArtRGBA(buildSample())
    expect(out[3]).toBe(255) // pure-black opaque-input alpha → 255
  })

  it('produces semi-transparent output for mid-grey edges', () => {
    const out = buildAlphaKeyedLineArtRGBA(buildSample())
    // mid-grey luminance ~128, so output alpha ~127.
    expect(out[11]).toBeGreaterThan(120)
    expect(out[11]).toBeLessThan(135)
  })

  it('respects pre-keyed input alpha (no double-keying)', () => {
    const out = buildAlphaKeyedLineArtRGBA(buildSample())
    // px3: black with half input alpha → output alpha ~ 255 * 0.5 = 128.
    expect(out[15]).toBeGreaterThan(120)
    expect(out[15]).toBeLessThan(135)
  })

  it('preserves the original RGB so colored line art keeps its color', () => {
    // Sepia-toned line: warm dark color on white.
    const buf = new Uint8Array([
      80, 50, 30, 255,    // dark sepia line pixel
      255, 255, 255, 255, // white background
    ])
    const out = buildAlphaKeyedLineArtRGBA(buf)
    expect(out[0]).toBe(80)
    expect(out[1]).toBe(50)
    expect(out[2]).toBe(30)
    // Sepia line stays mostly opaque.
    expect(out[3]).toBeGreaterThan(190)
    // White stays transparent.
    expect(out[7]).toBe(0)
  })

  it('does not modify the input buffer', () => {
    const buf = buildSample()
    const snapshot = new Uint8Array(buf)
    buildAlphaKeyedLineArtRGBA(buf)
    expect(Array.from(buf)).toEqual(Array.from(snapshot))
  })
})
