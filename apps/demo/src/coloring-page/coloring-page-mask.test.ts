import { describe, it, expect } from 'vitest'
import { detectRegionsFromRGBA } from './coloring-page-region-detection.js'
import {
  buildExpandedRegionMask,
  findNearestRegion,
  findRepresentativePixelInRegion,
} from './coloring-page-mask.js'
import { ExpandedMaskCache, expandedMaskCacheKey } from './coloring-page-cache.js'

const BLACK = [0, 0, 0, 255] as const
const WHITE = [255, 255, 255, 255] as const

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

describe('buildExpandedRegionMask', () => {
  it('returns the strict region when dilationRadius=0', () => {
    const { rgba, width, height } = grid([
      'BBBBB',
      'BWWBB',
      'BBBBB',
    ])
    const data = detectRegionsFromRGBA(rgba, width, height)
    const mask = buildExpandedRegionMask({
      regionData: data, regionId: 1, dilationRadius: 0,
    })
    expect(mask.length).toBe(width * height)
    expect(mask[1 * 5 + 1]).toBe(1) // strict region pixel
    expect(mask[1 * 5 + 2]).toBe(1) // strict region pixel
    expect(mask[0 * 5 + 0]).toBe(0) // line, not in strict region
  })

  it('boundary-aware: dilation enters line pixels but never crosses into another positive region', () => {
    // Three 3x4 sub-regions stacked horizontally, separated by a single
    // black column on each side:
    //   AAALBBB
    //   AAALBBB
    //   AAALBBB
    //
    // Region A pixels are columns 0..2; line is column 3; region B is
    // columns 4..6.
    const { rgba, width, height } = grid([
      'WWWBWWW',
      'WWWBWWW',
      'WWWBWWW',
    ])
    const data = detectRegionsFromRGBA(rgba, width, height)
    expect(data.regionCount).toBe(2)
    // Validate which id corresponds to A (left half).
    const aId = data.regionMapData[0]!
    const bId = data.regionMapData[6]!
    expect(aId).toBeGreaterThan(0)
    expect(bId).toBeGreaterThan(0)
    expect(aId).not.toBe(bId)

    // Dilate A by radius 2 — wide enough to reach into B if no
    // boundary check were applied.
    const mask = buildExpandedRegionMask({
      regionData: data, regionId: aId, dilationRadius: 2,
    })
    // A pixels included.
    expect(mask[0 * width + 0]).toBe(1)
    expect(mask[0 * width + 2]).toBe(1)
    // Line column included (line allows expansion).
    expect(mask[0 * width + 3]).toBe(1)
    // B pixels excluded — boundary-aware gate refuses to cross.
    expect(mask[0 * width + 4]).toBe(0)
    expect(mask[0 * width + 5]).toBe(0)
    expect(mask[0 * width + 6]).toBe(0)
  })

  it('rejects regionId 0 and negative ids', () => {
    const { rgba, width, height } = grid(['BWB'])
    const data = detectRegionsFromRGBA(rgba, width, height)
    expect(() => buildExpandedRegionMask({
      regionData: data, regionId: 0,
    })).toThrow()
    expect(() => buildExpandedRegionMask({
      regionData: data, regionId: -1,
    })).toThrow()
  })
})

