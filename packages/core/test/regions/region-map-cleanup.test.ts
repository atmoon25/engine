import { describe, it, expect } from 'vitest'
import {
  COLORING_PAGE_REGION_CLEANUP_DEFAULTS,
  analyzeRegionMap,
  cleanupRegionMap,
  closeTinyLineGaps,
  mergeTinyRegions,
  removeIsolatedLineNoise,
  renumberRegions,
} from '../../src/regions/index.js'

/** Build a Uint16Array region map from a 2D array of ids. */
const regionGrid = (rows: readonly (readonly number[])[]): {
  data: Uint16Array; width: number; height: number;
} => {
  const height = rows.length
  const width = rows[0]!.length
  const data = new Uint16Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data[y * width + x] = rows[y]![x]!
    }
  }
  return { data, width, height }
}

const lineGrid = (rows: readonly string[]): {
  mask: Uint8Array; width: number; height: number;
} => {
  const cleaned = rows.map(r => r.replace(/\s+/g, ''))
  const height = cleaned.length
  const width = cleaned[0]!.length
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      mask[y * width + x] = cleaned[y]![x] === 'B' ? 1 : 0
    }
  }
  return { mask, width, height }
}

describe('COLORING_PAGE_REGION_CLEANUP_DEFAULTS', () => {
  it('matches the spec', () => {
    expect(COLORING_PAGE_REGION_CLEANUP_DEFAULTS.minRegionPixels).toBe(24)
    expect(COLORING_PAGE_REGION_CLEANUP_DEFAULTS.tinyRegionMergeRadius).toBe(8)
    expect(COLORING_PAGE_REGION_CLEANUP_DEFAULTS.maxAutoMergeRegionPixels).toBe(256)
    expect(COLORING_PAGE_REGION_CLEANUP_DEFAULTS.preserveLargeRegions).toBe(true)
  })
})

