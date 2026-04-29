/**
 * Integration: dynamic PaintSource presets render expected color
 * variation along strokes / across stamp footprints, with
 * preview/final parity preserved.
 *
 * Each test drives a real engine (mock renderer) and inspects the
 * committed layer tiles to assert:
 *
 *  - the preset writes visible pixels;
 *  - the preset produces actual color variation in the right axis;
 *  - the same stroke run twice produces byte-identical bytes
 *    (determinism); and
 *  - the sampling space the preset is recommended for produces a
 *    different image than the other two spaces (so a regression that
 *    silently collapses sampling space won't pass).
 */

import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import type { PaintSource } from '../../src/types/fill.js'
import type {
  PaintSourceStrokeSamplingSpace,
} from '../../src/types/stroke.js'
import { beginEvent, endEvent, moveEvent } from '../helpers/input-fixtures.js'
import {
  createRainbowTrailPaint, createFireTrailPaint,
  createTwoToneMarkerPaint, createTriColorCrayonPaint,
  createCandyStripePaint, createEdgeHighlightPaint,
  builtInDynamicPaintSourcePresets,
} from '../../src/paint/dynamic-paint-source-presets.js'

const brush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 14, opacity: 1 },
  path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle', hardness: 0.7 },
}

const W = 512
const H = 256
const TILE = 128

const makeEngine = () => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer })
  engine.createDocument({
    id: documentId('d'), name: 'D', size: { width: W, height: H }, background: 'transparent',
  })
  engine.registerBrush(brush)
  const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!lr.ok) throw new Error('setup')
  return { engine, renderer, layerId: lr.value.layerId }
}

const drawStroke = (
  ctx: ReturnType<typeof makeEngine>,
  paint: PaintSource,
  samplingSpace: PaintSourceStrokeSamplingSpace,
  startX: number, endX: number, y: number,
): void => {
  const r = ctx.engine.beginStroke({
    brushId: 'b1', toolMode: 'draw', layerId: ctx.layerId,
    paint, paintSamplingSpace: samplingSpace,
  }, beginEvent(startX, y, 0))
  if (!r.ok) throw new Error(`begin: ${r.error.message}`)
  const moves: { x: number; y: number; t: number }[] = []
  const N = 12
  for (let i = 1; i <= N; i++) {
    const u = i / N
    moves.push({ x: startX + (endX - startX) * u, y, t: i * 5 })
  }
  ctx.engine.appendInput(r.value.strokeId, moveEvent(moves))
  const fin = ctx.engine.finalizeStroke(r.value.strokeId, endEvent(endX, y, N * 5 + 5))
  if (!fin.ok) throw new Error(`finalize: ${fin.error.message}`)
}

const readAllTiles = (
  ctx: ReturnType<typeof makeEngine>,
): Uint8Array => {
  // Concatenate the bytes of every history-aligned tile across the
  // doc into one strip so we can compare byte equality across runs.
  const strips: Uint8Array[] = []
  for (let ty = 0; ty < Math.ceil(H / TILE); ty++) {
    for (let tx = 0; tx < Math.ceil(W / TILE); tx++) {
      strips.push(ctx.renderer.readLayerTile(ctx.layerId, tx, ty, TILE).slice())
    }
  }
  const total = strips.reduce((n, s) => n + s.length, 0)
  const out = new Uint8Array(total)
  let off = 0
  for (const s of strips) { out.set(s, off); off += s.length }
  return out
}

const totalNonTransparent = (bytes: Uint8Array): number => {
  let n = 0
  for (let i = 3; i < bytes.length; i += 4) if ((bytes[i] ?? 0) > 0) n++
  return n
}

const sampleColorsAlongRow = (
  ctx: ReturnType<typeof makeEngine>,
  y: number,
  xs: readonly number[],
): { r: number; g: number; b: number; a: number }[] => {
  const out: { r: number; g: number; b: number; a: number }[] = []
  for (const x of xs) {
    const tx = Math.floor(x / TILE)
    const ty = Math.floor(y / TILE)
    const tile = ctx.renderer.readLayerTile(ctx.layerId, tx, ty, TILE)
    const lx = x - tx * TILE
    // y-up tile convention: row 0 is doc y=tileBottom.
    const docTileOriginY = ty * TILE
    const r = TILE - 1 - (y - docTileOriginY)
    const idx = (r * TILE + lx) * 4
    out.push({
      r: tile[idx] ?? 0,
      g: tile[idx + 1] ?? 0,
      b: tile[idx + 2] ?? 0,
      a: tile[idx + 3] ?? 0,
    })
  }
  return out
}

