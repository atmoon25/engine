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
  StrokeCoverageCache, COVERAGE_TILE_SIZE,
} from '../../src/engine/operations/stroke-coverage.js'
import {
  colorCoverageWithPaintSource,
} from '../../src/engine/operations/paint-source-stroke.js'
import { resolvePaintSource } from '../../src/engine/operations/paint-source.js'
import type { StampCommand } from '../../src/types/renderer.js'

/**
 * Preview / final parity under multi-batch appends.
 *
 * The legacy colorize path picked the "currently nearest stamp" at
 * recolor time, so adding new stamps later could retroactively change
 * an old preview tile's RGB sample basis under stroke / stamp
 * sampling spaces — even on pixels whose coverage didn't change.
 *
 * The current rasterizer source-overs each stamp's contribution
 * inline into the paint-aware cache: every stamp samples the
 * PaintSource in its own frame, and its premultiplied contribution
 * is blended onto the existing cache pixel as it rasterizes. Source-
 * over alpha is monotonic-increasing, so a pixel that no later
 * stamp touches (alpha unchanged from preview to post-finalize) is
 * also byte-identical RGB-wise — no retroactive re-sample, no
 * pen-up pop on that pixel.
 *
 * The tests here capture a preview snapshot mid-stroke, run more
 * appendInputs, finalize, then assert: across pixels whose alpha
 * stayed the same between preview and post-finalize, RGB also
 * stayed the same. That is the precise definition of "no pen-up
 * pop on stable-coverage pixels" — the user never sees a pixel's
 * color shift unless the brush has actually touched it more.
 */

const brush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 12, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle', hardness: 0.7 },
}

const W = 512
const H = 256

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

const begin = (
  engine: ReturnType<typeof makeEngine>['engine'],
  layerId: ReturnType<typeof makeEngine>['layerId'],
  paint: PaintSource,
  samplingSpace: PaintSourceStrokeSamplingSpace,
  x: number, y: number,
) => {
  const r = engine.beginStroke({
    brushId: 'b1',
    toolMode: 'draw',
    layerId,
    paint, paintSamplingSpace: samplingSpace,
  }, beginEvent(x, y, 0))
  if (!r.ok) throw new Error(`begin: ${r.error.message}`)
  return r.value.strokeId
}

/**
 * Compare the preview snapshot against the post-finalize layer tile.
 * Returns:
 *   - stableSampled: pixels whose alpha is identical AND that had
 *     non-zero alpha in preview. These are pixels whose coverage
 *     was final at the preview moment.
 *   - rgbMismatchedAtStable: of those, pixels whose RGB differs.
 *     This must always be zero — RGB change without coverage change
 *     is exactly the bug Blocker 1 describes.
 */
const compareStableSampledPixels = (
  preview: Uint8Array, after: Uint8Array,
): { stableSampled: number; rgbMismatchedAtStable: number } => {
  let stable = 0
  let mismatched = 0
  for (let i = 0; i < preview.length; i += 4) {
    const pa = preview[i + 3] ?? 0
    if (pa === 0) continue
    const aa = after[i + 3] ?? 0
    if (pa !== aa) continue
    stable++
    if (preview[i] !== after[i]
        || preview[i + 1] !== after[i + 1]
        || preview[i + 2] !== after[i + 2]) {
      mismatched++
    }
  }
  return { stableSampled: stable, rgbMismatchedAtStable: mismatched }
}

