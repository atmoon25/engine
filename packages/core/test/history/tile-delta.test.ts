import { describe, it, expect } from 'vitest'
import { tilesForRect } from '../../src/history/payloads/paint-raster-tile-delta.js'

describe('tilesForRect', () => {
  it('selects covering tiles for a rect', () => {
    const tiles = tilesForRect({ x: 130, y: 0, width: 1, height: 1 }, { width: 256, height: 256 }, 128)
    expect(tiles).toEqual([{ tileX: 1, tileY: 0 }])
  })

  it('clamps to document bounds', () => {
    const tiles = tilesForRect({ x: -50, y: -50, width: 60, height: 60 }, { width: 128, height: 128 }, 128)
    expect(tiles).toEqual([{ tileX: 0, tileY: 0 }])
  })
})
