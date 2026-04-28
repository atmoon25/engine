import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId, layerId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { beginEvent } from '../helpers/input-fixtures.js'
import { TILE_SIZE } from '../../src/history/payloads/paint-raster-tile-delta.js'

const SOLID_RED = { r: 1, g: 0, b: 0, a: 1 } as const

/**
 * Writes a tile to the MockRenderer using the same y-up FBO convention
 * the WebGL renderer uses: doc-y row `y` lives at FBO row
 * `TILE_SIZE - 1 - y` of the tile buffer.
 */
const writeFboTile = (
  renderer: MockRenderer,
  layer: ReturnType<typeof layerId>,
  paint: (docX: number, docY: number) => [number, number, number, number] | null,
): void => {
  const buf = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      const c = paint(x, y)
      if (!c) continue
      const fboRow = TILE_SIZE - 1 - y
      const i = (fboRow * TILE_SIZE + x) * 4
      buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; buf[i + 3] = c[3]
    }
  }
  renderer.writeLayerTile(layer, 0, 0, TILE_SIZE, buf)
}

const seedRenderer = (
  renderer: MockRenderer,
  layer: ReturnType<typeof layerId>,
  width: number, height: number,
  fillColor: number = 255,
): void => {
  writeFboTile(renderer, layer, (x, y) =>
    x < width && y < height ? [fillColor, fillColor, fillColor, 255] : null)
}

const blackBorderedSquare = (
  renderer: MockRenderer,
  layer: ReturnType<typeof layerId>,
  size: number,
): void => {
  writeFboTile(renderer, layer, (x, y) => {
    if (x >= size || y >= size) return null
    const isBorder = x === 0 || y === 0 || x === size - 1 || y === size - 1
    return isBorder ? [0, 0, 0, 255] : [255, 255, 255, 255]
  })
}

const tilePixelAt = (
  renderer: MockRenderer,
  layer: ReturnType<typeof layerId>,
  x: number, y: number,
): [number, number, number, number] => {
  const tile = renderer.readLayerTile(layer, 0, 0, TILE_SIZE)
  const fboRow = TILE_SIZE - 1 - y
  const i = (fboRow * TILE_SIZE + x) * 4
  return [tile[i]!, tile[i + 1]!, tile[i + 2]!, tile[i + 3]!]
}

const makeEngine = (size: { width: number; height: number }) => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer })
  engine.createDocument({
    id: documentId('d'), name: 'D', size, background: 'transparent',
  })
  const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!lr.ok) throw new Error('addLayer failed')
  return { engine, renderer, layerId: lr.value.layerId }
}