describe('analyzeRegionMap', () => {
  it('counts pixels, computes bounds and surfaces tiny regions', () => {
    // 4x4 fixture with two regions:
    //   0 0 0 0
    //   0 1 1 0
    //   0 1 2 0
    //   0 0 0 0
    const { data, width, height } = regionGrid([
      [0, 0, 0, 0],
      [0, 1, 1, 0],
      [0, 1, 2, 0],
      [0, 0, 0, 0],
    ])
    const stats = analyzeRegionMap({
      regionMapData: data, width, height,
      minRegionPixels: 2,
    })
    expect(stats.regionCount).toBe(2)
    expect(stats.colorablePixelCount).toBe(4)
    expect(stats.linePixelCount).toBe(12)
    const r1 = stats.regions.find(r => r.regionId === 1)!
    const r2 = stats.regions.find(r => r.regionId === 2)!
    expect(r1.pixelCount).toBe(3)
    expect(r1.minX).toBe(1); expect(r1.maxX).toBe(2)
    expect(r1.minY).toBe(1); expect(r1.maxY).toBe(2)
    expect(r1.width).toBe(2); expect(r1.height).toBe(2)
    expect(r1.touchesEdge).toBe(false)
    expect(r1.isTiny).toBe(false) // 3 >= 2
    expect(r2.pixelCount).toBe(1)
    expect(r2.isTiny).toBe(true) // 1 < 2
    expect(stats.tinyRegionCount).toBe(1)
    expect(stats.edgeRegionCount).toBe(0)
    expect(stats.largestRegionId).toBe(1)
    expect(stats.largestRegionPixels).toBe(3)
  })

  it('returns regions sorted by regionId regardless of scan-order id', () => {
    // First-seen scan order would be 5, 3, 9 — analyze must still
    // emit them sorted ascending.
    const { data, width, height } = regionGrid([
      [5, 5, 3, 3],
      [9, 9, 3, 3],
    ])
    const stats = analyzeRegionMap({ regionMapData: data, width, height })
    expect(stats.regions.map(r => r.regionId)).toEqual([3, 5, 9])
  })

  it('flags edge regions and huge regions', () => {
    // Region 1 covers most of the map → touches every edge → huge.
    // Region 2 is a single interior pixel.
    const { data, width, height } = regionGrid([
      [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      [1, 1, 1, 1, 2, 1, 1, 1, 1, 1],
      [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    ])
    const stats = analyzeRegionMap({
      regionMapData: data, width, height,
      minRegionPixels: 2,
    })
    const r1 = stats.regions.find(r => r.regionId === 1)!
    const r2 = stats.regions.find(r => r.regionId === 2)!
    expect(r1.touchesEdge).toBe(true)
    expect(r1.isHuge).toBe(true)
    expect(r2.touchesEdge).toBe(false)
    expect(r2.isHuge).toBe(false)
    expect(stats.edgeRegionCount).toBe(1)
  })

  it('linePixelCount counts cells with id 0', () => {
    const { data, width, height } = regionGrid([
      [0, 1],
      [1, 0],
    ])
    const stats = analyzeRegionMap({ regionMapData: data, width, height })
    expect(stats.linePixelCount).toBe(2)
    expect(stats.colorablePixelCount).toBe(2)
  })

  it('rejects malformed inputs', () => {
    expect(() => analyzeRegionMap({
      regionMapData: new Uint16Array(3),
      width: 2, height: 2,
    })).toThrow()
    expect(() => analyzeRegionMap({
      regionMapData: new Uint16Array(0),
      width: 0, height: 0,
    })).toThrow()
  })
})

describe('renumberRegions', () => {
  it('renumbers in first-seen order, preserves 0', () => {
    //   0 7 7
    //   0 9 0
    //   5 5 0
    const { data, width, height } = regionGrid([
      [0, 7, 7],
      [0, 9, 0],
      [5, 5, 0],
    ])
    const r = renumberRegions({ regionMapData: data, width, height })
    expect(r.oldToNew.get(7)).toBe(1)
    expect(r.oldToNew.get(9)).toBe(2)
    expect(r.oldToNew.get(5)).toBe(3)
    expect(r.regionIds).toEqual([1, 2, 3])
    expect(Array.from(r.regionMapData)).toEqual([
      0, 1, 1,
      0, 2, 0,
      3, 3, 0,
    ])
  })

  it('does not mutate input', () => {
    const { data, width, height } = regionGrid([[0, 7, 7], [5, 5, 0]])
    const snapshot = Array.from(data)
    renumberRegions({ regionMapData: data, width, height })
    expect(Array.from(data)).toEqual(snapshot)
  })
})

describe('mergeTinyRegions', () => {
  it('merges a tiny region into a nearby larger one', () => {
    // Region 1 covers 10 pixels; tiny region 2 is a single pixel
    // adjacent to it. With minRegionPixels=4, region 2 is tiny and
    // gets merged into 1.
    const { data, width, height } = regionGrid([
      [1, 1, 1, 1],
      [1, 1, 1, 1],
      [1, 1, 0, 2],
      [0, 0, 0, 0],
    ])
    const r = mergeTinyRegions({
      regionMapData: data, width, height,
      minRegionPixels: 4,
      maxAutoMergeRegionPixels: 100,
      searchRadius: 4,
    })
    expect(r.mergedCount).toBe(1)
    expect(r.removedRegionIds).toEqual([2])
    // Region 1 should now own the previously-2 pixel; output is
    // renumbered (1 → 1).
    expect(r.regionMapData[2 * 4 + 3]).toBe(1)
  })

  it('never merges into 0', () => {
    // A tiny region surrounded entirely by 0 (line) and far from any
    // other positive region — no valid target exists, so it survives.
    const { data, width, height } = regionGrid([
      [0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0],
      [0, 0, 2, 0, 0, 0],
      [0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 1, 1],
      [0, 0, 0, 0, 1, 1],
    ])
    const r = mergeTinyRegions({
      regionMapData: data, width, height,
      minRegionPixels: 3,
      maxAutoMergeRegionPixels: 100,
      // Search radius too small to reach region 1.
      searchRadius: 1,
    })
    expect(r.mergedCount).toBe(0)
    expect(r.removedRegionIds).toEqual([])
    // Renumbering may compact the ids but every original pixel
    // still belongs to some positive region.
    expect(r.regionMapData[2 * 6 + 2]).toBeGreaterThan(0)
  })

  it('breaks ties deterministically (larger pixel count wins)', () => {
    // Tiny region 3 sits 1 step away from BOTH region 1 (4 pixels)
    // and region 2 (2 pixels) — they are equidistant. Tie-break:
    // the larger one (region 1) wins.
    //   1 1 . .
    //   1 1 3 2
    //   . . . 2
    //   . . . .
    const { data, width, height } = regionGrid([
      [1, 1, 0, 0],
      [1, 1, 3, 2],
      [0, 0, 0, 2],
      [0, 0, 0, 0],
    ])
    const r = mergeTinyRegions({
      regionMapData: data, width, height,
      minRegionPixels: 2,
      maxAutoMergeRegionPixels: 100,
      searchRadius: 2,
    })
    expect(r.removedRegionIds).toContain(3)
    // The pixel formerly at (2,1) (region 3) should match the
    // renumbered id of region 1.
    const rerouted = r.regionMapData[1 * 4 + 2]
    const region1 = r.regionMapData[0 * 4 + 0]
    expect(rerouted).toBe(region1)
  })

  it('multiple tinies adjacent to a single large region all collapse into it', () => {
    // 1xN strip:  tiny A (id=2, 1 px) — tiny B (id=3, 1 px) —
    // large C (id=1, 5 px). Both tinies are within searchRadius
    // of C, so both merge into C; removedRegionIds reports the
    // original ids. The output is renumbered.
    const { data, width, height } = regionGrid([
      [2, 3, 1, 1, 1, 1, 1],
    ])
    const r = mergeTinyRegions({
      regionMapData: data, width, height,
      minRegionPixels: 2,
      maxAutoMergeRegionPixels: 100,
      searchRadius: 2,
    })
    expect(r.removedRegionIds).toEqual([2, 3])
    expect(r.mergedCount).toBe(2)
    const target = r.regionMapData[2]! // formerly id=1 (large C)
    expect(target).toBeGreaterThan(0)
    expect(r.regionMapData[0]).toBe(target) // formerly id=2 (tiny A)
    expect(r.regionMapData[1]).toBe(target) // formerly id=3 (tiny B)
  })

  it('refuses to point one tiny at another (no cycle, no swap)', () => {
    // Regression test for the cycle bug: two adjacent tinies with
    // no non-tiny neighbor in range. If they were allowed to pick
    // each other, mergeMap would form A→B and B→A, and the
    // resolved output would silently swap pixels rather than merge
    // — while mergedCount/removedRegionIds claimed success. The
    // correct behavior is to leave both tinies alone.
    const { data, width, height } = regionGrid([
      [2, 3, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1],
    ])
    const r = mergeTinyRegions({
      regionMapData: data, width, height,
      minRegionPixels: 2,
      maxAutoMergeRegionPixels: 100,
      // Search radius reaches between the two tinies but not the
      // large region.
      searchRadius: 2,
    })
    expect(r.mergedCount).toBe(0)
    expect(r.removedRegionIds).toEqual([])
    // Pixels of A (id=2) and B (id=3) survive as distinct regions
    // after renumbering; neither got rewritten as the other.
    const aRenamed = r.regionMapData[0]!
    const bRenamed = r.regionMapData[1]!
    expect(aRenamed).toBeGreaterThan(0)
    expect(bRenamed).toBeGreaterThan(0)
    expect(aRenamed).not.toBe(bRenamed)
  })

  it('skips tiny regions larger than maxAutoMergeRegionPixels', () => {
    // Region 2 has 4 pixels. minRegionPixels=10 → "tiny", but
    // maxAutoMergeRegionPixels=2 forbids the merge.
    const { data, width, height } = regionGrid([
      [1, 1, 1, 1, 1, 1],
      [1, 1, 1, 1, 1, 1],
      [1, 1, 1, 1, 1, 1],
      [2, 2, 0, 0, 0, 0],
      [2, 2, 0, 0, 0, 0],
    ])
    const r = mergeTinyRegions({
      regionMapData: data, width, height,
      minRegionPixels: 10,
      maxAutoMergeRegionPixels: 2,
      searchRadius: 4,
    })
    expect(r.mergedCount).toBe(0)
    expect(r.removedRegionIds).toEqual([])
  })

  it('does not mutate input', () => {
    const { data, width, height } = regionGrid([
      [1, 1, 0, 2],
      [1, 1, 0, 0],
    ])
    const snapshot = Array.from(data)
    mergeTinyRegions({
      regionMapData: data, width, height,
      minRegionPixels: 2, searchRadius: 2,
    })
    expect(Array.from(data)).toEqual(snapshot)
  })
})

describe('cleanupRegionMap', () => {
  it('merges, renumbers, recomputes bounds and stats, leaves input intact', () => {
    // Region 9 is tiny (1 px) adjacent to region 5 (8 px). Cleanup:
    // merge 9 → 5, then renumber 5 → 1.
    const { data, width, height } = regionGrid([
      [5, 5, 5, 5],
      [5, 5, 5, 5],
      [0, 0, 0, 9],
      [0, 0, 0, 0],
    ])
    const snapshot = Array.from(data)
    const r = cleanupRegionMap({
      regionMapData: data, width, height,
      minRegionPixels: 4,
      tinyRegionMergeRadius: 2,
      maxAutoMergeRegionPixels: 100,
      mergeTinyRegions: true,
    })
    expect(r.mergedTinyRegionCount).toBe(1)
    expect(r.removedRegionIds).toEqual([9])
    expect(r.regionCount).toBe(1)
    expect(r.regionBounds).toHaveLength(1)
    expect(r.regionBounds[0]!.regionId).toBe(1)
    expect(r.regionMapData[2 * 4 + 3]).toBe(1)
    expect(r.stats.regionCount).toBe(1)
    expect(r.stats.colorablePixelCount).toBe(9)
    // Original input untouched.
    expect(Array.from(data)).toEqual(snapshot)
  })

  it('mergeTinyRegions: false renumbers but does not merge', () => {
    const { data, width, height } = regionGrid([
      [5, 5, 0, 9],
      [5, 5, 0, 0],
    ])
    const r = cleanupRegionMap({
      regionMapData: data, width, height,
      minRegionPixels: 100, // everything is tiny
      mergeTinyRegions: false,
    })
    expect(r.mergedTinyRegionCount).toBe(0)
    expect(r.regionCount).toBe(2)
    expect(r.regionMapData[0]).toBe(1)
    expect(r.regionMapData[3]).toBe(2)
  })
})

describe('removeIsolatedLineNoise', () => {
  it('removes a truly isolated dust pixel and preserves a real 3-px line', () => {
    //   . . . . . . .
    //   . B . . . . .   <- isolated dust pixel at (1,1)
    //   . . . . . . .
    //   . . . B B B .   <- 3-pixel horizontal line
    //   . . . . . . .
    const { mask, width, height } = lineGrid([
      '.......',
      '.B.....',
      '.......',
      '...BBB.',
      '.......',
    ])
    const out = removeIsolatedLineNoise({
      lineMask: mask, width, height,
      // 0 means "only remove pixels with zero neighbors" — keeps the
      // 3-pixel line endpoints intact.
      maxLineNeighbors: 0,
    })
    expect(out[1 * width + 1]).toBe(0) // dust gone
    expect(out[3 * width + 3]).toBe(1)
    expect(out[3 * width + 4]).toBe(1)
    expect(out[3 * width + 5]).toBe(1)
  })

  it('default removes 0- and 1-neighbor pixels (dust + dangling endpoints)', () => {
    //   . . . .
    //   . B . .   <- isolated dust
    //   . . . .
    //   B B . .   <- 2-pixel segment, each end has 1 neighbor
    const { mask, width, height } = lineGrid([
      '....',
      '.B..',
      '....',
      'BB..',
    ])
    const out = removeIsolatedLineNoise({ lineMask: mask, width, height })
    expect(out[1 * width + 1]).toBe(0)
    expect(out[3 * width + 0]).toBe(0)
    expect(out[3 * width + 1]).toBe(0)
  })

  it('does not mutate input', () => {
    const { mask, width, height } = lineGrid(['.B.', '...'])
    const snapshot = Array.from(mask)
    removeIsolatedLineNoise({ lineMask: mask, width, height })
    expect(Array.from(mask)).toEqual(snapshot)
  })
})

describe('closeTinyLineGaps', () => {
  it('closes a 1-px gap between two adjacent line segments', () => {
    //   B B B B B B B
    //   B B B . B B B   <- 1-px gap at (3,1)
    //   B B B B B B B
    const { mask, width, height } = lineGrid([
      'BBBBBBB',
      'BBB.BBB',
      'BBBBBBB',
    ])
    const out = closeTinyLineGaps({ lineMask: mask, width, height, radius: 1 })
    expect(out[1 * width + 3]).toBe(1)
  })

  it('leaves a wide opening open', () => {
    // 9-wide × 7-tall fixture: the inside of the box is 7 columns
    // wide and 5 rows tall. With radius=1, the close should pull
    // the wall inward by one but leave the interior pixels
    // > radius from any edge non-line.
    const { mask, width, height } = lineGrid([
      'BBBBBBBBB',
      'B.......B',
      'B.......B',
      'B.......B',
      'B.......B',
      'B.......B',
      'BBBBBBBBB',
    ])
    const out = closeTinyLineGaps({ lineMask: mask, width, height, radius: 1 })
    // Center pixel (4,3) is far from any line pixel — should stay
    // non-line after a radius-1 close.
    expect(out[3 * width + 4]).toBe(0)
  })

  it('does not mutate input', () => {
    const { mask, width, height } = lineGrid([
      'BBBBB',
      'BB.BB',
      'BBBBB',
    ])
    const snapshot = Array.from(mask)
    closeTinyLineGaps({ lineMask: mask, width, height, radius: 1 })
    expect(Array.from(mask)).toEqual(snapshot)
  })

  it('radius 0 returns an unchanged copy', () => {
    const { mask, width, height } = lineGrid(['B.', '.B'])
    const out = closeTinyLineGaps({ lineMask: mask, width, height, radius: 0 })
    expect(out).not.toBe(mask)
    expect(Array.from(out)).toEqual(Array.from(mask))
  })
})