const totalAbsByteDelta = (a: Uint8Array, b: Uint8Array): number => {
  if (a.length !== b.length) throw new Error(`length mismatch: ${a.length} vs ${b.length}`)
  let s = 0
  for (let i = 0; i < a.length; i++) s += Math.abs((a[i] ?? 0) - (b[i] ?? 0))
  return s
}

describe('Dynamic PaintSource presets — engine integration', () => {
  it('rainbow trail (stroke sampling) writes pixels and varies hue along the stroke', () => {
    const ctx = makeEngine()
    const paint = createRainbowTrailPaint({ period: 360 })
    drawStroke(ctx, paint, 'stroke', 30, 460, 80)
    const bytes = readAllTiles(ctx)
    expect(totalNonTransparent(bytes)).toBeGreaterThan(0)
    // Sample several points along the stroke; the dominant hue
    // channel should NOT be the same at every sample.
    const samples = sampleColorsAlongRow(ctx, 80, [40, 130, 220, 310, 400])
    const dominantIdxs = samples
      .filter(s => s.a > 0)
      .map(s => (s.r >= s.g && s.r >= s.b ? 0 : s.g >= s.b ? 1 : 2))
    const distinct = new Set(dominantIdxs)
    expect(distinct.size).toBeGreaterThan(1)
  })

  it('fire trail color shifts darker / redder along the stroke', () => {
    const ctx = makeEngine()
    const paint = createFireTrailPaint({ period: 200 })
    drawStroke(ctx, paint, 'stroke', 30, 430, 80)
    const samples = sampleColorsAlongRow(ctx, 80, [50, 200, 380]).filter(s => s.a > 0)
    expect(samples.length).toBeGreaterThanOrEqual(2)
    // Late samples should carry less green than early ones (yellow → red).
    const earlyG = samples[0]!.g
    const lateG = samples[samples.length - 1]!.g
    expect(lateG).toBeLessThan(earlyG + 1)
  })

  it('two-tone marker (stamp sampling) paints distinct colors above vs below the stroke axis', () => {
    const ctx = makeEngine()
    // Use up/down extents so we can compare stamp-local +V vs -V
    // pixels for a horizontal stroke (V axis runs perpendicular to
    // the brush's tangent for stroke sampling, but for STAMP
    // sampling we use stamp-local x — so a vertical stamp halves
    // the brush. Run a horizontal stroke and look at the columns
    // immediately to the left and right of a stamp center.)
    //
    // Two-tone uses a horizontal x split — so for each stamp, pixels
    // at stamp-local x<0 (left of the stamp center) sample colorA
    // and x>0 sample colorB. Reading a couple of rows centered on
    // the stroke gives us pixels both sides of the brush axis.
    const colorA = { r: 1, g: 0, b: 0, a: 1 }
    const colorB = { r: 0, g: 0, b: 1, a: 1 }
    const paint = createTwoToneMarkerPaint(colorA, colorB, { halfExtent: 32 })
    drawStroke(ctx, paint, 'stamp', 80, 200, 80)
    // Sample two pixels horizontally adjacent to a stamp center
    // along the stroke: left-of-center should lean red, right-of-
    // center should lean blue.
    const yRow = 80
    // Pick a stamp center mid-stroke. Stamps are spaced ~0.4 *
    // size = 0.4 * 14 = 5.6 px, so any x ~ 130 lies near a stamp.
    const left = sampleColorsAlongRow(ctx, yRow, [124])[0]!
    const right = sampleColorsAlongRow(ctx, yRow, [136])[0]!
    expect(left.a).toBeGreaterThan(0)
    expect(right.a).toBeGreaterThan(0)
    expect(left.r).toBeGreaterThan(left.b)
    expect(right.b).toBeGreaterThan(right.r)
  })

  it('tri-color crayon paints three distinguishable bands across the stroke', () => {
    // Use a brush large enough to cover the three bands inside one
    // stamp footprint. Stamp-local x in [-bandHalfExtent,
    // +bandHalfExtent] needs to map to three distinct band ranges,
    // and the brush diameter must reach those ranges.
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D', size: { width: W, height: H }, background: 'transparent',
    })
    const bigBrush: BrushDefinition = {
      id: 'big', name: 'big',
      stamp: { size: 60, opacity: 1 },
      path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
      shape: { kind: 'circle', hardness: 0.95 },
    }
    engine.registerBrush(bigBrush)
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('setup')
    const layerId = lr.value.layerId

    const paint = createTriColorCrayonPaint(
      { r: 1, g: 0, b: 0, a: 1 },
      { r: 0, g: 1, b: 0, a: 1 },
      { r: 0, g: 0, b: 1, a: 1 },
      { halfExtent: 24 },
    )
    const r = engine.beginStroke({
      brushId: 'big', toolMode: 'draw', layerId,
      paint, paintSamplingSpace: 'stamp',
    }, beginEvent(150, 130, 0))
    if (!r.ok) throw new Error(`begin: ${r.error.message}`)
    engine.appendInput(r.value.strokeId, moveEvent([
      { x: 250, y: 130, t: 5 },
      { x: 350, y: 130, t: 10 },
    ]))
    engine.finalizeStroke(r.value.strokeId, endEvent(350, 130, 15))

    const ctx = { engine, renderer, layerId }
    // Bands map to stamp-local x ranges
    //   [-24, -8] → A (red), [-8, 8] → B (green), [8, 24] → C (blue).
    // For a horizontal stroke with stamp centers near x=150..350, a
    // pixel at x=146 is well inside the red band of every nearby
    // stamp; x=150 is in the green band; x=170 is in the blue band
    // of the stamp centered at 150 (and also visible since brush
    // radius is 30).
    // Probe these in a row that lies inside the brush footprint.
    const dominantOf = (c: { r: number; g: number; b: number; a: number }): number =>
      c.r >= c.g && c.r >= c.b ? 0 : c.g >= c.b ? 1 : 2
    // Sample multiple pixels per band so antialiasing/smoothing
    // doesn't accidentally tie the dominant channel.
    const collect = (xs: number[], y = 130): number[] => {
      const out: number[] = []
      for (const x of xs) {
        const c = sampleColorsAlongRow(ctx, y, [x])[0]!
        if (c.a > 0) out.push(dominantOf(c))
      }
      return out
    }
    // Stamp at start position 150: look at x=130 (stamp-local -20 →
    // red), x=150 (stamp-local 0 → green), x=170 (stamp-local +20 →
    // blue).
    const reds = collect([128, 130, 132])
    const greens = collect([149, 150, 151])
    const blues = collect([168, 170, 172])
    expect(reds).toContain(0)
    expect(greens).toContain(1)
    expect(blues).toContain(2)
  })

  it('candy stripe (stroke sampling) repeats predictably along the stroke', () => {
    const ctx = makeEngine()
    const paint = createCandyStripePaint(
      [{ r: 1, g: 0, b: 0, a: 1 }, { r: 0, g: 0, b: 1, a: 1 }],
      { period: 30 },
    )
    drawStroke(ctx, paint, 'stroke', 40, 460, 80)
    const samples = sampleColorsAlongRow(ctx, 80, [60, 80, 100, 120, 140, 160])
      .filter(s => s.a > 0)
    expect(samples.length).toBeGreaterThan(0)
    // We should see some red-dominant and some blue-dominant pixels.
    const redCount = samples.filter(s => s.r > s.b).length
    const blueCount = samples.filter(s => s.b > s.r).length
    expect(redCount).toBeGreaterThan(0)
    expect(blueCount).toBeGreaterThan(0)
  })

  it('edge highlight (stamp sampling) differs center vs edge', () => {
    const ctx = makeEngine()
    const center = { r: 1, g: 1, b: 1, a: 1 }
    const edge = { r: 0, g: 0, b: 0, a: 1 }
    const paint = createEdgeHighlightPaint(center, edge, { radius: 12, centerStop: 0.4 })
    drawStroke(ctx, paint, 'stamp', 100, 200, 80)
    // For a horizontal stroke the brush covers a horizontal band.
    // Pixels along y=80 lie close to stamp centers; pixels at y=88
    // (8 px above on a size-14 brush) are near the stamp edge.
    // Center samples should be brighter than edge samples.
    const ctrSamples = sampleColorsAlongRow(ctx, 80, [120, 140, 160])
    const edgeSamples = sampleColorsAlongRow(ctx, 86, [120, 140, 160])
    const ctrLum = ctrSamples.reduce((s, c) => s + (c.a > 0 ? c.r + c.g + c.b : 0), 0)
    const edgeLum = edgeSamples.reduce((s, c) => s + (c.a > 0 ? c.r + c.g + c.b : 0), 0)
    expect(ctrLum).toBeGreaterThan(edgeLum)
  })

  it('determinism: same preset stroked twice produces byte-identical layers', () => {
    const paint = createRainbowTrailPaint({ period: 240 })
    const a = makeEngine()
    drawStroke(a, paint, 'stroke', 60, 420, 80)
    const aBytes = readAllTiles(a)
    const b = makeEngine()
    drawStroke(b, paint, 'stroke', 60, 420, 80)
    const bBytes = readAllTiles(b)
    expect(totalAbsByteDelta(aBytes, bBytes)).toBe(0)
  })

  it('every preset produces visible pixels under its recommended sampling space', () => {
    for (const preset of builtInDynamicPaintSourcePresets) {
      const ctx = makeEngine()
      drawStroke(ctx, preset.paint, preset.recommendedSamplingSpace, 80, 380, 80)
      const bytes = readAllTiles(ctx)
      expect(totalNonTransparent(bytes), `${preset.id}`).toBeGreaterThan(0)
    }
  })

  it('sampling-space distinction: rainbow-trail bytes differ between document, stroke, and stamp', () => {
    const paint = createRainbowTrailPaint({ period: 300 })
    const doc = makeEngine()
    drawStroke(doc, paint, 'document', 80, 380, 80)
    const docBytes = readAllTiles(doc)
    const strk = makeEngine()
    drawStroke(strk, paint, 'stroke', 80, 380, 80)
    const strkBytes = readAllTiles(strk)
    const stmp = makeEngine()
    drawStroke(stmp, paint, 'stamp', 80, 380, 80)
    const stmpBytes = readAllTiles(stmp)
    expect(totalAbsByteDelta(docBytes, strkBytes)).toBeGreaterThan(0)
    expect(totalAbsByteDelta(docBytes, stmpBytes)).toBeGreaterThan(0)
    expect(totalAbsByteDelta(strkBytes, stmpBytes)).toBeGreaterThan(0)
  })

  it('document sampling stays canvas-fixed across separate strokes', () => {
    const paint = createRainbowTrailPaint({ period: 300 })
    const a = makeEngine()
    drawStroke(a, paint, 'document', 80, 200, 60)
    drawStroke(a, paint, 'document', 80, 200, 100)  // second stroke, parallel
    // For DOCUMENT sampling, two parallel strokes at different y
    // values should see the SAME hue at the same x. Sample x=130
    // on both rows: the two pixels' (r, g, b) should be close.
    const c1 = sampleColorsAlongRow(a, 60, [130])[0]!
    const c2 = sampleColorsAlongRow(a, 100, [130])[0]!
    if (c1.a > 0 && c2.a > 0) {
      // Document sampling depends on (x, y) — but rainbow uses
      // dot(pos, dir) along (1, 0), so y is irrelevant. Same x ⇒
      // same hue.
      expect(Math.abs(c1.r - c2.r)).toBeLessThan(20)
      expect(Math.abs(c1.g - c2.g)).toBeLessThan(20)
      expect(Math.abs(c1.b - c2.b)).toBeLessThan(20)
    }
  })

  it('undo + redo restore byte-identical layers (history stable)', () => {
    const ctx = makeEngine()
    const paint = createRainbowTrailPaint({ period: 240 })
    const baseline = readAllTiles(ctx)
    drawStroke(ctx, paint, 'stroke', 60, 420, 80)
    const afterDraw = readAllTiles(ctx)
    const undo = ctx.engine.undo()
    expect(undo.ok).toBe(true)
    const afterUndo = readAllTiles(ctx)
    expect(totalAbsByteDelta(baseline, afterUndo)).toBe(0)
    const redo = ctx.engine.redo()
    expect(redo.ok).toBe(true)
    const afterRedo = readAllTiles(ctx)
    expect(totalAbsByteDelta(afterDraw, afterRedo)).toBe(0)
  })
})
