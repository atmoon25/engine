import { describe, it, expect } from 'vitest'
import {
  StrokeCoverageCache, COVERAGE_TILE_SIZE,
} from '../../src/engine/operations/stroke-coverage.js'
import {
  decodeBrushTextureSource, type ResolvedBrushCoverage,
} from '../../src/engine/operations/brush-coverage-assets.js'
import type { StampCommand, BrushTextureSource } from '../../src/types/renderer.js'

const stamp = (overrides: Partial<StampCommand> = {}): StampCommand => ({
  position: { x: 50, y: 50 },
  size: 30,
  opacity: 1,
  rotation: 0,
  aspect: 1,
  texStrokeSeed: 0,
  color: { r: 0, g: 0, b: 0, a: 1 },
  ...overrides,
})

const idx = (x: number, y: number) =>
  (COVERAGE_TILE_SIZE - 1 - y) * COVERAGE_TILE_SIZE + x

// 8x8 alpha mask: left half opaque, right half transparent. Used to verify
// that custom shape alpha selectively masks stamp coverage.
const buildLeftHalfShapeMask = (): BrushTextureSource => {
  const size = 8
  const pixels = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255
      pixels[i + 3] = x < size / 2 ? 255 : 0
    }
  }
  return { kind: 'rgba', width: size, height: size, pixels }
}

// 4x4 mask: alpha = 255 if (x+y) even else 0. Tests texture wrapping.
const buildCheckerTextureMask = (): BrushTextureSource => {
  const size = 4
  const pixels = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255
      pixels[i + 3] = (x + y) % 2 === 0 ? 255 : 0
    }
  }
  return { kind: 'rgba', width: size, height: size, pixels }
}

const decodeOrThrow = (src: BrushTextureSource) => {
  const r = decodeBrushTextureSource(src)
  if (!r.ok) throw new Error(`decode: ${r.error.message}`)
  return r.value
}