describe('engine.fillAtPoint — primitive integration', () => {
  it('exposes a fillAtPoint method on the engine API', () => {
    const { engine } = makeEngine({ width: 8, height: 8 })
    expect(typeof engine.fillAtPoint).toBe('function')
  })

  it('fills the interior of a black-bordered white square in a paint_raster layer', () => {
    const { engine, renderer, layerId: id } = makeEngine({ width: 5, height: 5 })
    blackBorderedSquare(renderer, id, 5)

    const r = engine.fillAtPoint({
      point: { x: 2, y: 2 },
      paint: { kind: 'solid', color: SOLID_RED },
      tolerance: 24,
      connectivity: 'four-way',
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.changedPixelCount).toBe(9)
    expect(r.value.bounds).toEqual({ x: 1, y: 1, width: 3, height: 3 })
    expect(tilePixelAt(renderer, id, 2, 2)).toEqual([255, 0, 0, 255])
    expect(tilePixelAt(renderer, id, 0, 0)).toEqual([0, 0, 0, 255])
  })

  it('produces exactly one history entry, undoable and redoable as a single action', () => {
    const { engine, renderer, layerId: id } = makeEngine({ width: 5, height: 5 })
    blackBorderedSquare(renderer, id, 5)

    const before = renderer.readLayerTile(id, 0, 0, TILE_SIZE).slice()
    const fill = engine.fillAtPoint({
      point: { x: 2, y: 2 },
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(fill.ok).toBe(true)
    const after = renderer.readLayerTile(id, 0, 0, TILE_SIZE).slice()

    // One undo restores the prior pixels.
    const u = engine.undo()
    expect(u.ok).toBe(true)
    const undone = renderer.readLayerTile(id, 0, 0, TILE_SIZE)
    expect(undone).toEqual(before)

    // Second undo would only undo addLayer; let's not pop further. Redo
    // re-applies the fill exactly.
    const re = engine.redo()
    expect(re.ok).toBe(true)
    const redone = renderer.readLayerTile(id, 0, 0, TILE_SIZE)
    expect(redone).toEqual(after)
  })

  it('returns a no-op success when seed pixel matches replacement (no history entry)', () => {
    const { engine, renderer, layerId: id } = makeEngine({ width: 4, height: 4 })
    // Layer is whatever the renderer returns by default — empty (zeros)
    // for the mock unless we seed it. Seed it with red and fill with red.
    writeFboTile(renderer, id, (x, y) =>
      x < 4 && y < 4 ? [255, 0, 0, 255] : null)

    // Capture the engine snapshot so we can detect any unintended state churn.
    const r = engine.fillAtPoint({
      point: { x: 1, y: 1 },
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.changedPixelCount).toBe(0)
    expect(r.value.skippedReason).toBe('replacement_matches_target')

    // Undo should restore the addLayer (i.e. no fill entry was recorded).
    const u = engine.undo()
    expect(u.ok).toBe(true)
    // After undoing the only entry (addLayer), nothing more to undo.
    const u2 = engine.undo()
    expect(u2.ok).toBe(false)
  })

  it('is blocked while a stroke is active', () => {
    const { engine, renderer, layerId: id } = makeEngine({ width: 8, height: 8 })
    seedRenderer(renderer, id, 8, 8)
    const brush: BrushDefinition = {
      id: 'b', name: 'b',
      stamp: { size: 6, opacity: 1 },
      path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
      shape: { kind: 'circle' },
    }
    engine.registerBrush(brush)
    const stroke = engine.beginStroke(
      { brushId: 'b', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: id },
      beginEvent(0, 0, 0),
    )
    if (!stroke.ok) throw new Error('beginStroke failed')

    const r = engine.fillAtPoint({
      point: { x: 1, y: 1 },
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code === 'blocked' || r.error.code === 'invalid_state').toBe(true)

    engine.cancelStroke(stroke.value.strokeId)
  })

  it('rejects fills targeting group / live_fx layers', () => {
    const { engine } = makeEngine({ width: 4, height: 4 })
    const group = engine.addLayer({ kind: 'group', name: 'G' })
    if (!group.ok) throw new Error('addLayer group failed')

    const r = engine.fillAtPoint({
      layerId: group.value.layerId,
      point: { x: 1, y: 1 },
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('invalid_argument')
  })

  it('accepts fills on material_raster layers (substrate of the wet pipeline)', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: 4, height: 4 }, background: 'transparent',
    })
    const lr = engine.addLayer({
      kind: 'material_raster', name: 'M', materialFamily: 'watercolor',
    })
    if (!lr.ok) throw new Error('addLayer material_raster failed')
    seedRenderer(renderer, lr.value.layerId, 4, 4)

    const r = engine.fillAtPoint({
      layerId: lr.value.layerId,
      point: { x: 1, y: 1 },
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.changedPixelCount).toBe(16)
  })

  it('rejects fills on locked layers', () => {
    const { engine, layerId: id } = makeEngine({ width: 4, height: 4 })
    engine.setLayerLocked(id, true)
    const r = engine.fillAtPoint({
      point: { x: 1, y: 1 },
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('blocked')
  })

  it('rejects a non-finite maxPixels at the public API boundary (closes the NaN bypass)', () => {
    // Without explicit validation, a host UI parsing an empty input
    // field as NaN would pass NaN through `??` (NaN is not nullish)
    // straight to the algorithm, where the `> maxPixels` cap would
    // silently disable. Reject at the boundary.
    const { engine } = makeEngine({ width: 4, height: 4 })
    const r = engine.fillAtPoint({
      point: { x: 1, y: 1 },
      paint: { kind: 'solid', color: SOLID_RED },
      maxPixels: Number.NaN,
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('invalid_argument')

    const r2 = engine.fillAtPoint({
      point: { x: 1, y: 1 },
      paint: { kind: 'solid', color: SOLID_RED },
      maxPixels: -5,
    })
    expect(r2.ok).toBe(false)
    if (r2.ok) return
    expect(r2.error.code).toBe('invalid_argument')

    const r3 = engine.fillAtPoint({
      point: { x: 1, y: 1 },
      paint: { kind: 'solid', color: SOLID_RED },
      maxPixels: Number.POSITIVE_INFINITY,
    })
    expect(r3.ok).toBe(false)
    if (r3.ok) return
    expect(r3.error.code).toBe('invalid_argument')
  })

  it('rejects mask whose dimensions do not match the document', () => {
    const { engine, renderer, layerId: id } = makeEngine({ width: 4, height: 4 })
    seedRenderer(renderer, id, 4, 4)
    const r = engine.fillAtPoint({
      point: { x: 1, y: 1 },
      paint: { kind: 'solid', color: SOLID_RED },
      constraint: {
        kind: 'alpha-mask',
        width: 8, height: 8,
        alpha: new Uint8Array(8 * 8),
      },
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('invalid_argument')
  })

  it('honors an alpha mask when fill dimensions match the document', () => {
    const { engine, renderer, layerId: id } = makeEngine({ width: 4, height: 4 })
    seedRenderer(renderer, id, 4, 4)
    const alpha = new Uint8Array(16)
    // Allow a 2x2 region at (1,1).
    alpha[1 * 4 + 1] = 255
    alpha[1 * 4 + 2] = 255
    alpha[2 * 4 + 1] = 255
    alpha[2 * 4 + 2] = 255
    const r = engine.fillAtPoint({
      point: { x: 1, y: 1 },
      paint: { kind: 'solid', color: SOLID_RED },
      constraint: {
        kind: 'alpha-mask', width: 4, height: 4, alpha,
      },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.changedPixelCount).toBe(4)
    expect(r.value.bounds).toEqual({ x: 1, y: 1, width: 2, height: 2 })
  })

  it('returns budget_exceeded error when the fill would cross maxPixels (no partial commit)', () => {
    const { engine, renderer, layerId: id } = makeEngine({ width: 4, height: 4 })
    seedRenderer(renderer, id, 4, 4)
    const before = renderer.readLayerTile(id, 0, 0, TILE_SIZE).slice()
    const r = engine.fillAtPoint({
      point: { x: 0, y: 0 },
      paint: { kind: 'solid', color: SOLID_RED },
      maxPixels: 3,
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('budget_exceeded')
    // No partial commit — pixels untouched.
    const after = renderer.readLayerTile(id, 0, 0, TILE_SIZE)
    expect(after).toEqual(before)
  })

  it('exposes an operation descriptor in the engine catalog', () => {
    const { engine } = makeEngine({ width: 4, height: 4 })
    const desc = engine.getOperationDescriptor('fillAtPoint')
    expect(desc).not.toBeNull()
    expect(desc?.name).toBe('fillAtPoint')
    expect(desc?.blockedDuringStroke).toBe(true)
    expect(desc?.historyBehavior).toBe('immediate')
    expect(desc?.requiresDocument).toBe(true)
  })

  it('reports invalid_argument for non-finite seed coordinates', () => {
    const { engine } = makeEngine({ width: 4, height: 4 })
    const r = engine.fillAtPoint({
      point: { x: Number.NaN, y: 0 },
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('invalid_argument')
  })
})
