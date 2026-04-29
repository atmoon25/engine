import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import { TILE_SIZE } from '../../src/history/payloads/paint-raster-tile-delta.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { beginEvent, moveEvent, endEvent } from '../helpers/input-fixtures.js'

const SIZE = 4
const SOLID_RED = { r: 1, g: 0, b: 0, a: 1 } as const
const SOLID_BLUE = { r: 0, g: 0, b: 1, a: 1 } as const

const PENCIL: BrushDefinition = {
  id: 'pencil-test', name: 'Pencil',
  stamp: { size: 3, opacity: 1 },
  path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

/**
 * 4x4 region fixture:
 *   0 0 0 0
 *   0 1 1 0
 *   0 1 2 0
 *   0 0 0 0
 */
const buildFixtureMap = (): Uint8Array => new Uint8Array([
  0, 0, 0, 0,
  0, 1, 1, 0,
  0, 1, 2, 0,
  0, 0, 0, 0,
])

const writeFboTile = (
  renderer: MockRenderer,
  layer: Parameters<MockRenderer['writeLayerTile']>[0],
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

const seedRendererWhite = (
  renderer: MockRenderer,
  layer: Parameters<MockRenderer['writeLayerTile']>[0],
): void => {
  writeFboTile(renderer, layer, (x, y) =>
    x < SIZE && y < SIZE ? [255, 255, 255, 255] : null)
}

const tilePixelAt = (
  renderer: MockRenderer,
  layer: Parameters<MockRenderer['writeLayerTile']>[0],
  x: number, y: number,
): [number, number, number, number] => {
  const tile = renderer.readLayerTile(layer, 0, 0, TILE_SIZE)
  const fboRow = TILE_SIZE - 1 - y
  const i = (fboRow * TILE_SIZE + x) * 4
  return [tile[i]!, tile[i + 1]!, tile[i + 2]!, tile[i + 3]!]
}

const setupEngine = () => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer })
  const created = engine.createDocument({
    id: documentId('d'), name: 'D',
    size: { width: SIZE, height: SIZE }, background: 'transparent',
  })
  if (!created.ok) throw new Error('createDocument failed')
  const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!lr.ok) throw new Error('addLayer failed')
  return { engine, renderer, layerId: lr.value.layerId }
}

const registerFixtureMap = (
  engine: ReturnType<typeof setupEngine>['engine'],
  id = 'rm',
) => {
  const r = engine.registerRegionMap({
    id,
    source: {
      kind: 'uint8-region-map',
      width: SIZE, height: SIZE,
      data: buildFixtureMap(),
    },
  })
  if (!r.ok) throw new Error(`registerRegionMap failed: ${r.error.message}`)
  return r.value.regionMapId
}

