import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import { beginEvent, moveEvent, endEvent } from '../helpers/input-fixtures.js'
import { TILE_SIZE } from '../../src/history/payloads/paint-raster-tile-delta.js'
import type { BrushDefinition } from '../../src/types/brush.js'

const PENCIL: BrushDefinition = {
  id: 'pencil-test', name: 'Pencil',
  stamp: { size: 3, opacity: 1 },
  path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

const ERASER: BrushDefinition = {
  id: 'eraser-test', name: 'Eraser',
  stamp: { size: 3, opacity: 1 },
  path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

const SIZE = 32

const setup = () => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer })
  const created = engine.createDocument({
    id: documentId('d'), name: 'D',
    size: { width: SIZE, height: SIZE }, background: 'transparent',
  })
  if (!created.ok) throw new Error('createDocument failed')
  engine.registerBrush(PENCIL)
  engine.registerBrush(ERASER)
  const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!lr.ok) throw new Error('addLayer failed')
  return { engine, renderer, layerId: lr.value.layerId }
}

/** Build a centered rectangle binary mask (8..23 inclusive on a 32-doc). */
const centerRectMask = (): Uint8Array => {
  const data = new Uint8Array(SIZE * SIZE)
  for (let y = 8; y <= 23; y++) {
    for (let x = 8; x <= 23; x++) {
      data[y * SIZE + x] = 1
    }
  }
  return data
}

/**
 * Pre-fill a layer's tile (single tile since SIZE=32 < TILE_SIZE=128) with
 * a uniform RGBA in FBO row-order (y-up). Mirrors what bucket-fill tests do.
 */
const fillLayer = (
  renderer: MockRenderer,
  layer: ReturnType<typeof setup>['layerId'],
  rgba: [number, number, number, number],
): void => {
  const tile = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
  for (let y = 0; y < SIZE; y++) {
    const fboRow = TILE_SIZE - 1 - y
    for (let x = 0; x < SIZE; x++) {
      const i = (fboRow * TILE_SIZE + x) * 4
      tile[i] = rgba[0]; tile[i + 1] = rgba[1]
      tile[i + 2] = rgba[2]; tile[i + 3] = rgba[3]
    }
  }
  renderer.writeLayerTile(layer, 0, 0, TILE_SIZE, tile)
}

const readDocPixel = (
  renderer: MockRenderer,
  layer: ReturnType<typeof setup>['layerId'],
  x: number, y: number,
): [number, number, number, number] => {
  const tile = renderer.readLayerTile(layer, 0, 0, TILE_SIZE)
  const fboRow = TILE_SIZE - 1 - y
  const i = (fboRow * TILE_SIZE + x) * 4
  return [tile[i]!, tile[i + 1]!, tile[i + 2]!, tile[i + 3]!]
}