describe('PaintSource stroke preview/final parity under multi-batch appends', () => {
  it('stroke-space gradient: previewed pixels with stable coverage do not recolor', () => {
    // Short gradient period so any nearest-stamp shift would visibly
    // change RGB.
    const linear: PaintSource = {
      kind: 'linear-gradient',
      from: { x: 0, y: 0 },
      to: { x: 40, y: 0 },
      stops: [
        { offset: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
        { offset: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
      repeat: 'repeat',
    }
    const { engine, renderer, layerId } = makeEngine()
    const id = begin(engine, layerId, linear, 'stroke', 30, 100)
    engine.appendInput(id, moveEvent([{ x: 50, y: 100, t: 5 }]))
    const previewSnapshot = renderer.getPreviewTile(id, 0, 0)
    expect(previewSnapshot).not.toBeNull()
    const previewBytes = new Uint8Array(previewSnapshot!.pixels)

    engine.appendInput(id, moveEvent([
      { x: 70, y: 100, t: 10 }, { x: 90, y: 100, t: 15 },
      { x: 110, y: 100, t: 20 }, { x: 120, y: 110, t: 25 },
    ]))
    engine.finalizeStroke(id, endEvent(120, 110, 30))

    const after = renderer.readLayerTile(layerId, 0, 0, 128)
    const r = compareStableSampledPixels(previewBytes, after)
    expect(r.stableSampled).toBeGreaterThan(50)
    expect(r.rgbMismatchedAtStable).toBe(0)
  })

  it('stamp-space dots: previewed pixels with stable coverage do not recolor', () => {
    const dots: PaintSource = {
      kind: 'procedural-pattern',
      pattern: 'dots',
      foreground: { r: 1, g: 1, b: 1, a: 1 },
      background: { r: 0, g: 0, b: 1, a: 1 },
      size: 2, spacing: 6,
    }
    const { engine, renderer, layerId } = makeEngine()
    const id = begin(engine, layerId, dots, 'stamp', 30, 100)
    engine.appendInput(id, moveEvent([{ x: 45, y: 100, t: 5 }]))
    const previewSnapshot = renderer.getPreviewTile(id, 0, 0)
    expect(previewSnapshot).not.toBeNull()
    const previewBytes = new Uint8Array(previewSnapshot!.pixels)

    engine.appendInput(id, moveEvent([
      { x: 60, y: 100, t: 10 }, { x: 70, y: 100, t: 15 },
      { x: 85, y: 105, t: 20 }, { x: 100, y: 110, t: 25 },
      { x: 115, y: 115, t: 30 },
    ]))
    engine.finalizeStroke(id, endEvent(115, 115, 35))

    const after = renderer.readLayerTile(layerId, 0, 0, 128)
    const r = compareStableSampledPixels(previewBytes, after)
    expect(r.stableSampled).toBeGreaterThan(20)
    expect(r.rgbMismatchedAtStable).toBe(0)
  })

  it('image-pattern stroke-space: previewed pixels with stable coverage do not recolor', () => {
    const data = new Uint8Array(4 * 4 * 4)
    for (let i = 0; i < 16; i++) {
      data[i * 4] = 255; data[i * 4 + 1] = 255
      data[i * 4 + 2] = 0; data[i * 4 + 3] = 255
    }
    const greenIdx = (1 * 4 + 1) * 4
    data[greenIdx] = 0; data[greenIdx + 1] = 255
    data[greenIdx + 2] = 0
    const { engine, renderer, layerId } = makeEngine()
    const reg = engine.registerPaintImage({
      source: { kind: 'rgba8', width: 4, height: 4, data },
    })
    if (!reg.ok) throw new Error('register failed')

    const paint: PaintSource = {
      kind: 'image-pattern', imageId: reg.value.imageId, repeat: 'repeat',
    }
    const id = begin(engine, layerId, paint, 'stroke', 30, 100)
    engine.appendInput(id, moveEvent([{ x: 50, y: 100, t: 5 }]))
    const previewSnapshot = renderer.getPreviewTile(id, 0, 0)
    expect(previewSnapshot).not.toBeNull()
    const previewBytes = new Uint8Array(previewSnapshot!.pixels)
    engine.appendInput(id, moveEvent([
      { x: 70, y: 102, t: 10 }, { x: 90, y: 105, t: 15 },
      { x: 110, y: 108, t: 20 },
    ]))
    engine.finalizeStroke(id, endEvent(110, 108, 25))
    const after = renderer.readLayerTile(layerId, 0, 0, 128)
    const r = compareStableSampledPixels(previewBytes, after)
    expect(r.stableSampled).toBeGreaterThan(50)
    expect(r.rgbMismatchedAtStable).toBe(0)
  })

  it('paint-aware cache returns stored bytes by reference from colorCoverageWithPaintSource — no recompute', () => {
    // Architecture guarantee: when the cache is paint-aware, the
    // standalone colorize function MUST return the SAME Uint8Array
    // references the cache stored. No recompute path can fire,
    // which is what makes the parity invariant unbreakable —
    // independent of how clever a future caller's stamp config is.
    const documentSize = { width: 256, height: 256 }
    const resolved = resolvePaintSource({
      kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 },
    })
    if (!resolved.ok) throw new Error('resolve failed')
    const cache = new StrokeCoverageCache(
      documentSize, COVERAGE_TILE_SIZE,
      1, 0.5,
      resolved.value, 'document', { kind: 'none' },
    )
    const stamps: StampCommand[] = [
      { position: { x: 30, y: 30 }, size: 12, opacity: 1, rotation: 0,
        aspect: 1, texStrokeSeed: 0, color: { r: 0, g: 0, b: 0, a: 1 } },
      { position: { x: 50, y: 30 }, size: 12, opacity: 1, rotation: 0,
        aspect: 1, texStrokeSeed: 0, color: { r: 0, g: 0, b: 0, a: 1 } },
    ]
    cache.addStamps(stamps)
    const fromGetter = cache.getColoredTiles()
    const fromColorize = colorCoverageWithPaintSource({
      cache,
      paint: resolved.value,
      samplingSpace: 'document',
      documentSize,
    })
    expect(fromColorize.length).toBe(fromGetter.length)
    expect(fromColorize.length).toBeGreaterThan(0)
    // Pixel buffer reference equality — colorize is zero-copy on
    // paint-aware caches.
    for (let i = 0; i < fromColorize.length; i++) {
      expect(fromColorize[i]!.pixels).toBe(fromGetter[i]!.pixels)
    }
  })

  it('coverage-only cache still recomputes (legacy path)', () => {
    // Mirror of the above: when paint is NOT supplied at construction,
    // colorCoverageWithPaintSource recomputes RGBA from the alpha
    // buffer. Used by external callers / debug — never by the engine.
    const documentSize = { width: 256, height: 256 }
    const cache = new StrokeCoverageCache(documentSize, COVERAGE_TILE_SIZE)
    cache.addStamps([{
      position: { x: 30, y: 30 }, size: 12, opacity: 1, rotation: 0,
      aspect: 1, texStrokeSeed: 0, color: { r: 0, g: 0, b: 0, a: 1 },
    }])
    expect(cache.isPaintAware()).toBe(false)
    expect(cache.getColoredTiles().length).toBe(0)  // no inline RGBA
    const resolved = resolvePaintSource({
      kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 },
    })
    if (!resolved.ok) throw new Error('resolve failed')
    const recomputed = colorCoverageWithPaintSource({
      cache,
      paint: resolved.value,
      samplingSpace: 'document',
      documentSize,
    })
    // Still produces output — just via recompute, not stored bytes.
    expect(recomputed.length).toBeGreaterThan(0)
  })

  it('document-space: previewed pixels with stable coverage do not recolor', () => {
    const linear: PaintSource = {
      kind: 'linear-gradient',
      from: { x: 0, y: 0 }, to: { x: W, y: 0 },
      stops: [
        { offset: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
        { offset: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
    }
    const { engine, renderer, layerId } = makeEngine()
    const id = begin(engine, layerId, linear, 'document', 30, 100)
    engine.appendInput(id, moveEvent([{ x: 50, y: 100, t: 5 }]))
    const previewSnapshot = renderer.getPreviewTile(id, 0, 0)
    expect(previewSnapshot).not.toBeNull()
    const previewBytes = new Uint8Array(previewSnapshot!.pixels)
    engine.appendInput(id, moveEvent([
      { x: 70, y: 100, t: 10 }, { x: 90, y: 100, t: 15 },
      { x: 110, y: 100, t: 20 },
    ]))
    engine.finalizeStroke(id, endEvent(110, 100, 25))
    const after = renderer.readLayerTile(layerId, 0, 0, 128)
    const r = compareStableSampledPixels(previewBytes, after)
    expect(r.stableSampled).toBeGreaterThan(50)
    expect(r.rgbMismatchedAtStable).toBe(0)
  })
})
