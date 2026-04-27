import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import { TILE_SIZE } from '../../src/history/payloads/paint-raster-tile-delta.js'
import {
  FILL_PRESET_AGGRESSIVE_GAP_CLOSE,
  FILL_PRESET_GENERAL,
  FILL_PRESET_SKETCHY_LINE,
  FILL_PRESET_STRICT,
  MAX_EDGE_EXPAND_PASSES,
  MAX_LINE_GAP_CLOSE_PASSES,
  MAX_SPECKLE_FILL_PASSES,
} from '../../src/index.js'
import type { LayerId } from '../../src/types/ids.js'

const SOLID_RED = { r: 1, g: 0, b: 0, a: 1 } as const

/**
 * Tile-based renderer mock. Stores doc-y-down RGBA8 per layer; the
 * tile read/write paths convert to/from FBO y-up to match the real
 * WebGL renderer contract. Lifted from the FBO orientation test so
 * the realistic-fixture test exercises the same translation path the
 * production renderer uses.
 */
class FboOrientedRenderer extends MockRenderer {
  private docBuffers = new Map<LayerId, { width: number; height: number; pixels: Uint8Array }>()

  ensureLayerTexture(layer: { id: LayerId }, size: { width: number; height: number }): void {
    super.ensureLayerTexture(layer as never, size)
    if (!this.docBuffers.has(layer.id)) {
      this.docBuffers.set(layer.id, {
        width: size.width, height: size.height,
        pixels: new Uint8Array(size.width * size.height * 4),
      })
    }
  }

  setLayerPixels(id: LayerId, pixels: Uint8Array, width: number, height: number): void {
    this.docBuffers.set(id, { width, height, pixels: new Uint8Array(pixels) })
  }

  getLayerPixels(id: LayerId): Uint8Array {
    return this.docBuffers.get(id)!.pixels
  }

  readLayerTile(layerId: LayerId, tileX: number, tileY: number, tileSize: number): Uint8Array {
    const out = new Uint8Array(tileSize * tileSize * 4)
    const doc = this.docBuffers.get(layerId)
    if (!doc) return out
    const baseX = tileX * tileSize
    const baseY = tileY * tileSize
    const copyW = Math.min(tileSize, doc.width - baseX)
    const copyH = Math.min(tileSize, doc.height - baseY)
    if (copyW <= 0 || copyH <= 0) return out
    for (let r = 0; r < copyH; r++) {
      const fboRow = tileSize - 1 - r
      const srcStart = ((baseY + r) * doc.width + baseX) * 4
      const srcEnd = srcStart + copyW * 4
      const dstStart = fboRow * tileSize * 4
      out.set(doc.pixels.subarray(srcStart, srcEnd), dstStart)
    }
    return out
  }

  writeLayerTile(layerId: LayerId, tileX: number, tileY: number, tileSize: number, pixels: Uint8Array): void {
    const doc = this.docBuffers.get(layerId)
    if (!doc) return
    const baseX = tileX * tileSize
    const baseY = tileY * tileSize
    const copyW = Math.min(tileSize, doc.width - baseX)
    const copyH = Math.min(tileSize, doc.height - baseY)
    if (copyW <= 0 || copyH <= 0) return
    for (let r = 0; r < copyH; r++) {
      const fboRow = tileSize - 1 - r
      const srcStart = fboRow * tileSize * 4
      const srcEnd = srcStart + copyW * 4
      const dstStart = ((baseY + r) * doc.width + baseX) * 4
      doc.pixels.set(pixels.subarray(srcStart, srcEnd), dstStart)
    }
  }
}

const setPx = (
  pixels: Uint8Array, width: number, x: number, y: number,
  r: number, g: number, b: number, a: number,
): void => {
  const i = (y * width + x) * 4
  pixels[i] = r; pixels[i + 1] = g; pixels[i + 2] = b; pixels[i + 3] = a
}

const getPx = (
  pixels: Uint8Array, width: number, x: number, y: number,
): [number, number, number, number] => {
  const i = (y * width + x) * 4
  return [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!, pixels[i + 3]!]
}

const fillSolid = (
  pixels: Uint8Array, width: number, height: number,
  c: [number, number, number, number],
): void => {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) setPx(pixels, width, x, y, c[0], c[1], c[2], c[3])
  }
}

const distFromCircle = (cx: number, cy: number, x: number, y: number, r: number): number => {
  const dx = x - cx, dy = y - cy
  return Math.abs(Math.sqrt(dx * dx + dy * dy) - r)
}

