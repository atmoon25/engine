import { describe, it, expect } from 'vitest'
import {
  StrokeCoverageCache, COVERAGE_TILE_SIZE,
} from '../../src/engine/operations/stroke-coverage.js'
import type { StampCommand } from '../../src/types/renderer.js'

const stamp = (overrides: Partial<StampCommand> = {}): StampCommand => ({
  position: { x: 50, y: 50 },
  size: 20,
  opacity: 1,
  rotation: 0,
  aspect: 1,
  texStrokeSeed: 0,
  color: { r: 0, g: 0, b: 0, a: 1 },
  ...overrides,
})

describe('StrokeCoverageCache rasterizer', () => {
  it('a small stamp on a huge document only allocates touched tiles', () => {
    const cache = new StrokeCoverageCache({ width: 4096, height: 4096 })
    cache.addStamps([stamp({ position: { x: 32, y: 32 }, size: 20 })])
    // Tile size is 128 — a 20px stamp at (32,32) only touches tile (0,0).
    const tiles = cache.getTiles()
    expect(tiles.length).toBe(1)
    expect(tiles[0]?.tileX).toBe(0)
    expect(tiles[0]?.tileY).toBe(0)
  })

  it('round stamp produces alpha falloff in a roughly circular footprint', () => {
    const cache = new StrokeCoverageCache({ width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 0.4)
    cache.addStamps([stamp({ position: { x: 50, y: 50 }, size: 20 })])
    const tile = cache.getTile(0, 0)!
    expect(tile).not.toBeNull()
    // Coverage tile bytes use the engine's y-up convention — row 0 of
    // the buffer is the bottom row of the doc tile.
    const idx = (x: number, y: number) =>
      (COVERAGE_TILE_SIZE - 1 - y) * COVERAGE_TILE_SIZE + x
    // Center pixel is fully covered.
    expect(tile.alpha[idx(50, 50)]).toBeGreaterThan(200)
    // Pixels at the edge of the radius are smoothly falling off.
    expect(tile.alpha[idx(60, 50)]).toBeLessThan(tile.alpha[idx(55, 50)]!)
    // Pixels well outside the radius are zero.
    expect(tile.alpha[idx(80, 50)] ?? 0).toBe(0)
  })

  it('hardness controls falloff steepness', () => {
    const soft = new StrokeCoverageCache({ width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 0.0)
    const hard = new StrokeCoverageCache({ width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1.0)
    const s = stamp({ position: { x: 50, y: 50 }, size: 20 })
    soft.addStamps([s])
    hard.addStamps([s])
    // Coverage tile bytes use the engine's y-up convention — row 0 of
    // the buffer is the bottom row of the doc tile.
    const idx = (x: number, y: number) =>
      (COVERAGE_TILE_SIZE - 1 - y) * COVERAGE_TILE_SIZE + x
    // Hard stamps preserve full alpha further from the center than soft ones.
    const softAt55 = soft.getTile(0, 0)!.alpha[idx(55, 50)] ?? 0
    const hardAt55 = hard.getTile(0, 0)!.alpha[idx(55, 50)] ?? 0
    expect(hardAt55).toBeGreaterThan(softAt55)
  })

  it('opacity × strokeOpacity scales coverage', () => {
    const fullOpacity = new StrokeCoverageCache({ width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1)
    const halfOpacity = new StrokeCoverageCache({ width: 256, height: 256 }, COVERAGE_TILE_SIZE, 0.5, 1)
    const halfStamp = new StrokeCoverageCache({ width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1)
    fullOpacity.addStamps([stamp({ position: { x: 50, y: 50 }, size: 20, opacity: 1 })])
    halfOpacity.addStamps([stamp({ position: { x: 50, y: 50 }, size: 20, opacity: 1 })])
    halfStamp.addStamps([stamp({ position: { x: 50, y: 50 }, size: 20, opacity: 0.5 })])
    // Coverage tile bytes use the engine's y-up convention — row 0 of
    // the buffer is the bottom row of the doc tile.
    const idx = (x: number, y: number) =>
      (COVERAGE_TILE_SIZE - 1 - y) * COVERAGE_TILE_SIZE + x
    const center = (cache: StrokeCoverageCache) =>
      cache.getTile(0, 0)!.alpha[idx(50, 50)] ?? 0
    expect(center(fullOpacity)).toBeGreaterThan(center(halfOpacity))
    // 0.5 strokeOpacity vs 0.5 stamp.opacity should produce the same scale.
    expect(Math.abs(center(halfOpacity) - center(halfStamp))).toBeLessThanOrEqual(1)
  })

  it('aspect ratio < 1 produces an elongated footprint along y', () => {
    const cache = new StrokeCoverageCache({ width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1)
    cache.addStamps([stamp({ position: { x: 50, y: 50 }, size: 20, aspect: 0.5 })])
    const tile = cache.getTile(0, 0)!
    // Coverage tile bytes use the engine's y-up convention — row 0 of
    // the buffer is the bottom row of the doc tile.
    const idx = (x: number, y: number) =>
      (COVERAGE_TILE_SIZE - 1 - y) * COVERAGE_TILE_SIZE + x
    // x extent is the original radius (~10px), y extent is doubled (~20px).
    // So a pixel at (50, 65) should be covered with low aspect, but (65, 50) should not.
    expect(tile.alpha[idx(50, 65)] ?? 0).toBeGreaterThan(0)
    expect(tile.alpha[idx(65, 50)] ?? 0).toBe(0)
  })

  it('rotation rotates the elongated footprint', () => {
    const noRot = new StrokeCoverageCache({ width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1)
    const rot90 = new StrokeCoverageCache({ width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1)
    noRot.addStamps([stamp({ position: { x: 50, y: 50 }, size: 20, aspect: 0.5, rotation: 0 })])
    rot90.addStamps([stamp({ position: { x: 50, y: 50 }, size: 20, aspect: 0.5, rotation: Math.PI / 2 })])
    // Coverage tile bytes use the engine's y-up convention — row 0 of
    // the buffer is the bottom row of the doc tile.
    const idx = (x: number, y: number) =>
      (COVERAGE_TILE_SIZE - 1 - y) * COVERAGE_TILE_SIZE + x
    // Rotating 90° swaps the long axis from y to x — pixel at (65, 50) now covered.
    expect(rot90.getTile(0, 0)!.alpha[idx(65, 50)] ?? 0).toBeGreaterThan(0)
    expect(noRot.getTile(0, 0)!.alpha[idx(65, 50)] ?? 0).toBe(0)
  })

  it('drainDirty surfaces tiles touched since last drain', () => {
    const cache = new StrokeCoverageCache({ width: 512, height: 512 })
    cache.addStamps([stamp({ position: { x: 50, y: 50 } })])
    const first = cache.drainDirty()
    expect(first.length).toBe(1)
    // Second drain right away should be empty.
    expect(cache.drainDirty().length).toBe(0)
    cache.addStamps([stamp({ position: { x: 200, y: 200 } })])
    const second = cache.drainDirty()
    expect(second.length).toBe(1)
    expect(second[0]?.tileX).toBe(1)
    expect(second[0]?.tileY).toBe(1)
  })

  it('clear() drops every tile and stamp', () => {
    const cache = new StrokeCoverageCache({ width: 256, height: 256 })
    cache.addStamps([stamp({ position: { x: 50, y: 50 } })])
    expect(cache.hasAnyTiles()).toBe(true)
    cache.clear()
    expect(cache.hasAnyTiles()).toBe(false)
    expect(cache.getStampMetadata().length).toBe(0)
  })

  it('records stamp metadata in chronological order with cumulative distance', () => {
    const cache = new StrokeCoverageCache({ width: 256, height: 256 })
    cache.addStamps([
      stamp({ position: { x: 0, y: 0 } }),
      stamp({ position: { x: 10, y: 0 } }),
      stamp({ position: { x: 10, y: 10 } }),
    ])
    const metas = cache.getStampMetadata()
    expect(metas.length).toBe(3)
    expect(metas[0]?.cumulativeStrokeDistance).toBe(0)
    expect(metas[1]?.cumulativeStrokeDistance).toBeCloseTo(10, 5)
    expect(metas[2]?.cumulativeStrokeDistance).toBeCloseTo(20, 5)
  })
})
