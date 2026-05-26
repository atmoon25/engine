import { describe, expect, it } from 'vitest'
import {
  SUBSTRATE_SMOOTH_DRAWING,
  SUBSTRATE_SKETCHBOOK,
  SUBSTRATE_HOTPRESS_WATERCOLOR,
  SUBSTRATE_COLDPRESS_WATERCOLOR,
  SUBSTRATE_ROUGH_WATERCOLOR,
  SUBSTRATE_FINE_CANVAS,
  SUBSTRATE_ILLUSTRATION_BOARD,
  SUBSTRATE_PRESET_IDS,
  type SubstratePresetId,
} from '../../src/types/substrate.js'

describe('substrate preset ID constants', () => {
  it('SUBSTRATE_SMOOTH_DRAWING has correct string value', () => {
    expect(SUBSTRATE_SMOOTH_DRAWING).toBe('substrate-smooth-drawing')
  })

  it('SUBSTRATE_SKETCHBOOK has correct string value', () => {
    expect(SUBSTRATE_SKETCHBOOK).toBe('substrate-sketchbook')
  })

  it('SUBSTRATE_HOTPRESS_WATERCOLOR has correct string value', () => {
    expect(SUBSTRATE_HOTPRESS_WATERCOLOR).toBe('substrate-hotpress-watercolor')
  })

  it('SUBSTRATE_COLDPRESS_WATERCOLOR has correct string value', () => {
    expect(SUBSTRATE_COLDPRESS_WATERCOLOR).toBe('substrate-coldpress-watercolor')
  })

  it('SUBSTRATE_ROUGH_WATERCOLOR has correct string value', () => {
    expect(SUBSTRATE_ROUGH_WATERCOLOR).toBe('substrate-rough-watercolor')
  })

  it('SUBSTRATE_FINE_CANVAS has correct string value', () => {
    expect(SUBSTRATE_FINE_CANVAS).toBe('substrate-fine-canvas')
  })

  it('SUBSTRATE_ILLUSTRATION_BOARD has correct string value', () => {
    expect(SUBSTRATE_ILLUSTRATION_BOARD).toBe('substrate-illustration-board')
  })
})

describe('SUBSTRATE_PRESET_IDS', () => {
  it('has 7 entries', () => {
    expect(SUBSTRATE_PRESET_IDS.length).toBe(7)
  })

  it('contains all preset ID constants', () => {
    expect(SUBSTRATE_PRESET_IDS).toEqual([
      SUBSTRATE_SMOOTH_DRAWING,
      SUBSTRATE_SKETCHBOOK,
      SUBSTRATE_HOTPRESS_WATERCOLOR,
      SUBSTRATE_COLDPRESS_WATERCOLOR,
      SUBSTRATE_ROUGH_WATERCOLOR,
      SUBSTRATE_FINE_CANVAS,
      SUBSTRATE_ILLUSTRATION_BOARD,
    ])
  })

  it('each preset ID matches the expected pattern (substrate-{material-type})', () => {
    for (const id of SUBSTRATE_PRESET_IDS) {
      expect(id).toMatch(/^substrate-[a-z][a-z0-9-]*$/)
    }
  })

  it('all preset IDs are unique', () => {
    const unique = new Set(SUBSTRATE_PRESET_IDS)
    expect(unique.size).toBe(SUBSTRATE_PRESET_IDS.length)
  })
})

describe('SubstratePresetId type (compile-time check)', () => {
  it('allows assigning any preset ID constant to the union type', () => {
    // Compile-time assertions — these would fail to compile if the
    // type definition didn't include the corresponding literal.
    const _a: SubstratePresetId = SUBSTRATE_SMOOTH_DRAWING
    const _b: SubstratePresetId = SUBSTRATE_SKETCHBOOK
    const _c: SubstratePresetId = SUBSTRATE_HOTPRESS_WATERCOLOR
    const _d: SubstratePresetId = SUBSTRATE_COLDPRESS_WATERCOLOR
    const _e: SubstratePresetId = SUBSTRATE_ROUGH_WATERCOLOR
    const _f: SubstratePresetId = SUBSTRATE_FINE_CANVAS
    const _g: SubstratePresetId = SUBSTRATE_ILLUSTRATION_BOARD
    // Dummy assertion to satisfy no-unused-vars
    expect([_a, _b, _c, _d, _e, _f, _g].length).toBe(7)
  })

  it('the array type carries the union literal type', () => {
    // The array should be typed as readonly SubstratePresetId[] meaning
    // each element is a specific literal, not just string.
    const ids: readonly SubstratePresetId[] = SUBSTRATE_PRESET_IDS
    expect(ids.length).toBe(7)
  })

  it('a string matching the pattern can be asserted as SubstratePresetId', () => {
    // This tests that the type is structurally sound for type narrowing
    // in consumer code.
    const id: string = 'substrate-sketchbook'
    const narrowed = id as SubstratePresetId
    expect(SUBSTRATE_PRESET_IDS).toContain(narrowed)
  })
})
