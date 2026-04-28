import { describe, it, expect } from 'vitest'
import { detectRegionsFromRGBA } from './coloring-page-region-detection.js'
import { buildExpandedRegionMask } from './coloring-page-mask.js'
import {
  resolveRegionBrushLock, buildBlockingMask, resolveColoringPageWiring,
} from './region-brush-lock.js'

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

// Two side-by-side regions separated by a thin black column. Using a
// 7x3 grid with 'WWWBWWW' is the same fixture coloring-page-mask.test
// uses, so we can also reason about boundary-aware dilation here.
const twoRegionFixture = () => {
  const { rgba, width, height } = grid([
    'WWWBWWW',
    'WWWBWWW',
    'WWWBWWW',
  ])
  const regionData = detectRegionsFromRGBA(rgba, width, height)
  return { regionData, width, height }
}

describe('resolveRegionBrushLock', () => {
  it('returns kind=free when the lock toggle is off', () => {
    const { regionData } = twoRegionFixture()
    const decision = resolveRegionBrushLock({
      regionData,
      point: { x: 0, y: 0 },
      lockEnabled: false,
    })
    expect(decision.kind).toBe('free')
  })

  it('returns the region under the press point when lock is on', () => {
    const { regionData } = twoRegionFixture()
    const leftId = regionData.regionMapData[0]!
    const rightId = regionData.regionMapData[6]!
    expect(leftId).toBeGreaterThan(0)
    expect(rightId).toBeGreaterThan(0)
    expect(leftId).not.toBe(rightId)

    const left = resolveRegionBrushLock({
      regionData,
      point: { x: 1, y: 1 },
      lockEnabled: true,
    })
    expect(left).toEqual({ kind: 'paint', regionId: leftId })

    const right = resolveRegionBrushLock({
      regionData,
      point: { x: 5, y: 1 },
      lockEnabled: true,
    })
    expect(right).toEqual({ kind: 'paint', regionId: rightId })
  })

  it('falls back to nearest-region search when the press lands on a black line', () => {
    const { regionData } = twoRegionFixture()
    // Column 3 is the black line — region id at (3,1) is 0.
    expect(regionData.regionMapData[1 * regionData.imageWidth + 3]).toBe(0)
    const decision = resolveRegionBrushLock({
      regionData,
      point: { x: 3, y: 1 },
      lockEnabled: true,
      nearestRegionMaxRadius: 4,
    })
    expect(decision.kind).toBe('paint')
    if (decision.kind !== 'paint') return
    // Either the left or right region is acceptable — the
    // implementation walks rings deterministically; the contract is
    // "return *some* nearby positive region", not a specific one.
    expect(decision.regionId).toBeGreaterThan(0)
  })

  it('returns kind=block when no region is within nearestRegionMaxRadius', () => {
    // A canvas with no positive regions at all (all black) — a press
    // anywhere will fail the nearest-region search.
    const { rgba, width, height } = grid([
      'BBBBB',
      'BBBBB',
      'BBBBB',
    ])
    const regionData = detectRegionsFromRGBA(rgba, width, height)
    expect(regionData.regionCount).toBe(0)
    const decision = resolveRegionBrushLock({
      regionData,
      point: { x: 2, y: 1 },
      lockEnabled: true,
    })
    expect(decision.kind).toBe('block')
  })

  it('returns kind=block when the press is far outside the document', () => {
    const { regionData } = twoRegionFixture()
    const decision = resolveRegionBrushLock({
      regionData,
      // Far beyond document bounds — the nearest-region ring search
      // cannot reach back inside within the default radius.
      point: { x: 9999, y: 9999 },
      lockEnabled: true,
      nearestRegionMaxRadius: 4,
    })
    expect(decision.kind).toBe('block')
  })

  it('does not consult the region map when lock is off (no hidden state changes)', () => {
    const { regionData } = twoRegionFixture()
    // Even with a press inside a clearly-positive region, lock=false
    // must short-circuit to 'free'.
    const decision = resolveRegionBrushLock({
      regionData,
      point: { x: 1, y: 1 },
      lockEnabled: false,
    })
    expect(decision.kind).toBe('free')
  })

  // Regression: the helper preserves the 'free' branch for callers
  // that *do* want to opt out of region resolution (e.g. unit tests
  // or hosts that gate at the helper level). The demo's pointerdown
  // wiring instead always passes `lockEnabled: true` and gates at the
  // getter level, so bucket fills stay region-locked while the
  // brush-only toggle frees strokes. See ColoringPageModeHandles
  // `getStrokeConstraint` vs `getConstraint`.
  it('always resolves the region when lockEnabled=true regardless of host toggle state', () => {
    const { regionData } = twoRegionFixture()
    const leftId = regionData.regionMapData[0]!
    const decision = resolveRegionBrushLock({
      regionData,
      point: { x: 1, y: 1 },
      lockEnabled: true,
    })
    expect(decision).toEqual({ kind: 'paint', regionId: leftId })
  })
})

describe('buildBlockingMask', () => {
  it('returns an all-zero mask sized to the region map', () => {
    const { regionData, width, height } = twoRegionFixture()
    const mask = buildBlockingMask(regionData)
    expect(mask.length).toBe(width * height)
    expect(mask.every(v => v === 0)).toBe(true)
  })
})