describe('findNearestRegion', () => {
  it('returns the region id directly when the point is already inside a region', () => {
    const { rgba, width, height } = grid([
      'BBBBB',
      'BWWBB',
      'BBBBB',
    ])
    const data = detectRegionsFromRGBA(rgba, width, height)
    expect(findNearestRegion({
      regionData: data, point: { x: 1, y: 1 },
    })).toBe(1)
  })

  it('returns a neighboring region id when the point is on a black line within radius', () => {
    const { rgba, width, height } = grid([
      'WWWBWWW',
      'WWWBWWW',
      'WWWBWWW',
    ])
    const data = detectRegionsFromRGBA(rgba, width, height)
    // Tap on the line column.
    const id = findNearestRegion({
      regionData: data, point: { x: 3, y: 1 }, maxRadius: 2,
    })
    expect(id).toBeGreaterThan(0)
    expect([data.regionMapData[0]!, data.regionMapData[6]!]).toContain(id)
  })

  it('returns 0 when no region is within maxRadius', () => {
    const { rgba, width, height } = grid([
      'BBBBB',
      'BBBBB',
      'BBWBB',
      'BBBBB',
      'BBBBB',
    ])
    const data = detectRegionsFromRGBA(rgba, width, height)
    // Tap far from the only colorable pixel; maxRadius=0 forces a hit
    // at exactly the tapped pixel.
    expect(findNearestRegion({
      regionData: data, point: { x: 0, y: 0 }, maxRadius: 0,
    })).toBe(0)
  })

  it('returns 0 for NaN coordinates without crashing', () => {
    const { rgba, width, height } = grid(['BWB'])
    const data = detectRegionsFromRGBA(rgba, width, height)
    expect(findNearestRegion({
      regionData: data, point: { x: Number.NaN, y: 0 },
    })).toBe(0)
  })
})

describe('findRepresentativePixelInRegion', () => {
  it('returns a pixel that actually belongs to the region', () => {
    const { rgba, width, height } = grid([
      'BBBBB',
      'BWWBB',
      'BWWBB',
      'BBBBB',
    ])
    const data = detectRegionsFromRGBA(rgba, width, height)
    const p = findRepresentativePixelInRegion(data, 1)
    expect(p).not.toBeNull()
    if (!p) return
    expect(data.regionMapData[p.y * width + p.x]).toBe(1)
  })

  it('returns null for an unknown region id', () => {
    const { rgba, width, height } = grid(['BWB'])
    const data = detectRegionsFromRGBA(rgba, width, height)
    expect(findRepresentativePixelInRegion(data, 99)).toBeNull()
  })
})

describe('ExpandedMaskCache', () => {
  it('returns undefined for misses and stores up to capacity', () => {
    const cache = new ExpandedMaskCache(3)
    expect(cache.get({ version: 1, regionId: 1, dilationRadius: 2, width: 4, height: 4 })).toBeUndefined()
    cache.set({ version: 1, regionId: 1, dilationRadius: 2, width: 4, height: 4 }, new Uint8Array(16))
    cache.set({ version: 1, regionId: 2, dilationRadius: 2, width: 4, height: 4 }, new Uint8Array(16))
    cache.set({ version: 1, regionId: 3, dilationRadius: 2, width: 4, height: 4 }, new Uint8Array(16))
    expect(cache.size).toBe(3)
  })

  it('evicts the least-recently-used entry past capacity', () => {
    const cache = new ExpandedMaskCache(2)
    cache.set({ version: 1, regionId: 1, dilationRadius: 2, width: 4, height: 4 }, new Uint8Array(16))
    cache.set({ version: 1, regionId: 2, dilationRadius: 2, width: 4, height: 4 }, new Uint8Array(16))
    // Touch entry 1 — now entry 2 is the LRU.
    expect(cache.get({ version: 1, regionId: 1, dilationRadius: 2, width: 4, height: 4 })).toBeDefined()
    cache.set({ version: 1, regionId: 3, dilationRadius: 2, width: 4, height: 4 }, new Uint8Array(16))
    expect(cache.get({ version: 1, regionId: 2, dilationRadius: 2, width: 4, height: 4 })).toBeUndefined()
    expect(cache.get({ version: 1, regionId: 1, dilationRadius: 2, width: 4, height: 4 })).toBeDefined()
    expect(cache.get({ version: 1, regionId: 3, dilationRadius: 2, width: 4, height: 4 })).toBeDefined()
  })

  it('keys differ across version stamps so a fresh preprocess invalidates entries', () => {
    const a = expandedMaskCacheKey({ version: 1, regionId: 1, dilationRadius: 2, width: 4, height: 4 })
    const b = expandedMaskCacheKey({ version: 2, regionId: 1, dilationRadius: 2, width: 4, height: 4 })
    expect(a).not.toBe(b)
  })

  it('rejects non-positive maxSize', () => {
    expect(() => new ExpandedMaskCache(0)).toThrow()
    expect(() => new ExpandedMaskCache(-1)).toThrow()
  })
})
