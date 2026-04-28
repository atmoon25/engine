/**
 * Asset ownership and snapshot safety for PaintSource strokes.
 *
 * Three contracts the engine must hold for brush-coverage assets so a
 * host can confidently update or re-register a tip / texture without
 * surprising visual artefacts on the canvas:
 *
 *   1. Re-registering the same `ref` upserts both the GPU side and
 *      the engine-side `AssetRegistry`. The CPU PaintSource coverage
 *      path samples the registry, so re-register MUST update the
 *      registry — earlier "best-effort" code skipped the registry
 *      update on re-register and silently drifted CPU coverage out
 *      of sync with the GPU upload.
 *
 *   2. An active PaintSource stroke is a SNAPSHOT — it keeps the
 *      brush asset bytes resolved at `beginStroke`. A re-register
 *      mid-stroke does not change the active stroke; the next stroke
 *      gets the new bytes.
 *
 *   3. The engine takes a defensive copy of host-supplied RGBA pixel
 *      buffers. Mutating the original `Uint8Array` after register
 *      does not change what later strokes sample.
 *
 * These tests use the simplest fixtures that can prove the contract:
 * 16×16 left-half / right-half RGBA tips so the stroke either paints
 * or doesn't paint at known doc pixels depending on which version of
 * the asset was sampled.
 */

import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import type { BrushTextureSource } from '../../src/types/renderer.js'
import { beginEvent, endEvent, moveEvent } from '../helpers/input-fixtures.js'

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const TIP_REF = 'qa-tip'
const TEX_REF = 'qa-tex'
const SIZE = 16

const buildLeftHalfTip = (): BrushTextureSource => {
  const pixels = new Uint8Array(SIZE * SIZE * 4)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4
      pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255
      pixels[i + 3] = x < SIZE / 2 ? 255 : 0
    }
  }
  return { kind: 'rgba', width: SIZE, height: SIZE, pixels }
}

const buildRightHalfTip = (): BrushTextureSource => {
  const pixels = new Uint8Array(SIZE * SIZE * 4)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4
      pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255
      pixels[i + 3] = x >= SIZE / 2 ? 255 : 0
    }
  }
  return { kind: 'rgba', width: SIZE, height: SIZE, pixels }
}

// 4×4 alpha checker — same shape, opposite phase. Used for re-register
// of a custom texture asset.
const buildCheckerEvenAlpha = (): BrushTextureSource => {
  const w = 4
  const pixels = new Uint8Array(w * w * 4)
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255
      pixels[i + 3] = (x + y) % 2 === 0 ? 255 : 0
    }
  }
  return { kind: 'rgba', width: w, height: w, pixels }
}

const buildCheckerOddAlpha = (): BrushTextureSource => {
  const w = 4
  const pixels = new Uint8Array(w * w * 4)
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255
      pixels[i + 3] = (x + y) % 2 === 0 ? 0 : 255
    }
  }
  return { kind: 'rgba', width: w, height: w, pixels }
}

const tipBrush: BrushDefinition = {
  id: 'tip-brush', name: 'Tip',
  stamp: { size: 24, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'custom', hardness: 0.6, assetRef: TIP_REF },
}

const texBrush: BrushDefinition = {
  id: 'tex-brush', name: 'Tex',
  stamp: { size: 24, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle', hardness: 0.6 },
  texture: {
    kind: 'custom', mapping: 'document', assetRef: TEX_REF, scale: 1,
  },
}

const setup = () => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer })
  engine.createDocument({
    id: documentId('d-asset-ownership'), name: 'D',
    size: { width: 256, height: 256 }, background: 'transparent',
  })
  for (const b of [tipBrush, texBrush]) engine.registerBrush(b)
  const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!lr.ok) throw new Error('setup')
  return { engine, renderer, layerId: lr.value.layerId }
}

const TS = 128
// y-up: doc y → buffer row r = TS - 1 - y
const alphaAt = (tile: Uint8Array, x: number, y: number): number =>
  tile[((TS - 1 - y) * TS + x) * 4 + 3] ?? 0

/**
 * Drive a single short PaintSource stroke at (cx, cy) and return the
 * committed layer tile (0,0). The brush is 24 px wide so a center
 * stamp spans roughly cx ± 12; keep `cx` in [12, 116] and `cy` in
 * [12, 116] so the entire footprint fits in tile (0,0) and the
 * `alphaAt` accessor is always inside the buffer.
 */