describe('selected-region mask construction', () => {
  // The host wires resolveRegionBrushLock → buildExpandedRegionMask
  // for the 'paint' branch. This pair forms the constraint the engine
  // sees as `mask-ref`. Verifying the joined behavior here gives us
  // confidence the lock UI can never produce a mask that bleeds
  // across regions.
  it('the expanded mask of the resolved region stays inside its region', () => {
    const { regionData, width } = twoRegionFixture()
    const decision = resolveRegionBrushLock({
      regionData,
      point: { x: 1, y: 1 },
      lockEnabled: true,
    })
    expect(decision.kind).toBe('paint')
    if (decision.kind !== 'paint') return
    const mask = buildExpandedRegionMask({
      regionData, regionId: decision.regionId, dilationRadius: 2,
    })
    // Left half (cols 0..2) included.
    expect(mask[0 * width + 0]).toBe(1)
    expect(mask[0 * width + 2]).toBe(1)
    // Black line column (col 3) included — the engine clips the
    // user's stamp slightly under the line so paint tucks under
    // anti-aliased edges (no white halo).
    expect(mask[0 * width + 3]).toBe(1)
    // Right half (cols 4..6) MUST NOT be included — boundary-aware
    // gating refuses to bleed into the neighbouring region.
    expect(mask[0 * width + 4]).toBe(0)
    expect(mask[0 * width + 5]).toBe(0)
    expect(mask[0 * width + 6]).toBe(0)
  })
})

describe('resolveColoringPageWiring (stroke / fill split)', () => {
  // The four-case truth table from PR #51's review. If anyone
  // collapses these back into a single `getConstraint()` that lets
  // bucket fills receive `undefined` whenever the brush-lock toggle
  // is off, the lock-OFF + region-found case below stops returning a
  // region-locked fill constraint and this suite fails.

  it('lock OFF + region found → strokes free, fill region-locked', () => {
    const { regionData } = twoRegionFixture()
    const inLeft = { x: 1, y: 1 }
    const w = resolveColoringPageWiring({
      regionData, point: inLeft, lockEnabled: false,
    })
    expect(w.strokeConstraint.kind).toBe('free')
    expect(w.fillConstraint.kind).toBe('region-paint')
    if (w.fillConstraint.kind !== 'region-paint') return
    expect(w.fillConstraint.regionId).toBeGreaterThan(0)
    // Selected region id reflects the region the bucket would target,
    // even though the stroke is unconstrained.
    expect(w.selectedRegionId).toBe(w.fillConstraint.regionId)
  })

  it('lock OFF + no region → strokes free, fill blocked', () => {
    const { regionData } = twoRegionFixture()
    // Far outside any region — the helper falls through to block.
    const farOff = { x: 100, y: 100 }
    const w = resolveColoringPageWiring({
      regionData, point: farOff, lockEnabled: false,
      nearestRegionMaxRadius: 0,
    })
    expect(w.strokeConstraint.kind).toBe('free')
    expect(w.fillConstraint.kind).toBe('region-block')
    expect(w.selectedRegionId).toBe(0)
  })

  it('lock ON + region found → strokes + fill both region-locked (same regionId)', () => {
    const { regionData } = twoRegionFixture()
    const w = resolveColoringPageWiring({
      regionData, point: { x: 1, y: 1 }, lockEnabled: true,
    })
    expect(w.strokeConstraint.kind).toBe('region-paint')
    expect(w.fillConstraint.kind).toBe('region-paint')
    if (w.strokeConstraint.kind !== 'region-paint') return
    if (w.fillConstraint.kind !== 'region-paint') return
    expect(w.strokeConstraint.regionId).toBe(w.fillConstraint.regionId)
  })

  it('lock ON + no region → strokes + fill both blocked', () => {
    const { regionData } = twoRegionFixture()
    const w = resolveColoringPageWiring({
      regionData, point: { x: 100, y: 100 }, lockEnabled: true,
      nearestRegionMaxRadius: 0,
    })
    expect(w.strokeConstraint.kind).toBe('region-block')
    expect(w.fillConstraint.kind).toBe('region-block')
    expect(w.selectedRegionId).toBe(0)
  })

  it('regression guard: lock-OFF + region-found never silently produces a free fill', () => {
    // Sweep both sides of the divider with the lock toggle off.
    // Whichever region the press resolves to, the FILL constraint
    // must remain region-locked. A unified `getConstraint()` that
    // returned undefined when lock-off would fail this assertion.
    const { regionData } = twoRegionFixture()
    const leftPress = resolveColoringPageWiring({
      regionData, point: { x: 1, y: 1 }, lockEnabled: false,
    })
    const rightPress = resolveColoringPageWiring({
      regionData, point: { x: 5, y: 1 }, lockEnabled: false,
    })
    expect(leftPress.fillConstraint.kind).toBe('region-paint')
    expect(rightPress.fillConstraint.kind).toBe('region-paint')
    if (leftPress.fillConstraint.kind === 'region-paint'
      && rightPress.fillConstraint.kind === 'region-paint') {
      // Different regions selected for left vs right press.
      expect(leftPress.fillConstraint.regionId).not.toBe(rightPress.fillConstraint.regionId)
    }
  })
})