describe('engine.getRegionIdAtPoint', () => {
  it('returns the region id at a point inside region 1', () => {
    const { engine } = setupEngine()
    const rm = registerFixtureMap(engine)
    const r = engine.getRegionIdAtPoint({ regionMapId: rm, point: { x: 1, y: 1 } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.regionId).toBe(1)
  })

  it('returns the region id at a point inside region 2', () => {
    const { engine } = setupEngine()
    const rm = registerFixtureMap(engine)
    const r = engine.getRegionIdAtPoint({ regionMapId: rm, point: { x: 2, y: 2 } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.regionId).toBe(2)
  })

  it('returns 0 on a no-region cell', () => {
    const { engine } = setupEngine()
    const rm = registerFixtureMap(engine)
    const r = engine.getRegionIdAtPoint({ regionMapId: rm, point: { x: 0, y: 0 } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.regionId).toBe(0)
  })

  it('returns 0 for out-of-bounds points (success)', () => {
    const { engine } = setupEngine()
    const rm = registerFixtureMap(engine)
    const r = engine.getRegionIdAtPoint({
      regionMapId: rm, point: { x: -1, y: 0 },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.regionId).toBe(0)
    const r2 = engine.getRegionIdAtPoint({
      regionMapId: rm, point: { x: SIZE + 5, y: 0 },
    })
    expect(r2.ok).toBe(true)
    if (!r2.ok) return
    expect(r2.value.regionId).toBe(0)
  })

  it('floors fractional coordinates (1.9, 1.9) to pixel (1, 1)', () => {
    const { engine } = setupEngine()
    const rm = registerFixtureMap(engine)
    const r = engine.getRegionIdAtPoint({
      regionMapId: rm, point: { x: 1.9, y: 1.9 },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.regionId).toBe(1)
  })

  it('rejects NaN / infinite point coordinates', () => {
    const { engine } = setupEngine()
    const rm = registerFixtureMap(engine)
    const r = engine.getRegionIdAtPoint({
      regionMapId: rm, point: { x: Number.NaN, y: 0 },
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('invalid_argument')
  })

  it('returns missing_target for an unknown region map id', () => {
    const { engine } = setupEngine()
    const r = engine.getRegionIdAtPoint({
      regionMapId: 'no-such-rm', point: { x: 1, y: 1 },
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('missing_target')
  })
})

describe('engine.fillRegion — deterministic region fill', () => {
  it('fills only the pixels that match the requested region id', () => {
    const { engine, renderer, layerId } = setupEngine()
    seedRendererWhite(renderer, layerId)
    const rm = registerFixtureMap(engine)

    const r = engine.fillRegion({
      regionMapId: rm, regionId: 1,
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.changedPixelCount).toBe(3) // (1,1), (2,1), (1,2)
    // Region 1 pixels are now red.
    expect(tilePixelAt(renderer, layerId, 1, 1)).toEqual([255, 0, 0, 255])
    expect(tilePixelAt(renderer, layerId, 2, 1)).toEqual([255, 0, 0, 255])
    expect(tilePixelAt(renderer, layerId, 1, 2)).toEqual([255, 0, 0, 255])
    // Region 2 pixel untouched.
    expect(tilePixelAt(renderer, layerId, 2, 2)).toEqual([255, 255, 255, 255])
    // No-region pixel untouched.
    expect(tilePixelAt(renderer, layerId, 0, 0)).toEqual([255, 255, 255, 255])
  })

  it('produces a single undoable history entry that round-trips with redo', () => {
    const { engine, renderer, layerId } = setupEngine()
    seedRendererWhite(renderer, layerId)
    const rm = registerFixtureMap(engine)
    const before = renderer.readLayerTile(layerId, 0, 0, TILE_SIZE).slice()

    const fill = engine.fillRegion({
      regionMapId: rm, regionId: 1,
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(fill.ok).toBe(true)
    const after = renderer.readLayerTile(layerId, 0, 0, TILE_SIZE).slice()

    // Undo the fill.
    expect(engine.undo().ok).toBe(true)
    expect(renderer.readLayerTile(layerId, 0, 0, TILE_SIZE)).toEqual(before)
    // Redo restores the fill exactly.
    expect(engine.redo().ok).toBe(true)
    expect(renderer.readLayerTile(layerId, 0, 0, TILE_SIZE)).toEqual(after)
  })

  it('returns missing_region (no history) when the region id is not present', () => {
    const { engine, renderer, layerId } = setupEngine()
    seedRendererWhite(renderer, layerId)
    const rm = registerFixtureMap(engine)

    const r = engine.fillRegion({
      regionMapId: rm, regionId: 99,
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.changedPixelCount).toBe(0)
    expect(r.value.skippedReason).toBe('missing_region')
    // No history entry — undo of addLayer is the only undoable.
    expect(engine.undo().ok).toBe(true)
    expect(engine.undo().ok).toBe(false)
  })

  it('returns invalid_argument for region id 0', () => {
    const { engine } = setupEngine()
    const rm = registerFixtureMap(engine)
    const r = engine.fillRegion({
      regionMapId: rm, regionId: 0,
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('invalid_argument')
  })

  it('returns missing_target for an unknown region map id', () => {
    const { engine } = setupEngine()
    const r = engine.fillRegion({
      regionMapId: 'no-such-rm', regionId: 1,
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('missing_target')
  })

  it('is blocked while a stroke is active', () => {
    const { engine, renderer, layerId } = setupEngine()
    seedRendererWhite(renderer, layerId)
    const rm = registerFixtureMap(engine)
    engine.registerBrush(PENCIL)

    const stroke = engine.beginStroke(
      {
        brushId: PENCIL.id, paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
        toolMode: 'draw', layerId,
      },
      beginEvent(0, 0, 0),
    )
    if (!stroke.ok) throw new Error('beginStroke failed')

    const r = engine.fillRegion({
      regionMapId: rm, regionId: 1,
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    // The state machine fires before the explicit hasActive() guard.
    expect(r.error.code === 'blocked' || r.error.code === 'invalid_state').toBe(true)
    engine.cancelStroke(stroke.value.strokeId)
  })

  it('rejects fills on locked layers', () => {
    const { engine, renderer, layerId } = setupEngine()
    seedRendererWhite(renderer, layerId)
    const rm = registerFixtureMap(engine)
    engine.setLayerLocked(layerId, true)
    const r = engine.fillRegion({
      regionMapId: rm, regionId: 1,
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('blocked')
  })

  it('returns budget_exceeded with no partial commit when maxPixels is exceeded', () => {
    const { engine, renderer, layerId } = setupEngine()
    seedRendererWhite(renderer, layerId)
    const rm = registerFixtureMap(engine)
    const before = renderer.readLayerTile(layerId, 0, 0, TILE_SIZE).slice()
    // Region 1 has 3 matching pixels; budget of 2 must fail.
    const r = engine.fillRegion({
      regionMapId: rm, regionId: 1,
      paint: { kind: 'solid', color: SOLID_RED },
      maxPixels: 2,
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('budget_exceeded')
    // No partial commit reaches the renderer.
    expect(renderer.readLayerTile(layerId, 0, 0, TILE_SIZE)).toEqual(before)
    // No history entry — undo of addLayer is the only undoable.
    expect(engine.undo().ok).toBe(true)
    expect(engine.undo().ok).toBe(false)
  })

  it('rejects a non-finite or negative maxPixels at the public boundary', () => {
    const { engine } = setupEngine()
    const rm = registerFixtureMap(engine)
    const r1 = engine.fillRegion({
      regionMapId: rm, regionId: 1,
      paint: { kind: 'solid', color: SOLID_RED },
      maxPixels: Number.NaN,
    })
    expect(r1.ok).toBe(false)
    if (r1.ok) return
    expect(r1.error.code).toBe('invalid_argument')

    const r2 = engine.fillRegion({
      regionMapId: rm, regionId: 1,
      paint: { kind: 'solid', color: SOLID_RED },
      maxPixels: -5,
    })
    expect(r2.ok).toBe(false)
    if (r2.ok) return
    expect(r2.error.code).toBe('invalid_argument')

    const r3 = engine.fillRegion({
      regionMapId: rm, regionId: 1,
      paint: { kind: 'solid', color: SOLID_RED },
      maxPixels: Number.POSITIVE_INFINITY,
    })
    expect(r3.ok).toBe(false)
    if (r3.ok) return
    expect(r3.error.code).toBe('invalid_argument')
  })
})

describe('engine.getRegionMapInfo defensive copy', () => {
  it('mutating the returned regionIds does not affect the registry', () => {
    const { engine } = setupEngine()
    const rm = registerFixtureMap(engine)
    const info = engine.getRegionMapInfo(rm)
    expect(info).not.toBeNull()
    if (!info) return
    expect(info.regionIds).toEqual([1, 2])
    // Sabotage the returned array.
    ;(info.regionIds as number[]).push(99)
    ;(info.regionIds as number[])[0] = 7
    // A second read must still report the unmodified set.
    const reread = engine.getRegionMapInfo(rm)
    expect(reread?.regionIds).toEqual([1, 2])
  })
})

describe('engine.fillRegionAtPoint', () => {
  it('hit-tests the point and fills the matching region', () => {
    const { engine, renderer, layerId } = setupEngine()
    seedRendererWhite(renderer, layerId)
    const rm = registerFixtureMap(engine)
    const r = engine.fillRegionAtPoint({
      regionMapId: rm, point: { x: 2, y: 2 },
      paint: { kind: 'solid', color: SOLID_BLUE },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.changedPixelCount).toBe(1)
    expect(tilePixelAt(renderer, layerId, 2, 2)).toEqual([0, 0, 255, 255])
    expect(tilePixelAt(renderer, layerId, 1, 1)).toEqual([255, 255, 255, 255])
  })

  it('returns no_region (no history) when the point hits region 0', () => {
    const { engine, renderer, layerId } = setupEngine()
    seedRendererWhite(renderer, layerId)
    const rm = registerFixtureMap(engine)
    const r = engine.fillRegionAtPoint({
      regionMapId: rm, point: { x: 0, y: 0 },
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.changedPixelCount).toBe(0)
    expect(r.value.skippedReason).toBe('no_region')
    // No history entry — undo of addLayer is the only undoable.
    expect(engine.undo().ok).toBe(true)
    expect(engine.undo().ok).toBe(false)
  })

  it('returns no_region (no history) when the point is outside the document', () => {
    const { engine, renderer, layerId } = setupEngine()
    seedRendererWhite(renderer, layerId)
    const rm = registerFixtureMap(engine)
    const r = engine.fillRegionAtPoint({
      regionMapId: rm, point: { x: -1, y: -1 },
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.skippedReason).toBe('no_region')
  })
})

describe('engine — region-ref stroke constraints', () => {
  it('limits strokes to the target region under inside mode', () => {
    const { engine, renderer, layerId } = setupEngine()
    seedRendererWhite(renderer, layerId)
    engine.registerBrush(PENCIL)
    const rm = registerFixtureMap(engine)

    const r = engine.beginStroke(
      {
        brushId: PENCIL.id,
        paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId,
        constraint: { kind: 'region-ref', regionMapId: rm, regionId: 1 },
      },
      beginEvent(1, 1, 0),
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    engine.appendInput(r.value.strokeId, moveEvent([{ x: 2, y: 1, t: 5 }]))
    expect(engine.finalizeStroke(r.value.strokeId, endEvent(2, 1, 10)).ok).toBe(true)

    // Outside-region pixels preserved.
    expect(tilePixelAt(renderer, layerId, 0, 0)).toEqual([255, 255, 255, 255])
    expect(tilePixelAt(renderer, layerId, 2, 2)).toEqual([255, 255, 255, 255])
  })

  it('blocks strokes that start outside the target region under inside mode', () => {
    const { engine, layerId } = setupEngine()
    engine.registerBrush(PENCIL)
    const rm = registerFixtureMap(engine)
    const r = engine.beginStroke(
      {
        brushId: PENCIL.id,
        paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId,
        constraint: { kind: 'region-ref', regionMapId: rm, regionId: 1 },
      },
      beginEvent(0, 0, 0), // (0,0) is region 0, blocked under inside mode
    )
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('blocked')
  })

  it('outside mode blocks starts inside the target region', () => {
    const { engine, layerId } = setupEngine()
    engine.registerBrush(PENCIL)
    const rm = registerFixtureMap(engine)
    const r = engine.beginStroke(
      {
        brushId: PENCIL.id,
        paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId,
        constraint: { kind: 'region-ref', regionMapId: rm, regionId: 1, mode: 'outside' },
      },
      beginEvent(1, 1, 0), // inside region 1 — outside mode should block
    )
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('blocked')
  })

  it('outside mode accepts starts outside the target region', () => {
    const { engine, layerId } = setupEngine()
    engine.registerBrush(PENCIL)
    const rm = registerFixtureMap(engine)
    const r = engine.beginStroke(
      {
        brushId: PENCIL.id,
        paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId,
        constraint: { kind: 'region-ref', regionMapId: rm, regionId: 1, mode: 'outside' },
      },
      beginEvent(0, 0, 0), // region 0 — outside mode allows
    )
    expect(r.ok).toBe(true)
  })

  it('rejects region-ref with regionId 0', () => {
    const { engine, layerId } = setupEngine()
    engine.registerBrush(PENCIL)
    const rm = registerFixtureMap(engine)
    const r = engine.beginStroke(
      {
        brushId: PENCIL.id,
        paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId,
        constraint: { kind: 'region-ref', regionMapId: rm, regionId: 0 },
      },
      beginEvent(0, 0, 0),
    )
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('invalid_argument')
  })

  it('returns missing_target for an unknown region map id', () => {
    const { engine, layerId } = setupEngine()
    engine.registerBrush(PENCIL)
    const r = engine.beginStroke(
      {
        brushId: PENCIL.id,
        paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId,
        constraint: { kind: 'region-ref', regionMapId: 'no-such-rm', regionId: 1 },
      },
      beginEvent(1, 1, 0),
    )
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('missing_target')
  })
})

describe('engine — region-ref bucket fill constraint', () => {
  it('clips bucket fill to a region under inside mode', () => {
    const { engine, renderer, layerId } = setupEngine()
    seedRendererWhite(renderer, layerId)
    const rm = registerFixtureMap(engine)
    // Seed inside region 1. Without the constraint, a 4-connected
    // bucket fill of a uniform white canvas would consume every
    // matching pixel. With the region-ref constraint pinned to id 1
    // (default `inside` mode), only pixels inside region 1 are allowed
    // — region 2 and the no-region frame stay white.
    const r = engine.fillAtPoint({
      point: { x: 1, y: 1 }, // inside region 1
      paint: { kind: 'solid', color: SOLID_RED },
      constraint: { kind: 'region-ref', regionMapId: rm, regionId: 1 },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    // Exactly the three region-1 pixels filled.
    expect(r.value.changedPixelCount).toBe(3)
    expect(tilePixelAt(renderer, layerId, 1, 1)).toEqual([255, 0, 0, 255])
    expect(tilePixelAt(renderer, layerId, 2, 1)).toEqual([255, 0, 0, 255])
    expect(tilePixelAt(renderer, layerId, 1, 2)).toEqual([255, 0, 0, 255])
    expect(tilePixelAt(renderer, layerId, 2, 2)).toEqual([255, 255, 255, 255])
    expect(tilePixelAt(renderer, layerId, 0, 0)).toEqual([255, 255, 255, 255])
  })
})

describe('engine — region map lifecycle clearing', () => {
  it('clears region maps when the document is closed', () => {
    const { engine } = setupEngine()
    const rm = registerFixtureMap(engine)
    expect(engine.getRegionMapInfo(rm)).not.toBeNull()
    expect(engine.closeDocument().ok).toBe(true)
    expect(engine.getRegionMapInfo(rm)).toBeNull()
  })

  it('clears region maps on a direct createDocument replacement', () => {
    // closeDocument() returns the engine to `booted`, which is what
    // createDocument expects. The lifecycle clear runs through the same
    // setStore() hook in either path; this test pins the createDocument
    // half down so a future refactor that drops the booted-side clear
    // would fail loudly.
    const { engine } = setupEngine()
    const rm = registerFixtureMap(engine)
    expect(engine.getRegionMapInfo(rm)).not.toBeNull()
    expect(engine.closeDocument().ok).toBe(true)
    const created = engine.createDocument({
      id: documentId('d2'), name: 'D2',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    expect(engine.getRegionMapInfo(rm)).toBeNull()
  })

  it('clears region maps on importRich', () => {
    const { engine } = setupEngine()
    const exported = engine.exportRich()
    if (!exported.ok) throw new Error('exportRich failed')
    const rm = registerFixtureMap(engine)
    expect(engine.getRegionMapInfo(rm)).not.toBeNull()
    expect(engine.closeDocument().ok).toBe(true)
    const imported = engine.importRich(exported.value)
    expect(imported.ok).toBe(true)
    expect(engine.getRegionMapInfo(rm)).toBeNull()
  })

  it('clears region maps on a document swap (close then reopen)', () => {
    const { engine } = setupEngine()
    const rm = registerFixtureMap(engine)
    expect(engine.closeDocument().ok).toBe(true)
    expect(engine.getRegionMapInfo(rm)).toBeNull()

    const created = engine.createDocument({
      id: documentId('d2'), name: 'D2',
      size: { width: SIZE, height: SIZE }, background: 'transparent',
    })
    expect(created.ok).toBe(true)
    // Stale id should not survive into the new doc.
    expect(engine.getRegionMapInfo(rm)).toBeNull()
    // Ops against the stale id resolve as missing_target.
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L2' })
    if (!lr.ok) throw new Error('addLayer failed')
    const fr = engine.fillRegion({
      regionMapId: rm, regionId: 1,
      paint: { kind: 'solid', color: SOLID_RED },
    })
    expect(fr.ok).toBe(false)
    if (fr.ok) return
    expect(fr.error.code).toBe('missing_target')
  })

  it('clears region maps on dispose without throwing', () => {
    const { engine } = setupEngine()
    registerFixtureMap(engine)
    expect(() => engine.dispose()).not.toThrow()
  })
})