const drawStroke = (
  engine: ReturnType<typeof setup>['engine'],
  renderer: ReturnType<typeof setup>['renderer'],
  layerId: ReturnType<typeof setup>['layerId'],
  brushId: string,
  cx: number,
  cy: number,
): Uint8Array => {
  const r = engine.beginStroke(
    {
      brushId,
      color: { r: 0, g: 0, b: 0, a: 0 },
      toolMode: 'draw',
      layerId,
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    },
    beginEvent(cx, cy, 0),
  )
  if (!r.ok) throw new Error(`begin: ${r.error.message}`)
  engine.appendInput(r.value.strokeId, moveEvent([{ x: cx, y: cy, t: 5 }]))
  const fin = engine.finalizeStroke(r.value.strokeId, endEvent(cx, cy, 6))
  if (!fin.ok) throw new Error(`finalize: ${fin.error.message}`)
  return renderer.readLayerTile(layerId, 0, 0, TS)
}

/**
 * Same as {@link drawStroke} but starts on a fresh layer per call so
 * the asserted band is uncontaminated by previous strokes. Use for
 * tests that compare the painted footprint of a single stroke at a
 * known position before/after a registry change.
 */
const drawStrokeOnFreshLayer = (
  engine: ReturnType<typeof setup>['engine'],
  renderer: ReturnType<typeof setup>['renderer'],
  brushId: string,
  cx: number,
  cy: number,
): Uint8Array => {
  const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!lr.ok) throw new Error('layer')
  return drawStroke(engine, renderer, lr.value.layerId, brushId, cx, cy)
}

// ---------------------------------------------------------------------------
// 1. Re-register updates future strokes
// ---------------------------------------------------------------------------

describe('PaintSource brush asset re-register', () => {
  it('re-registering the same ref switches future custom-tip strokes to new bytes', () => {
    const { engine, renderer } = setup()
    expect(engine.registerBrushAsset({
      ref: TIP_REF, kind: 'shape', source: buildLeftHalfTip(),
    }).ok).toBe(true)

    // First stroke: a fresh layer, left-half tip.
    const tileLeft = drawStrokeOnFreshLayer(engine, renderer, 'tip-brush', 64, 64)
    expect(alphaAt(tileLeft, 60, 64)).toBeGreaterThan(0) // left painted
    expect(alphaAt(tileLeft, 70, 64)).toBe(0)            // right empty

    // Re-register same ref with the OPPOSITE half opaque.
    expect(engine.registerBrushAsset({
      ref: TIP_REF, kind: 'shape', source: buildRightHalfTip(),
    }).ok).toBe(true)

    // New stroke on a fresh layer, same doc position. The stamp's
    // local frame is identical, so we can read the same neighbor
    // pixels and watch the masked half flip.
    const tileRight = drawStrokeOnFreshLayer(engine, renderer, 'tip-brush', 64, 64)
    expect(alphaAt(tileRight, 60, 64)).toBe(0)            // left empty
    expect(alphaAt(tileRight, 70, 64)).toBeGreaterThan(0) // right painted
  })

  it('re-registering a custom texture ref is reflected on the next stroke', () => {
    const { engine, renderer } = setup()
    expect(engine.registerBrushAsset({
      ref: TEX_REF, kind: 'texture', source: buildCheckerEvenAlpha(),
    }).ok).toBe(true)
    const tileEven = drawStrokeOnFreshLayer(engine, renderer, 'tex-brush', 64, 64)

    expect(engine.registerBrushAsset({
      ref: TEX_REF, kind: 'texture', source: buildCheckerOddAlpha(),
    }).ok).toBe(true)
    const tileOdd = drawStrokeOnFreshLayer(engine, renderer, 'tex-brush', 64, 64)

    // Same doc pixel, same brush, opposite texture — alpha cells must
    // invert between strokes. Compare bytes inside the stamp's
    // footprint (radius ~12 around (64, 64)) and require the inversion
    // covers a clear majority of covered pixels.
    let differing = 0
    let bothCovered = 0
    for (let y = 56; y <= 72; y++) {
      for (let x = 56; x <= 72; x++) {
        const ae = alphaAt(tileEven, x, y)
        const ao = alphaAt(tileOdd, x, y)
        if (ae > 0 || ao > 0) bothCovered++
        if (ae !== ao) differing++
      }
    }
    expect(bothCovered).toBeGreaterThan(50)
    expect(differing).toBeGreaterThan(50)
  })
})

// ---------------------------------------------------------------------------
// 2. Active-stroke snapshot
// ---------------------------------------------------------------------------

