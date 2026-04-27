import { describe, it, expect } from 'vitest'
import { applyConstraintToTiles } from '../../src/engine/operations/constraint-composite.js'
import { layerId } from '../../src/types/ids.js'
import type { ResolvedRasterConstraint } from '../../src/types/constraint.js'

const TILE_SIZE = 4
const LAYER = layerId('layer:test')

/**
 * Mini renderer stub that stores tiles in FBO row order keyed by
 * "tileX:tileY", just like the MockRenderer pattern but cut down to
 * the only methods applyConstraintToTiles touches.
 */
const makeTileStub = () => {
  const tiles = new Map<string, Uint8Array>()
  const writes: { key: string; pixels: Uint8Array }[] = []
  return {
    tiles,
    writes,
    set(tileX: number, tileY: number, pixels: Uint8Array) {
      tiles.set(`${tileX}:${tileY}`, new Uint8Array(pixels))
    },
    readLayerTile: (_id: unknown, tileX: number, tileY: number, _size: number) => {
      const t = tiles.get(`${tileX}:${tileY}`)
      return t ? new Uint8Array(t) : new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
    },
    writeLayerTile: (_id: unknown, tileX: number, tileY: number, _size: number, pixels: Uint8Array) => {
      const key = `${tileX}:${tileY}`
      tiles.set(key, new Uint8Array(pixels))
      writes.push({ key, pixels: new Uint8Array(pixels) })
    },
  }
}

const fillRGBA = (
  width: number, height: number,
  rgba: [number, number, number, number],
): Uint8Array => {
  const tile = new Uint8Array(width * height * 4)
  for (let i = 0; i < tile.length; i += 4) {
    tile[i] = rgba[0]; tile[i + 1] = rgba[1]
    tile[i + 2] = rgba[2]; tile[i + 3] = rgba[3]
  }
  return tile
}

const buildConstraint = (data: Uint8Array): ResolvedRasterConstraint => ({
  kind: 'mask', width: TILE_SIZE, height: TILE_SIZE, data,
  mode: 'inside', source: 'inline',
})

describe('applyConstraintToTiles', () => {
  it('restores BEFORE bytes for every pixel the mask disallows', () => {
    const stub = makeTileStub()
    // BEFORE = solid white. Engine compose puts solid red on top.
    const before = fillRGBA(TILE_SIZE, TILE_SIZE, [255, 255, 255, 255])
    const after = fillRGBA(TILE_SIZE, TILE_SIZE, [255, 0, 0, 255])
    stub.set(0, 0, after)
    // Mask: only doc pixel (1,1) is allowed.
    const mask = new Uint8Array(TILE_SIZE * TILE_SIZE)
    mask[1 * TILE_SIZE + 1] = 1

    const result = applyConstraintToTiles(
      stub as unknown as import('../../src/types/renderer.js').DrawingRenderer,
      LAYER,
      [{ tileX: 0, tileY: 0 }],
      [{ tileX: 0, tileY: 0, tileSize: TILE_SIZE, pixels: before }],
      buildConstraint(mask),
      TILE_SIZE, TILE_SIZE,
      TILE_SIZE,
    )

    // 15 of 16 pixels were disallowed and restored.
    expect(result.clippedPixelCount).toBe(15)
    expect(result.missingBeforeTileCount).toBe(0)
    // Allowed pixel survives in FBO row (TILE_SIZE - 1 - 1) = 2.
    const written = stub.tiles.get('0:0')!
    const allowedFboRow = TILE_SIZE - 1 - 1
    const allowedOff = (allowedFboRow * TILE_SIZE + 1) * 4
    expect([...written.subarray(allowedOff, allowedOff + 4)]).toEqual([255, 0, 0, 255])
    // A disallowed pixel (e.g. 0,0) shows the BEFORE bytes again.
    const disallowedFboRow = TILE_SIZE - 1 - 0
    const disallowedOff = (disallowedFboRow * TILE_SIZE + 0) * 4
    expect([...written.subarray(disallowedOff, disallowedOff + 4)]).toEqual([255, 255, 255, 255])
  })

  it('does NOT clear pixels when the BEFORE tile is missing', () => {
    const stub = makeTileStub()
    // The layer is full of pre-existing solid white. The engine somehow
    // forgot to capture a BEFORE for tile (0,0) — invariant break. We
    // must not erase that artwork.
    const after = fillRGBA(TILE_SIZE, TILE_SIZE, [255, 255, 255, 255])
    stub.set(0, 0, after)
    // Mask: nothing allowed (all zeros). Every pixel is "disallowed".
    const mask = new Uint8Array(TILE_SIZE * TILE_SIZE)

    const result = applyConstraintToTiles(
      stub as unknown as import('../../src/types/renderer.js').DrawingRenderer,
      LAYER,
      [{ tileX: 0, tileY: 0 }],
      // Empty BEFORE — simulate the invariant break.
      [],
      buildConstraint(mask),
      TILE_SIZE, TILE_SIZE,
      TILE_SIZE,
    )

    expect(result.missingBeforeTileCount).toBe(1)
    expect(result.clippedPixelCount).toBe(0)
    // No writeLayerTile calls — pre-existing white stays put.
    expect(stub.writes).toHaveLength(0)
    expect([...stub.tiles.get('0:0')!]).toEqual([...after])
  })
})
