import { describe, it, expect } from 'vitest'
import {
  StrokeCoverageCache, COVERAGE_TILE_SIZE,
} from '../../src/engine/operations/stroke-coverage.js'
import {
  decodeBrushTextureSource, sampleProceduralTextureAlpha,
  type ResolvedBrushCoverage,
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

describe('StrokeCoverageCache document texture mapping', () => {
  /**
   * Build two coverage caches sharing the same brush coverage spec
   * (document-mapped checker), but rasterize different stamp setups.
   * Returns both tile alpha buffers so callers can compare per-pixel
   * alignment.
   */
  const makeDocCache = (
    stamps: readonly Partial<StampCommand>[],
  ): Uint8Array => {
    const tex = decodeOrThrow(buildCheckerTextureMask())
    const coverage: ResolvedBrushCoverage = {
      shapeAlpha: null,
      texture: {
        kind: 'custom', mapping: 'document', scale: 1, rotation: 0,
        opacity: 1, alpha: tex,
      },
    }
    const cache = new StrokeCoverageCache(
      { width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1,
      null, 'document', { kind: 'none' }, coverage,
    )
    cache.addStamps(stamps.map(s => stamp({ position: { x: 50, y: 50 }, size: 40, ...s })))
    const tile = cache.getTile(0, 0)
    if (!tile) throw new Error('no tile')
    return tile.alpha
  }

  it('same doc pixel sampled across different strokes yields same alpha', () => {
    // First "stroke": two stamps at different positions. Second
    // "stroke": a single stamp at the second position only. Where the
    // same doc pixel is reached by both, the document-mapped texture
    // alpha must be identical.
    const aTwo = makeDocCache([
      { position: { x: 30, y: 50 }, size: 30 },
      { position: { x: 60, y: 50 }, size: 30 },
    ])
    const bOne = makeDocCache([
      { position: { x: 60, y: 50 }, size: 30 },
    ])
    // Sample a pixel that both rasterizations cover (close to (60,50)).
    // The 30 px stamp at (60,50) covers a ~15 px radius — pick (62,50).
    expect(aTwo[idx(62, 50)] ?? 0).toBe(bOne[idx(62, 50)] ?? 0)
  })

  it('two strokes at different positions share the same document texture grid', () => {
    // Build a single multi-stamp stroke spanning a long row to guarantee
    // many pixels are covered. Then build a second cache with one
    // stamp far enough away that there's no overlap. The texture
    // pattern is purely document-mapped, so the alpha at any covered
    // pixel must match what the first stroke wrote at that same pixel.
    const wide = makeDocCache([
      { position: { x: 30, y: 50 }, size: 30 },
      { position: { x: 60, y: 50 }, size: 30 },
      { position: { x: 90, y: 50 }, size: 30 },
    ])
    const isolated = makeDocCache([
      { position: { x: 90, y: 50 }, size: 30 },
    ])
    // Several pixels around (90, 50) are covered by both — they must
    // see the same document texture cell.
    let comparable = 0
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const x = 90 + dx
        const y = 50 + dy
        const a = wide[idx(x, y)] ?? 0
        const b = isolated[idx(x, y)] ?? 0
        if (a > 0 && b > 0) {
          // Same doc coordinate, same texture grid → equal alpha.
          expect(a).toBe(b)
          comparable++
        }
      }
    }
    expect(comparable).toBeGreaterThan(0)
  })

  it('stamp rotation does not move the document-mapped texture', () => {
    // A rotated stamp must read the same texture alpha at the same
    // doc pixels — texture is document-anchored, not stamp-anchored.
    // We only compare pixels that BOTH rasterizations actually cover
    // (rotation reshapes the footprint when aspect != 1).
    const noRot = makeDocCache([
      { position: { x: 50, y: 50 }, size: 30, rotation: 0 },
    ])
    const rot = makeDocCache([
      { position: { x: 50, y: 50 }, size: 30, rotation: Math.PI / 4 },
    ])
    let comparable = 0
    for (let y = 40; y <= 60; y++) {
      for (let x = 40; x <= 60; x++) {
        const a = noRot[idx(x, y)] ?? 0
        const b = rot[idx(x, y)] ?? 0
        if (a > 0 && b > 0) {
          // Both stamps cover this pixel — document-mapped texture
          // alpha is pose-independent, so a/b must match exactly.
          expect(a).toBe(b)
          comparable++
        }
      }
    }
    expect(comparable).toBeGreaterThan(20)
  })

  it('stroke direction does not move the document-mapped texture', () => {
    // Two multi-stamp strokes traversing the same doc range in opposite
    // directions. Document mapping ignores tangent/direction, so any
    // pixel both rasterizations cover must have identical alpha.
    const ltr = makeDocCache([
      { position: { x: 30, y: 50 }, size: 24 },
      { position: { x: 60, y: 50 }, size: 24 },
      { position: { x: 90, y: 50 }, size: 24 },
    ])
    const rtl = makeDocCache([
      { position: { x: 90, y: 50 }, size: 24 },
      { position: { x: 60, y: 50 }, size: 24 },
      { position: { x: 30, y: 50 }, size: 24 },
    ])
    let comparable = 0
    for (let y = 42; y <= 58; y++) {
      for (let x = 25; x <= 95; x++) {
        const a = ltr[idx(x, y)] ?? 0
        const b = rtl[idx(x, y)] ?? 0
        if (a > 0 && b > 0) {
          expect(a).toBe(b)
          comparable++
        }
      }
    }
    expect(comparable).toBeGreaterThan(50)
  })

  it('texture rotation pivots around document origin (still pose-independent)', () => {
    // With non-zero texture rotation, document mapping rotates the UV
    // around (0,0) — same doc pixel still sees the same alpha
    // regardless of stamp rotation.
    const rotateAroundDoc = (rot: number, stampRot: number): Uint8Array => {
      const tex = decodeOrThrow(buildCheckerTextureMask())
      const coverage: ResolvedBrushCoverage = {
        shapeAlpha: null,
        texture: {
          kind: 'custom', mapping: 'document', scale: 1, rotation: rot,
          opacity: 1, alpha: tex,
        },
      }
      const cache = new StrokeCoverageCache(
        { width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1,
        null, 'document', { kind: 'none' }, coverage,
      )
      cache.addStamps([stamp({ position: { x: 50, y: 50 }, size: 30, rotation: stampRot })])
      const tile = cache.getTile(0, 0)
      if (!tile) throw new Error('no tile')
      return tile.alpha
    }
    const a = rotateAroundDoc(0.4, 0)
    const b = rotateAroundDoc(0.4, Math.PI / 3)
    let comparable = 0
    for (let y = 40; y <= 60; y++) {
      for (let x = 40; x <= 60; x++) {
        const va = a[idx(x, y)] ?? 0
        const vb = b[idx(x, y)] ?? 0
        if (va > 0 && vb > 0) {
          expect(va).toBe(vb)
          comparable++
        }
      }
    }
    expect(comparable).toBeGreaterThan(10)
  })
})

describe('brush texture mapping produces visually distinct outputs', () => {
  // Regression: with the old period semantics, document/per-stroke/
  // per-stamp all collapsed to per-pixel noise on small brushes
  // because the period was tied to stamp.size. The new period uses
  // the texture's natural width (or the procedural fallback), so the
  // three modes paint genuinely different alpha bytes for the same
  // stroke.
  //
  // After the texture-mapping cleanup, per-stroke is true stroke-local
  // (no seed-based phase). The path itself supplies the U origin and
  // direction, so different stroke geometry — direction, position,
  // length — drives the pattern.
  const buildOnce = (
    mapping: 'document' | 'per-stroke' | 'per-stamp',
    stamps?: readonly Partial<StampCommand>[],
  ): Uint8Array => {
    // Use the procedural grain sampler — no asset, period falls back
    // to PROCEDURAL_TEXTURE_NATURAL_PERIOD. Tests stay deterministic
    // (grain is a closed-form hash).
    const coverage: ResolvedBrushCoverage = {
      shapeAlpha: null,
      texture: {
        kind: 'grain', mapping, scale: 1, rotation: 0, opacity: 1, alpha: null,
      },
    }
    const cache = new StrokeCoverageCache(
      { width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1,
      null, 'document', { kind: 'none' }, coverage,
    )
    const defaultStamps: Partial<StampCommand>[] = [
      { position: { x: 30, y: 50 }, size: 12 },
      { position: { x: 50, y: 50 }, size: 12 },
      { position: { x: 70, y: 50 }, size: 12 },
      { position: { x: 90, y: 50 }, size: 12 },
    ]
    cache.addStamps((stamps ?? defaultStamps).map(s => stamp(s)))
    const tile = cache.getTile(0, 0)
    if (!tile) throw new Error('no tile')
    return new Uint8Array(tile.alpha)
  }

  const countDifferingPixels = (a: Uint8Array, b: Uint8Array): number => {
    let n = 0
    for (let i = 0; i < a.length; i++) {
      if ((a[i] ?? 0) !== (b[i] ?? 0)) n++
    }
    return n
  }

  it('document, per-stroke, per-stamp produce different bytes for the same stroke', () => {
    const docBytes = buildOnce('document')
    const strokeBytes = buildOnce('per-stroke')
    const stampBytes = buildOnce('per-stamp')

    // Each pair must differ on a non-trivial number of pixels — if
    // periods collapse, a previous version of this code returned
    // identical bytes across all three modes (the bug that prompted
    // this test).
    expect(countDifferingPixels(docBytes, strokeBytes)).toBeGreaterThan(50)
    expect(countDifferingPixels(docBytes, stampBytes)).toBeGreaterThan(50)
    expect(countDifferingPixels(strokeBytes, stampBytes)).toBeGreaterThan(50)
  })

  it('per-stroke is stroke-local, not document-aligned', () => {
    // Per-stroke samples in stroke-local UV (cumulative stroke
    // distance + tangent projection) — not in document UV. A textured
    // stroke lays its own continuous pattern along its path rather
    // than revealing the canvas-fixed pattern.
    expect(countDifferingPixels(buildOnce('per-stroke'), buildOnce('document')))
      .toBeGreaterThan(50)
  })

  it('per-stroke does NOT line up across separate strokes painting different paths', () => {
    // Document mapping is canvas-fixed: identical inputs ⇒ identical
    // bytes. Per-stroke is stroke-local: a different stroke geometry
    // (here, a different start position) carries a different U
    // origin, so two such strokes do not share a canvas-fixed grid.
    const docA = buildOnce('document')
    const docB = buildOnce('document')
    expect(countDifferingPixels(docA, docB)).toBe(0)

    const strokeA = buildOnce('per-stroke', [
      { position: { x: 30, y: 50 }, size: 12 },
      { position: { x: 50, y: 50 }, size: 12 },
      { position: { x: 70, y: 50 }, size: 12 },
      { position: { x: 90, y: 50 }, size: 12 },
    ])
    // Stroke B starts at (40, 50) so the same doc pixel sees a
    // different cumulative stroke distance than stroke A — that's
    // what makes per-stroke "not canvas-fixed" across distinct
    // strokes.
    const strokeB = buildOnce('per-stroke', [
      { position: { x: 40, y: 50 }, size: 12 },
      { position: { x: 60, y: 50 }, size: 12 },
      { position: { x: 80, y: 50 }, size: 12 },
      { position: { x: 100, y: 50 }, size: 12 },
    ])
    expect(countDifferingPixels(strokeA, strokeB)).toBeGreaterThan(50)
  })

  it('per-stroke phase resets at the start of each stroke', () => {
    // Two strokes that traverse the SAME path with the SAME stamp
    // sequence get the SAME stroke-local UV — phase reset means each
    // stroke starts at cumulative=0 with the same tangent, so the
    // per-stroke pattern is purely a function of the path geometry.
    // (Document mapping has the same property, but for a different
    // reason: doc pixel ⇒ doc UV.)
    const a = buildOnce('per-stroke')
    const b = buildOnce('per-stroke')
    expect(countDifferingPixels(a, b)).toBe(0)
  })

  it('document-mapped grain stays canvas-fixed under overlapping dabs', () => {
    const scale = 0.45
    const size = 48
    const period = 64 * scale
    let fixture: {
      readonly x: number
      readonly y: number
      readonly left: number
      readonly right: number
      readonly docExpected: number
      readonly stampExpected: number
    } | null = null

    for (let y = 36; y <= 84 && !fixture; y++) {
      for (let x = 36; x <= 108 && !fixture; x++) {
        const docAlpha = sampleProceduralTextureAlpha('grain', (x + 0.5) / period, (y + 0.5) / period)
        if (docAlpha >= 0.12) continue
        for (const offset of [10, 14, 18, 22]) {
          const left = x - offset
          const right = x + offset
          const stampA = sampleProceduralTextureAlpha(
            'grain',
            (x + 0.5 - left) / (scale * size) + 0.5,
            (y + 0.5 - y) / (scale * size) + 0.5,
          )
          const stampB = sampleProceduralTextureAlpha(
            'grain',
            (x + 0.5 - right) / (scale * size) + 0.5,
            (y + 0.5 - y) / (scale * size) + 0.5,
          )
          const docExpected = docAlpha
          const stampExpected = Math.max(stampA, stampB)
          if (stampExpected - docExpected > 0.15) {
            fixture = { x, y, left, right, docExpected, stampExpected }
            break
          }
        }
      }
    }

    expect(fixture).not.toBeNull()
    if (!fixture) return

    const build = (mapping: 'document' | 'per-stamp'): Uint8Array => {
      const coverage: ResolvedBrushCoverage = {
        shapeAlpha: null,
        texture: { kind: 'grain', mapping, scale, rotation: 0, opacity: 1, alpha: null },
      }
      const cache = new StrokeCoverageCache(
        { width: 160, height: 128 }, COVERAGE_TILE_SIZE, 1, 1,
        { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
        'document',
        { kind: 'none' },
        coverage,
      )
      cache.addStamps([
        stamp({ position: { x: fixture.left, y: fixture.y }, size }),
        stamp({ position: { x: fixture.right, y: fixture.y }, size }),
      ])
      const tile = cache.getTile(0, 0)
      if (!tile) throw new Error('no tile')
      return tile.alpha
    }

    const docAlpha = build('document')[idx(fixture.x, fixture.y)] ?? 0
    const stampAlpha = build('per-stamp')[idx(fixture.x, fixture.y)] ?? 0

    expect(docAlpha).toBeLessThan(stampAlpha - 25)
    expect(docAlpha / 255).toBeCloseTo(fixture.docExpected, 1)
    expect(stampAlpha / 255).toBeCloseTo(fixture.stampExpected, 1)
  })

  it('document-mapped grain remains visible at dense 0.05 stamp spacing', () => {
    const scale = 0.45
    const size = 48
    const period = 64 * scale
    let low: { readonly x: number; readonly y: number; readonly a: number } | null = null
    for (let y = 44; y <= 84 && !low; y++) {
      for (let x = 44; x <= 116; x++) {
        const a = sampleProceduralTextureAlpha('grain', (x + 0.5) / period, (y + 0.5) / period)
        if (a > 0.05 && a < 0.12) {
          low = { x, y, a }
          break
        }
      }
    }
    expect(low).not.toBeNull()
    if (!low) return

    const coverage: ResolvedBrushCoverage = {
      shapeAlpha: null,
      texture: { kind: 'grain', mapping: 'document', scale, rotation: 0, opacity: 1, alpha: null },
    }
    const cache = new StrokeCoverageCache(
      { width: 160, height: 128 }, COVERAGE_TILE_SIZE, 1, 1,
      { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
      'document',
      { kind: 'none' },
      coverage,
    )
    const denseStep = size * 0.05
    const stamps: StampCommand[] = []
    for (let dx = -22; dx <= 22; dx += denseStep) {
      stamps.push(stamp({ position: { x: low.x + dx, y: low.y }, size }))
    }
    cache.addStamps(stamps)
    const tile = cache.getTile(0, 0)
    if (!tile) throw new Error('no tile')

    const denseAlpha = (tile.alpha[idx(low.x, low.y)] ?? 0) / 255
    expect(denseAlpha).toBeCloseTo(low.a, 1)
    expect(denseAlpha).toBeLessThan(0.18)
  })
})

describe('StrokeCoverageCache per-stroke is direction-aware', () => {
  // Two strokes that visit the SAME doc pixels but with different
  // tangents (e.g. left-to-right vs right-to-left) must produce
  // different per-stroke bytes — the texture rolls along the stroke
  // axis, so reversing the path reverses U.
  const buildStrokeWithStamps = (
    stamps: readonly StampCommand[],
    mapping: 'document' | 'per-stroke',
  ): Uint8Array => {
    const coverage: ResolvedBrushCoverage = {
      shapeAlpha: null,
      texture: {
        kind: 'grain', mapping, scale: 1, rotation: 0, opacity: 1, alpha: null,
      },
    }
    const cache = new StrokeCoverageCache(
      { width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1,
      null, 'document', { kind: 'none' }, coverage,
    )
    cache.addStamps(stamps)
    const tile = cache.getTile(0, 0)
    if (!tile) throw new Error('no tile')
    return new Uint8Array(tile.alpha)
  }

  const countDifferingPixels = (a: Uint8Array, b: Uint8Array): number => {
    let n = 0
    for (let i = 0; i < a.length; i++) {
      if ((a[i] ?? 0) !== (b[i] ?? 0)) n++
    }
    return n
  }

  it('per-stroke depends on stamp tangent direction', () => {
    // Forward stroke: pen-down at (30, 50), then sweep right.
    const forward = [
      stamp({ position: { x: 30, y: 50 }, size: 12, texStrokeSeed: 0 }),
      stamp({ position: { x: 50, y: 50 }, size: 12, texStrokeSeed: 0 }),
      stamp({ position: { x: 70, y: 50 }, size: 12, texStrokeSeed: 0 }),
      stamp({ position: { x: 90, y: 50 }, size: 12, texStrokeSeed: 0 }),
    ]
    // Reverse stroke: same doc positions visited in opposite order.
    // The stamp tangents flip sign, and cumulative distance increases
    // along the new direction — stroke-local U is genuinely different.
    const reverse = [
      stamp({ position: { x: 90, y: 50 }, size: 12, texStrokeSeed: 0 }),
      stamp({ position: { x: 70, y: 50 }, size: 12, texStrokeSeed: 0 }),
      stamp({ position: { x: 50, y: 50 }, size: 12, texStrokeSeed: 0 }),
      stamp({ position: { x: 30, y: 50 }, size: 12, texStrokeSeed: 0 }),
    ]
    const fwdBytes = buildStrokeWithStamps(forward, 'per-stroke')
    const revBytes = buildStrokeWithStamps(reverse, 'per-stroke')
    // Direction-aware: byte set differs.
    expect(countDifferingPixels(fwdBytes, revBytes)).toBeGreaterThan(50)

    // Sanity: under document mapping, forward and reverse paint the
    // same doc pixels with the same alpha (modulo overlap order, but
    // here all stamps overwrite each other's centers identically).
    const fwdDoc = buildStrokeWithStamps(forward, 'document')
    const revDoc = buildStrokeWithStamps(reverse, 'document')
    expect(countDifferingPixels(fwdDoc, revDoc)).toBe(0)
  })

  it('per-stroke uses cumulative stroke distance (longer prefix shifts pattern)', () => {
    // Two strokes that visit the SAME terminal pixel but arrive via
    // different cumulative path lengths must see different
    // stroke-local U at that pixel — the cumulative term is the
    // whole reason the texture flows continuously along the stroke.
    const short = [
      stamp({ position: { x: 70, y: 50 }, size: 12, texStrokeSeed: 0 }),
      stamp({ position: { x: 90, y: 50 }, size: 12, texStrokeSeed: 0 }),
    ]
    const long = [
      stamp({ position: { x: 30, y: 50 }, size: 12, texStrokeSeed: 0 }),
      stamp({ position: { x: 50, y: 50 }, size: 12, texStrokeSeed: 0 }),
      stamp({ position: { x: 70, y: 50 }, size: 12, texStrokeSeed: 0 }),
      stamp({ position: { x: 90, y: 50 }, size: 12, texStrokeSeed: 0 }),
    ]
    const shortBytes = buildStrokeWithStamps(short, 'per-stroke')
    const longBytes = buildStrokeWithStamps(long, 'per-stroke')
    // The terminal-stamp footprint at (90, 50) is reached in both
    // strokes, but the stamp at (90, 50) carries a different
    // cumulativeStrokeDistance (20 vs 60), so the byte map there
    // differs.
    expect(countDifferingPixels(shortBytes, longBytes)).toBeGreaterThan(50)
  })
})

describe('StrokeCoverageCache per-stamp re-anchors per dab', () => {
  // Per-stamp UV is dab-local: the texture restarts at the stamp's
  // own center, so two stamps placed at different doc positions read
  // their own copy of the pattern around their own footprint.
  const buildPerStamp = (
    stamps: readonly Partial<StampCommand>[],
  ): Uint8Array => {
    const coverage: ResolvedBrushCoverage = {
      shapeAlpha: null,
      texture: {
        kind: 'grain', mapping: 'per-stamp', scale: 1, rotation: 0,
        opacity: 1, alpha: null,
      },
    }
    const cache = new StrokeCoverageCache(
      { width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1,
      null, 'document', { kind: 'none' }, coverage,
    )
    cache.addStamps(stamps.map(s => stamp(s)))
    const tile = cache.getTile(0, 0)
    if (!tile) throw new Error('no tile')
    return new Uint8Array(tile.alpha)
  }

  const localDab = (dabX: number, dabY: number): Uint8Array => {
    // Sample the per-stamp byte pattern within a 9x9 neighborhood
    // around the dab center. The texture is dab-local so this
    // neighborhood should match across stamps placed at different
    // doc positions.
    const bytes = buildPerStamp([{ position: { x: dabX, y: dabY }, size: 30 }])
    const idxLocal = (x: number, y: number) =>
      (COVERAGE_TILE_SIZE - 1 - y) * COVERAGE_TILE_SIZE + x
    const out = new Uint8Array(9 * 9)
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        out[(dy + 4) * 9 + (dx + 4)] = bytes[idxLocal(dabX + dx, dabY + dy)] ?? 0
      }
    }
    return out
  }

  const countDifferingPixels = (a: Uint8Array, b: Uint8Array): number => {
    let n = 0
    for (let i = 0; i < a.length; i++) {
      if ((a[i] ?? 0) !== (b[i] ?? 0)) n++
    }
    return n
  }

  it('two stamps at different doc positions share the same dab-local pattern', () => {
    // Per-stamp re-anchors at each dab center, so the byte pattern
    // measured in stamp-local coordinates around two different dab
    // centers is identical.
    const a = localDab(50, 50)
    const b = localDab(80, 60)
    expect(countDifferingPixels(a, b)).toBe(0)
  })

  it('per-stamp differs from per-stroke and document for the same stamps', () => {
    // Per-stamp for the same stamps should differ from per-stroke
    // (which projects onto a tangent) and document (which is
    // canvas-fixed).
    const stamps: readonly Partial<StampCommand>[] = [
      { position: { x: 30, y: 50 }, size: 12 },
      { position: { x: 50, y: 50 }, size: 12 },
      { position: { x: 70, y: 50 }, size: 12 },
    ]
    const buildWithMapping = (
      mapping: 'document' | 'per-stroke' | 'per-stamp',
    ): Uint8Array => {
      const coverage: ResolvedBrushCoverage = {
        shapeAlpha: null,
        texture: {
          kind: 'grain', mapping, scale: 1, rotation: 0, opacity: 1, alpha: null,
        },
      }
      const cache = new StrokeCoverageCache(
        { width: 256, height: 256 }, COVERAGE_TILE_SIZE, 1, 1,
        null, 'document', { kind: 'none' }, coverage,
      )
      cache.addStamps(stamps.map(s => stamp(s)))
      const tile = cache.getTile(0, 0)
      if (!tile) throw new Error('no tile')
      return new Uint8Array(tile.alpha)
    }
    const stampBytes = buildWithMapping('per-stamp')
    const strokeBytes = buildWithMapping('per-stroke')
    const docBytes = buildWithMapping('document')
    expect(countDifferingPixels(stampBytes, strokeBytes)).toBeGreaterThan(50)
    expect(countDifferingPixels(stampBytes, docBytes)).toBeGreaterThan(50)
  })
})