describe('engine — stroke raster constraints', () => {
  it('blocks beginStroke when the first point is outside an inside-mode mask', () => {
    const { engine, layerId } = setup()
    const data = centerRectMask()
    const r = engine.beginStroke(
      {
        brushId: PENCIL.id,
        paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId,
        constraint: {
          kind: 'mask-inline',
          source: { kind: 'binary-mask', width: SIZE, height: SIZE, data },
        },
      },
      beginEvent(2, 2, 0),
    )
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('blocked')

    // No history entry, no active session.
    const undoAfterAdd = engine.undo() // pops the addLayer
    expect(undoAfterAdd.ok).toBe(true)
    const undoEmpty = engine.undo()
    expect(undoEmpty.ok).toBe(false)
  })

  it('locks constraint at stroke start — later mutation of the inline source has no effect', () => {
    const { engine, renderer, layerId } = setup()
    const data = centerRectMask()
    const r = engine.beginStroke(
      {
        brushId: PENCIL.id,
        paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId,
        constraint: {
          kind: 'mask-inline',
          source: { kind: 'binary-mask', width: SIZE, height: SIZE, data },
        },
      },
      beginEvent(15, 15, 0),
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return

    // Mutate the original source — flip every byte. The locked snapshot
    // must not see this.
    for (let i = 0; i < data.length; i++) data[i] = data[i] === 1 ? 0 : 1

    engine.appendInput(r.value.strokeId, moveEvent([
      { x: 18, y: 18, t: 5 },
      { x: 26, y: 26, t: 10 }, // outside center
      { x: 30, y: 30, t: 15 }, // outside center
    ]))
    const fin = engine.finalizeStroke(r.value.strokeId, endEvent(30, 30, 20))
    expect(fin.ok).toBe(true)

    // After finalize: the MockRenderer's composite increments tile[0] but
    // the masked composite path does the read-modify-write to clip
    // disallowed pixels. We can't inspect the renderer's stamps directly
    // for clipping (the mock fakes composite); instead verify the masked
    // bytes outside the center region match the BEFORE state (zero).
    expect(readDocPixel(renderer, layerId, 0, 0)).toEqual([0, 0, 0, 0])
    expect(readDocPixel(renderer, layerId, 30, 30)).toEqual([0, 0, 0, 0])
  })
})

describe('engine — fillAtPoint with mask-ref', () => {
  it('respects a registered mask asset and survives undo + redo', () => {
    const { engine, renderer, layerId } = setup()
    fillLayer(renderer, layerId, [255, 255, 255, 255])

    const data = centerRectMask()
    const reg = engine.registerRasterMask({
      source: { kind: 'binary-mask', width: SIZE, height: SIZE, data },
      name: 'center',
    })
    expect(reg.ok).toBe(true)
    if (!reg.ok) return

    const r = engine.fillAtPoint({
      layerId,
      point: { x: 16, y: 16 },
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      constraint: { kind: 'mask-ref', maskId: reg.value.maskId },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    // 16x16 center allowed by the mask.
    expect(r.value.changedPixelCount).toBe(16 * 16)

    // Outside center untouched.
    expect(readDocPixel(renderer, layerId, 0, 0)).toEqual([255, 255, 255, 255])
    // Inside center filled.
    expect(readDocPixel(renderer, layerId, 16, 16)).toEqual([255, 0, 0, 255])

    // Undo + redo round-trips the masked fill.
    expect(engine.undo().ok).toBe(true)
    expect(readDocPixel(renderer, layerId, 16, 16)).toEqual([255, 255, 255, 255])
    expect(engine.redo().ok).toBe(true)
    expect(readDocPixel(renderer, layerId, 16, 16)).toEqual([255, 0, 0, 255])
  })

  it('mask-ref against an unknown id returns missing_target', () => {
    const { engine, renderer, layerId } = setup()
    fillLayer(renderer, layerId, [255, 255, 255, 255])
    const r = engine.fillAtPoint({
      layerId,
      point: { x: 16, y: 16 },
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      constraint: { kind: 'mask-ref', maskId: 'no-such-mask' },
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('missing_target')
  })
})

describe('engine — mask-ref stroke', () => {
  it('locks the resolved mask at beginStroke; releasing the asset mid-flight has no effect', () => {
    const { engine, renderer, layerId } = setup()
    fillLayer(renderer, layerId, [255, 255, 255, 255])
    const reg = engine.registerRasterMask({
      source: { kind: 'binary-mask', width: SIZE, height: SIZE, data: centerRectMask() },
      name: 'center',
    })
    expect(reg.ok).toBe(true)
    if (!reg.ok) return
    const r = engine.beginStroke(
      {
        brushId: PENCIL.id,
        paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId,
        constraint: { kind: 'mask-ref', maskId: reg.value.maskId },
      },
      beginEvent(15, 15, 0),
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    // Releasing the asset mid-stroke must not affect the in-flight op.
    expect(engine.releaseRasterMask(reg.value.maskId).ok).toBe(true)
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 18, y: 18, t: 5 }]))
    const fin = engine.finalizeStroke(r.value.strokeId, endEvent(18, 18, 10))
    expect(fin.ok).toBe(true)
  })
})

describe('engine — outside-mode stroke', () => {
  it('blocks strokes whose start point is INSIDE the mask region under outside mode', () => {
    const { engine, layerId } = setup()
    const r = engine.beginStroke(
      {
        brushId: PENCIL.id,
        paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId,
        constraint: {
          kind: 'mask-inline',
          source: { kind: 'binary-mask', width: SIZE, height: SIZE, data: centerRectMask() },
          mode: 'outside',
        },
      },
      // Start INSIDE the centered rect — outside-mode should block this.
      beginEvent(15, 15, 0),
    )
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('blocked')
  })

  it('accepts strokes that start OUTSIDE the mask region under outside mode', () => {
    const { engine, layerId } = setup()
    const r = engine.beginStroke(
      {
        brushId: PENCIL.id,
        paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId,
        constraint: {
          kind: 'mask-inline',
          source: { kind: 'binary-mask', width: SIZE, height: SIZE, data: centerRectMask() },
          mode: 'outside',
        },
      },
      // Start at corner — outside mode should accept (outside the rect).
      beginEvent(2, 2, 0),
    )
    expect(r.ok).toBe(true)
  })
})

describe('engine — getRasterMask defensive copy', () => {
  it('mutating the returned mask buffer does not affect future mask-ref operations', () => {
    const { engine, renderer, layerId } = setup()
    fillLayer(renderer, layerId, [255, 255, 255, 255])
    const reg = engine.registerRasterMask({
      source: { kind: 'binary-mask', width: SIZE, height: SIZE, data: centerRectMask() },
    })
    expect(reg.ok).toBe(true)
    if (!reg.ok) return

    const view = engine.getRasterMask(reg.value.maskId)
    expect(view).not.toBeNull()
    if (!view) return
    // Sabotage: try to flip every byte of the returned buffer.
    for (let i = 0; i < view.data.length; i++) view.data[i] = view.data[i] ? 0 : 1

    // Run a constrained fill — should still respect the original
    // center-rect, not the sabotaged buffer.
    const r = engine.fillAtPoint({
      layerId,
      point: { x: 16, y: 16 },
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      constraint: { kind: 'mask-ref', maskId: reg.value.maskId },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.changedPixelCount).toBe(16 * 16)
    // Outside the original center → untouched.
    expect(readDocPixel(renderer, layerId, 0, 0)).toEqual([255, 255, 255, 255])
  })
})

describe('engine — wet stroke + constraint', () => {
  it('refuses a constrained watercolor stroke when the renderer does not advertise wet-mask support', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    const watercolorBrush: BrushDefinition = {
      id: 'watercolor-test', name: 'Watercolor',
      stamp: { size: 6, opacity: 1 },
      path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
      shape: { kind: 'circle' },
      material: { family: 'watercolor' },
    }
    engine.registerBrush(watercolorBrush)
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'L', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer failed')
    const r = engine.beginStroke(
      {
        brushId: watercolorBrush.id,
        paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw',
        layerId: lr.value.layerId,
        constraint: {
          kind: 'mask-inline',
          source: { kind: 'binary-mask', width: SIZE, height: SIZE, data: centerRectMask() },
        },
      },
      beginEvent(15, 15, 0),
    )
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('unsupported_feature')
  })
})

describe('engine — no-op constrained stroke does not record history', () => {
  /**
   * Custom MockRenderer whose compositeActiveStrokeIntoLayer is a no-op,
   * simulating a renderer where the mask shader has already clipped
   * every pixel. The pre/post tile reads are byte-identical, and the
   * engine should drop the history entry.
   */
  class NoopCompositeMockRenderer extends MockRenderer {
    override compositeActiveStrokeIntoLayer(_strokeId: import('../../src/types/ids.js').StrokeId, _layerId: import('../../src/types/ids.js').LayerId): void {
      // Intentionally empty — simulates "every pixel was clipped".
    }
  }

  it('no history entry is recorded when the post-mask AFTER tiles equal BEFORE', () => {
    const renderer = new NoopCompositeMockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    engine.registerBrush(PENCIL)
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')
    fillLayer(renderer, lr.value.layerId, [255, 255, 255, 255])
    const r = engine.beginStroke(
      {
        brushId: PENCIL.id,
        paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: lr.value.layerId,
        constraint: {
          kind: 'mask-inline',
          source: { kind: 'binary-mask', width: SIZE, height: SIZE, data: centerRectMask() },
        },
      },
      beginEvent(15, 15, 0),
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 18, y: 18, t: 5 }]))
    expect(engine.finalizeStroke(r.value.strokeId, endEvent(18, 18, 10)).ok).toBe(true)

    // The addLayer history entry should be the only undoable thing.
    expect(engine.undo().ok).toBe(true)
    // Stroke had a no-op tile delta — engine should not have recorded it.
    expect(engine.undo().ok).toBe(false)
  })
})

describe('engine — eraser respects constraint at composite time', () => {
  it('locked constraint clips erase strokes that range outside the mask', () => {
    const { engine, renderer, layerId } = setup()
    fillLayer(renderer, layerId, [255, 255, 255, 255])
    const data = centerRectMask()
    const r = engine.beginStroke(
      {
        brushId: ERASER.id,
        toolMode: 'erase', layerId,
        constraint: {
          kind: 'mask-inline',
          source: { kind: 'binary-mask', width: SIZE, height: SIZE, data },
        },
      },
      beginEvent(15, 15, 0),
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    engine.appendInput(r.value.strokeId, moveEvent([
      { x: 18, y: 18, t: 5 },
      { x: 28, y: 28, t: 10 },
    ]))
    const fin = engine.finalizeStroke(r.value.strokeId, endEvent(28, 28, 15))
    expect(fin.ok).toBe(true)

    // Outside-center bytes preserved at their pre-stroke filled state.
    expect(readDocPixel(renderer, layerId, 0, 0)).toEqual([255, 255, 255, 255])
    expect(readDocPixel(renderer, layerId, 30, 30)).toEqual([255, 255, 255, 255])
  })
})