describe('StrokeCoverageCache shape alpha', () => {
  it('custom shape alpha mask leaves only the masked half non-zero', () => {
    const shapeAlpha = decodeOrThrow(buildLeftHalfShapeMask())
    const coverage: ResolvedBrushCoverage = { shapeAlpha, texture: null }
    const cache = new StrokeCoverageCache(
      { width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1,
      null, 'document', { kind: 'none' }, coverage,
    )
    cache.addStamps([stamp({ position: { x: 50, y: 50 }, size: 30 })])
    const tile = cache.getTile(0, 0)
    expect(tile).not.toBeNull()
    if (!tile) return
    // Pixel left of center (40, 50): inside the unit ellipse, masked
    // half of the shape alpha → non-zero coverage.
    expect(tile.alpha[idx(40, 50)] ?? 0).toBeGreaterThan(0)
    // Pixel right of center (60, 50): inside the unit ellipse but the
    // right half of the mask is zero → zero coverage.
    expect(tile.alpha[idx(60, 50)] ?? 0).toBe(0)
  })

  it('rotation rotates the shape mask with the stamp', () => {
    const shapeAlpha = decodeOrThrow(buildLeftHalfShapeMask())
    const coverage: ResolvedBrushCoverage = { shapeAlpha, texture: null }
    // Rotate by 180° → the masked half should now appear on the right
    // in document space.
    const cache = new StrokeCoverageCache(
      { width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1,
      null, 'document', { kind: 'none' }, coverage,
    )
    cache.addStamps([stamp({ position: { x: 50, y: 50 }, size: 30, rotation: Math.PI })])
    const tile = cache.getTile(0, 0)
    if (!tile) throw new Error('no tile')
    // After 180° rotation, original-left maps to doc-right.
    expect(tile.alpha[idx(60, 50)] ?? 0).toBeGreaterThan(0)
    expect(tile.alpha[idx(40, 50)] ?? 0).toBe(0)
  })

  it('aspect ratio elongates the shape mask along y', () => {
    const shapeAlpha = decodeOrThrow(buildLeftHalfShapeMask())
    const coverage: ResolvedBrushCoverage = { shapeAlpha, texture: null }
    const cache = new StrokeCoverageCache(
      { width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1,
      null, 'document', { kind: 'none' }, coverage,
    )
    // aspect 0.5 doubles the y extent of the stamp.
    cache.addStamps([stamp({ position: { x: 50, y: 50 }, size: 30, aspect: 0.5 })])
    const tile = cache.getTile(0, 0)
    if (!tile) throw new Error('no tile')
    // Left half of the shape mask still applies horizontally; vertical
    // extent now reaches far above/below center.
    expect(tile.alpha[idx(40, 50)] ?? 0).toBeGreaterThan(0)
    expect(tile.alpha[idx(40, 65)] ?? 0).toBeGreaterThan(0)
    expect(tile.alpha[idx(60, 50)] ?? 0).toBe(0)
  })

  it('shape × texture multiply: where either is zero the output is zero', () => {
    const shapeAlpha = decodeOrThrow(buildLeftHalfShapeMask())
    const textureAlpha = decodeOrThrow(buildCheckerTextureMask())
    const coverage: ResolvedBrushCoverage = {
      shapeAlpha,
      texture: {
        kind: 'custom', mapping: 'per-stamp', scale: 1, rotation: 0,
        opacity: 1, alpha: textureAlpha,
      },
    }
    const cache = new StrokeCoverageCache(
      { width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1,
      null, 'document', { kind: 'none' }, coverage,
    )
    cache.addStamps([stamp({ position: { x: 50, y: 50 }, size: 40 })])
    const tile = cache.getTile(0, 0)
    if (!tile) throw new Error('no tile')
    // Right of center: shape mask is zero → coverage zero regardless
    // of the texture mask.
    expect(tile.alpha[idx(60, 50)] ?? 0).toBe(0)
    // Various pixels in the masked half should be either zero or
    // non-zero depending on the texture cell — verify that AT LEAST
    // some pixels are zero (texture punches holes) and AT LEAST some
    // are non-zero.
    let zeroCount = 0
    let posCount = 0
    for (let y = 40; y <= 60; y++) {
      for (let x = 36; x <= 49; x++) {
        const v = tile.alpha[idx(x, y)] ?? 0
        if (v > 0) posCount++
        else zeroCount++
      }
    }
    expect(zeroCount).toBeGreaterThan(0)
    expect(posCount).toBeGreaterThan(0)
  })
})

describe('StrokeCoverageCache texture alpha', () => {
  it('per-stamp custom texture produces transparent holes', () => {
    const textureAlpha = decodeOrThrow(buildCheckerTextureMask())
    const coverage: ResolvedBrushCoverage = {
      shapeAlpha: null,
      texture: {
        kind: 'custom', mapping: 'per-stamp', scale: 1, rotation: 0,
        opacity: 1, alpha: textureAlpha,
      },
    }
    const cache = new StrokeCoverageCache(
      { width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1,
      null, 'document', { kind: 'none' }, coverage,
    )
    cache.addStamps([stamp({ position: { x: 50, y: 50 }, size: 40 })])
    const tile = cache.getTile(0, 0)
    if (!tile) throw new Error('no tile')
    // Inside the disk we should see a mix of zero and non-zero
    // pixels — the checker punches holes through the stamp.
    let zeroCount = 0
    let posCount = 0
    for (let y = 40; y <= 60; y++) {
      for (let x = 40; x <= 60; x++) {
        const v = tile.alpha[idx(x, y)] ?? 0
        if (v > 0) posCount++
        else zeroCount++
      }
    }
    expect(zeroCount).toBeGreaterThan(0)
    expect(posCount).toBeGreaterThan(0)
  })

  it('procedural grain texture produces stable bytes across runs', () => {
    const coverage: ResolvedBrushCoverage = {
      shapeAlpha: null,
      texture: {
        kind: 'grain', mapping: 'per-stamp', scale: 1, rotation: 0,
        opacity: 1, alpha: null,
      },
    }
    const buildCache = () => {
      const c = new StrokeCoverageCache(
        { width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1,
        null, 'document', { kind: 'none' }, coverage,
      )
      c.addStamps([stamp({ position: { x: 50, y: 50 }, size: 30 })])
      return c
    }
    const a = buildCache()
    const b = buildCache()
    const ta = a.getTile(0, 0)?.alpha
    const tb = b.getTile(0, 0)?.alpha
    if (!ta || !tb) throw new Error('no tile')
    expect(ta.length).toBe(tb.length)
    for (let i = 0; i < ta.length; i++) expect(ta[i]).toBe(tb[i])
  })

  it('per-stroke texture produces non-empty pixels along the stroke', () => {
    const coverage: ResolvedBrushCoverage = {
      shapeAlpha: null,
      texture: {
        kind: 'grain', mapping: 'per-stroke', scale: 0.5, rotation: 0,
        opacity: 1, alpha: null,
      },
    }
    const cache = new StrokeCoverageCache(
      { width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1,
      null, 'document', { kind: 'none' }, coverage,
    )
    // Multi-stamp stroke — tangent and cumulative distance feed
    // per-stroke UV.
    cache.addStamps([
      stamp({ position: { x: 30, y: 50 }, size: 20 }),
      stamp({ position: { x: 50, y: 50 }, size: 20 }),
      stamp({ position: { x: 70, y: 50 }, size: 20 }),
    ])
    const tile = cache.getTile(0, 0)
    if (!tile) throw new Error('no tile')
    let nonZero = 0
    for (let i = 0; i < tile.alpha.length; i++) {
      if ((tile.alpha[i] ?? 0) > 0) nonZero++
    }
    expect(nonZero).toBeGreaterThan(0)
  })

  it('texture without coverage leaves baseline coverage unchanged', () => {
    const noTex = new StrokeCoverageCache(
      { width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1,
    )
    noTex.addStamps([stamp({ position: { x: 50, y: 50 }, size: 30 })])
    const noAlpha = noTex.getTile(0, 0)?.alpha
    if (!noAlpha) throw new Error('no tile')

    // Same stamp with an opacity-zero texture should be equivalent to
    // no texture (lerp(1, _, 0) = 1).
    const passThroughTex = new StrokeCoverageCache(
      { width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1,
      null, 'document', { kind: 'none' },
      {
        shapeAlpha: null,
        texture: {
          kind: 'grain', mapping: 'per-stamp', scale: 1, rotation: 0,
          opacity: 0, alpha: null,
        },
      },
    )
    passThroughTex.addStamps([stamp({ position: { x: 50, y: 50 }, size: 30 })])
    const passAlpha = passThroughTex.getTile(0, 0)?.alpha
    if (!passAlpha) throw new Error('no tile')
    expect(passAlpha.length).toBe(noAlpha.length)
    for (let i = 0; i < passAlpha.length; i++) {
      expect(passAlpha[i]).toBe(noAlpha[i])
    }
  })
})