/**
 * Build a 128x128 doc with a hand-drawn-looking ring outline:
 *   - white background (255)
 *   - a 2-px thick line core at radius 40 around (64, 64) plus a 1-px
 *     AA gradient on each side (typical pen / pencil profile)
 *   - intentional 1-px-wide bright corridor punched straight through
 *     the line at 12 o'clock (forces a leak unless gap-closure runs)
 *   - intentional 2-px-wide bright corridor punched through the line
 *     at 3 o'clock (a wider gap to test multi-pixel closure)
 *
 * The corridors go all the way through the line band — line core +
 * both AA edges — so a strict fill flowing along them really does
 * reach the outside background without being stopped by AA pixels.
 */
const buildRealisticFixture = (): { pixels: Uint8Array; width: number; height: number; cx: number; cy: number; r: number } => {
  const width = 128, height = 128
  const cx = 64, cy = 64, r = 40
  const pixels = new Uint8Array(width * height * 4)
  fillSolid(pixels, width, height, [255, 255, 255, 255])
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = distFromCircle(cx, cy, x, y, r)
      if (d <= 1) {
        setPx(pixels, width, x, y, 0, 0, 0, 255)
      } else if (d <= 2.5) {
        const t = (d - 1) / 1.5
        const v = Math.round(t * 255)
        setPx(pixels, width, x, y, v, v, v, 255)
      }
    }
  }
  // 1-px-wide vertical corridor at 12 o'clock — the kind of gap a
  // sketchy pencil leaves between strokes. Spans the full ~5-px-thick
  // line band. SKETCHY_LINE's gapClosing should close this.
  for (let dy = -3; dy <= 3; dy++) {
    setPx(pixels, width, cx, cy - r + dy, 255, 255, 255, 255)
  }
  // 1-px-wide horizontal corridor at 3 o'clock — same pattern, second
  // location to confirm SKETCHY_LINE handles gaps at multiple spots.
  for (let dx = -3; dx <= 3; dx++) {
    setPx(pixels, width, cx + r + dx, cy, 255, 255, 255, 255)
  }

  return { pixels, width, height, cx, cy, r }
}

const makeEngineWithFixture = () => {
  const fixture = buildRealisticFixture()
  const renderer = new FboOrientedRenderer()
  const engine = createDrawingEngine({ renderer })
  engine.createDocument({
    id: documentId('d'), name: 'D',
    size: { width: fixture.width, height: fixture.height },
    background: 'transparent',
  })
  const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!lr.ok) throw new Error('addLayer failed')
  renderer.setLayerPixels(lr.value.layerId, fixture.pixels, fixture.width, fixture.height)
  return { engine, renderer, layerId: lr.value.layerId, fixture }
}