describe('PaintSource brush asset active-stroke snapshot', () => {
  it('re-registering mid-stroke does not change the active stroke; next stroke uses new bytes', () => {
    const { engine, renderer, layerId } = setup()
    expect(engine.registerBrushAsset({
      ref: TIP_REF, kind: 'shape', source: buildLeftHalfTip(),
    }).ok).toBe(true)

    const cx = 64, cy = 64
    const r = engine.beginStroke(
      {
        brushId: 'tip-brush',
        color: { r: 0, g: 0, b: 0, a: 0 },
        toolMode: 'draw',
        layerId,
        paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      },
      beginEvent(cx, cy, 0),
    )
    if (!r.ok) throw new Error(r.error.message)
    engine.appendInput(r.value.strokeId, moveEvent([{ x: cx, y: cy, t: 5 }]))

    // Re-register the SAME ref with opposite-half bytes WHILE the
    // stroke is active. The active stroke must keep using the bytes
    // it resolved at beginStroke (left-half), per the snapshot contract.
    expect(engine.registerBrushAsset({
      ref: TIP_REF, kind: 'shape', source: buildRightHalfTip(),
    }).ok).toBe(true)

    const fin = engine.finalizeStroke(r.value.strokeId, endEvent(cx, cy, 6))
    expect(fin.ok).toBe(true)
    const tileFirst = renderer.readLayerTile(layerId, 0, 0, TS)
    // Active stroke MUST have used the LEFT-half tip (snapshot at
    // beginStroke), even though we re-registered to right-half mid-flight.
    expect(alphaAt(tileFirst, 60, 64)).toBeGreaterThan(0) // left painted
    expect(alphaAt(tileFirst, 70, 64)).toBe(0)            // right empty

    // A NEW stroke on a fresh layer at the same doc position now
    // picks up the right-half bytes from the re-register.
    const tileNext = drawStrokeOnFreshLayer(engine, renderer, 'tip-brush', 64, 64)
    expect(alphaAt(tileNext, 60, 64)).toBe(0)            // left empty
    expect(alphaAt(tileNext, 70, 64)).toBeGreaterThan(0) // right painted
  })
})

// ---------------------------------------------------------------------------
// 3. Defensive copy: host mutation after register doesn't reach the engine
// ---------------------------------------------------------------------------

describe('PaintSource brush asset defensive copy', () => {
  it('mutating the host source.pixels after register does not change later strokes', () => {
    const { engine, renderer, layerId } = setup()
    const source = buildLeftHalfTip()
    const reg = engine.registerBrushAsset({
      ref: TIP_REF, kind: 'shape', source,
    })
    expect(reg.ok).toBe(true)

    // Host mutates its own buffer to right-half AFTER register. The
    // engine kept a defensive copy at register time, so the next
    // stroke must still see the LEFT-half tip.
    if (source.kind === 'rgba') {
      for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
          source.pixels[(y * SIZE + x) * 4 + 3] = x >= SIZE / 2 ? 255 : 0
        }
      }
    }

    const tile = drawStroke(engine, renderer, layerId, 'tip-brush', 64, 64)
    expect(alphaAt(tile, 60, 64)).toBeGreaterThan(0) // left painted
    expect(alphaAt(tile, 70, 64)).toBe(0)            // right empty
  })

  it('mutating a custom texture source after register does not change later strokes', () => {
    const { engine, renderer } = setup()
    const source = buildCheckerEvenAlpha()
    expect(engine.registerBrushAsset({
      ref: TEX_REF, kind: 'texture', source,
    }).ok).toBe(true)

    // First stroke — even checker (the registered snapshot).
    const before = drawStrokeOnFreshLayer(engine, renderer, 'tex-brush', 64, 64)

    // Host inverts the checker bytes in place AFTER register.
    if (source.kind === 'rgba') {
      for (let i = 3; i < source.pixels.length; i += 4) {
        source.pixels[i] = (source.pixels[i] ?? 0) === 0 ? 255 : 0
      }
    }

    // Second stroke at the SAME doc position — the engine kept a
    // defensive copy at register time, so this stroke must still
    // sample the EVEN checker the registry owns. If the engine had
    // stored the host buffer by reference, the bytes would now match
    // an ODD checker stroke instead.
    const after = drawStrokeOnFreshLayer(engine, renderer, 'tex-brush', 64, 64)

    // Same doc position + same registered (snapshot) bytes ⇒
    // byte-identical alpha across the stamp footprint.
    let mismatches = 0
    for (let y = 56; y <= 72; y++) {
      for (let x = 56; x <= 72; x++) {
        if (alphaAt(before, x, y) !== alphaAt(after, x, y)) mismatches++
      }
    }
    expect(mismatches).toBe(0)
  })
})