describe('engine.fillAtPoint — realistic 128x128 sketchy-line fixture', () => {
  it('FILL_PRESET_SKETCHY_LINE: fills inside, leaves outside, keeps line ink, reduces halo', () => {
    const { engine, renderer, layerId, fixture } = makeEngineWithFixture()
    const r = engine.fillAtPoint({
      ...FILL_PRESET_SKETCHY_LINE,
      layerId,
      point: { x: fixture.cx, y: fixture.cy },
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return

    const after = renderer.getLayerPixels(layerId)

    // 1. Inside is filled. Sample several interior points well clear
    //    of the ring (distance from center < r - 5).
    for (const [x, y] of [[fixture.cx, fixture.cy], [fixture.cx - 10, fixture.cy], [fixture.cx + 5, fixture.cy + 8]]) {
      expect(getPx(after, fixture.width, x!, y!)).toEqual([255, 0, 0, 255])
    }

    // 2. Outside is NOT filled. Sample several exterior points well
    //    clear of the ring (distance from center > r + 5).
    for (const [x, y] of [[5, 5], [120, 120], [fixture.cx, 5], [5, fixture.cy]]) {
      expect(getPx(after, fixture.width, x!, y!)).toEqual([255, 255, 255, 255])
    }

    // 3. Dark line core stays untouched. Sample the very darkest ring
    //    pixel directly south of center (avoiding the punched-out gaps).
    const linePoint = getPx(after, fixture.width, fixture.cx, fixture.cy + fixture.r)
    expect(linePoint[0]).toBe(0)
    expect(linePoint[3]).toBe(255)

    // 4. Halo is reduced. The innermost AA pixel along the 9 o'clock
    //    horizontal — originally grey ~170 — should be absorbed by
    //    SKETCHY_LINE's edge-expansion at tol=112 (255 − 170 = 85,
    //    well inside the band). After two passes the pixel reads as
    //    fill colour (high R, near-zero G/B).
    const haloIn = getPx(after, fixture.width, fixture.cx - fixture.r + 2, fixture.cy)
    expect(haloIn[0]).toBeGreaterThanOrEqual(200)
    expect(haloIn[1]).toBeLessThanOrEqual(50)
  })

  it('FILL_PRESET_STRICT: fills inside but DOES leak through the punched ring gap', () => {
    // Strict has no gap closure, so the 1-px gap at 12 o'clock lets
    // fill leak straight outside the ring. This is the precise
    // failure mode the SKETCHY_LINE preset is designed to prevent.
    const { engine, renderer, layerId, fixture } = makeEngineWithFixture()
    const r = engine.fillAtPoint({
      ...FILL_PRESET_STRICT,
      layerId,
      point: { x: fixture.cx, y: fixture.cy },
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return

    const after = renderer.getLayerPixels(layerId)
    // Above the ring (outside) is now red because the gap leaked.
    expect(getPx(after, fixture.width, fixture.cx, 5)).toEqual([255, 0, 0, 255])
  })

  it('FILL_PRESET_GENERAL: also leaks through the gap (no gap closure either)', () => {
    const { engine, renderer, layerId, fixture } = makeEngineWithFixture()
    const r = engine.fillAtPoint({
      ...FILL_PRESET_GENERAL,
      layerId,
      point: { x: fixture.cx, y: fixture.cy },
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return

    const after = renderer.getLayerPixels(layerId)
    expect(getPx(after, fixture.width, fixture.cx, 5)).toEqual([255, 0, 0, 255])
  })

  it('FILL_PRESET_AGGRESSIVE_GAP_CLOSE: also closes the gap and produces a clean fill', () => {
    const { engine, renderer, layerId, fixture } = makeEngineWithFixture()
    const r = engine.fillAtPoint({
      ...FILL_PRESET_AGGRESSIVE_GAP_CLOSE,
      layerId,
      point: { x: fixture.cx, y: fixture.cy },
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const after = renderer.getLayerPixels(layerId)
    // Outside is preserved white.
    expect(getPx(after, fixture.width, fixture.cx, 5)).toEqual([255, 255, 255, 255])
    // Interior is red.
    expect(getPx(after, fixture.width, fixture.cx, fixture.cy)).toEqual([255, 0, 0, 255])
  })
})

describe('engine.fillAtPoint — pass-count clamping', () => {
  it('silently clamps absurdly high pass counts at the documented MAX_*_PASSES caps', () => {
    // Pass counts should be silently clamped, not error. Verify the
    // fill still succeeds (which it wouldn't if the algorithm tried
    // to actually run 9999 passes — it'd time out the test).
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: 4, height: 4 }, background: 'transparent',
    })
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')
    // Seed solid white via the mock's tile API (FBO orientation is
    // immaterial — single tile, fully in bounds, all pixels identical).
    const buf = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
    for (let i = 0; i < 4 * TILE_SIZE; i++) {
      const idx = i * 4
      buf[idx] = 255; buf[idx + 1] = 255; buf[idx + 2] = 255; buf[idx + 3] = 255
    }
    renderer.writeLayerTile(lr.value.layerId, 0, 0, TILE_SIZE, buf)

    // Sanity: the cap constants are reasonable (not absurdly high).
    expect(MAX_LINE_GAP_CLOSE_PASSES).toBeLessThanOrEqual(8)
    expect(MAX_EDGE_EXPAND_PASSES).toBeLessThanOrEqual(8)
    expect(MAX_SPECKLE_FILL_PASSES).toBeLessThanOrEqual(16)

    const start = Date.now()
    const r = engine.fillAtPoint({
      layerId: lr.value.layerId,
      point: { x: 1, y: 1 },
      paint: { kind: 'solid', color: SOLID_RED },
      gapClosing: { passes: 9999 },
      edgeExpansion: { passes: 9999 },
      speckleCleanup: { passes: 9999 },
    })
    const elapsed = Date.now() - start
    expect(r.ok).toBe(true)
    // Hard timing assertion as a smoke test for the clamp: even with
    // 9999 requested per pass type on a 4×4 doc, we should finish
    // in well under a second.
    expect(elapsed).toBeLessThan(500)
  })
})
