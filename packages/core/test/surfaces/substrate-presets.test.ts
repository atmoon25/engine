import { describe, expect, it } from 'vitest'
import {
  BUILTIN_SUBSTRATE_PRESETS,
  SMOOTH_DRAWING_PRESET,
  SKETCHBOOK_PRESET,
  HOTPRESS_WATERCOLOR_PRESET,
  COLDPRESS_WATERCOLOR_PRESET,
  ROUGH_WATERCOLOR_PRESET,
  FINE_CANVAS_PRESET,
  ILLUSTRATION_BOARD_PRESET,
} from '../../src/surfaces/substrate-presets.js'
import type { SubstrateDefinition, SubstrateChannelConfig, SubstrateVisualParams } from '../../src/types/substrate.js'

describe('BUILTIN_SUBSTRATE_PRESETS', () => {
  it('has 7 entries', () => {
    expect(BUILTIN_SUBSTRATE_PRESETS.length).toBe(7)
  })

  it('each preset has a unique ID', () => {
    const ids = BUILTIN_SUBSTRATE_PRESETS.map(p => p.id)
    const unique = new Set(ids)
    expect(unique.size).toBe(ids.length)
  })

  it('each preset is structurally valid', () => {
    for (const preset of BUILTIN_SUBSTRATE_PRESETS) {
      // Verify the definition shape
      expect(typeof preset.id).toBe('string')
      expect(preset.id.length).toBeGreaterThan(0)
      expect(typeof preset.name).toBe('string')
      expect(preset.name.length).toBeGreaterThan(0)
      expect(typeof preset.tileSize).toBe('number')
      expect(typeof preset.legacy).toBe('boolean')
    }
  })
})

describe('preset visual params', () => {
  const checkVisualParams = (preset: SubstrateDefinition, label: string) => {
    describe(label, () => {
      const v = preset.visual

      it('baseColor is a 3-element array with values in [0, 1]', () => {
        expect(v.baseColor.length).toBe(3)
        for (let i = 0; i < 3; i++) {
          expect(v.baseColor[i]).toBeGreaterThanOrEqual(0)
          expect(v.baseColor[i]).toBeLessThanOrEqual(1)
        }
      })

      it('heightStrength is in [0, 1]', () => {
        expect(v.heightStrength).toBeGreaterThanOrEqual(0)
        expect(v.heightStrength).toBeLessThanOrEqual(1)
      })

      it('fiberScale is in [0.1, 20]', () => {
        expect(v.fiberScale).toBeGreaterThanOrEqual(0.1)
        expect(v.fiberScale).toBeLessThanOrEqual(20)
      })

      it('fiberDirection is null or a finite number', () => {
        if (v.fiberDirection !== null) {
          expect(typeof v.fiberDirection).toBe('number')
          expect(Number.isFinite(v.fiberDirection)).toBe(true)
        }
      })

      it('fiberStrength is in [0, 1]', () => {
        expect(v.fiberStrength).toBeGreaterThanOrEqual(0)
        expect(v.fiberStrength).toBeLessThanOrEqual(1)
      })

      it('warmth is in [0, 1]', () => {
        expect(v.warmth).toBeGreaterThanOrEqual(0)
        expect(v.warmth).toBeLessThanOrEqual(1)
      })
    })
  }

  for (const preset of BUILTIN_SUBSTRATE_PRESETS) {
    checkVisualParams(preset, preset.id)
  }
})

describe('preset channel configs', () => {
  const CHANNEL_NAMES = ['height', 'absorbency', 'tooth', 'weave'] as const

  const checkChannelConfig = (config: SubstrateChannelConfig, channelName: string, presetId: string) => {
    it(`${presetId} / ${channelName}: octaves is integer in [1, 8]`, () => {
      expect(Number.isInteger(config.octaves)).toBe(true)
      expect(config.octaves).toBeGreaterThanOrEqual(1)
      expect(config.octaves).toBeLessThanOrEqual(8)
    })

    it(`${presetId} / ${channelName}: frequencyBase in [0.5, 16]`, () => {
      expect(config.frequencyBase).toBeGreaterThanOrEqual(0.5)
      expect(config.frequencyBase).toBeLessThanOrEqual(16)
    })

    it(`${presetId} / ${channelName}: persistence in [0.1, 1]`, () => {
      expect(config.persistence).toBeGreaterThanOrEqual(0.1)
      expect(config.persistence).toBeLessThanOrEqual(1)
    })

    it(`${presetId} / ${channelName}: lacunarity in [1.5, 3]`, () => {
      expect(config.lacunarity).toBeGreaterThanOrEqual(1.5)
      expect(config.lacunarity).toBeLessThanOrEqual(3)
    })

    it(`${presetId} / ${channelName}: domainRotation in [0, 2π]`, () => {
      expect(config.domainRotation).toBeGreaterThanOrEqual(0)
      expect(config.domainRotation).toBeLessThanOrEqual(Math.PI * 2)
    })

    it(`${presetId} / ${channelName}: contrast in [0, 1]`, () => {
      expect(config.contrast).toBeGreaterThanOrEqual(0)
      expect(config.contrast).toBeLessThanOrEqual(1)
    })

    it(`${presetId} / ${channelName}: offset in [-0.5, 0.5]`, () => {
      expect(config.offset).toBeGreaterThanOrEqual(-0.5)
      expect(config.offset).toBeLessThanOrEqual(0.5)
    })
  }

  for (const preset of BUILTIN_SUBSTRATE_PRESETS) {
    for (const chName of CHANNEL_NAMES) {
      checkChannelConfig(preset.channel[chName], chName, preset.id)
    }
  }

  it('each preset has exactly 4 channel configs', () => {
    for (const preset of BUILTIN_SUBSTRATE_PRESETS) {
      const channels = preset.channel
      expect(channels).toHaveProperty('height')
      expect(channels).toHaveProperty('absorbency')
      expect(channels).toHaveProperty('tooth')
      expect(channels).toHaveProperty('weave')
    }
  })
})

describe('non-legacy presets have distinct channel configs', () => {
  const nonLegacy = BUILTIN_SUBSTRATE_PRESETS.filter(p => !p.legacy)

  it('at least 6 presets are non-legacy', () => {
    expect(nonLegacy.length).toBeGreaterThanOrEqual(6)
  })

  for (const preset of nonLegacy) {
    it(`${preset.id}: not all 4 channel configs are identical`, () => {
      const ch = preset.channel
      const configs = [ch.height, ch.absorbency, ch.tooth, ch.weave]

      // Check that at least one field differs across the four configs.
      // We compare serialized configs — if any two differ, the channels are distinct.
      const serialized = configs.map(c => JSON.stringify(c))
      const uniqueConfigs = new Set(serialized)
      expect(uniqueConfigs.size).toBeGreaterThan(1)
    })
  }
})

describe('legacy preset (smooth-drawing)', () => {
  it('has legacy: true', () => {
    expect(SMOOTH_DRAWING_PRESET.legacy).toBe(true)
  })

  it('has id substrate-smooth-drawing', () => {
    expect(SMOOTH_DRAWING_PRESET.id).toBe('substrate-smooth-drawing')
  })

  it('all other presets have legacy: false', () => {
    const nonLegacy = BUILTIN_SUBSTRATE_PRESETS.filter(p => p.id !== 'substrate-smooth-drawing')
    for (const preset of nonLegacy) {
      expect(preset.legacy).toBe(false)
    }
  })
})

describe('individual preset exports', () => {
  it('SMOOTH_DRAWING_PRESET is a valid SubstrateDefinition', () => {
    expect(SMOOTH_DRAWING_PRESET.id).toBe('substrate-smooth-drawing')
    expect(SMOOTH_DRAWING_PRESET.legacy).toBe(true)
  })

  it('SKETCHBOOK_PRESET is a valid SubstrateDefinition', () => {
    expect(SKETCHBOOK_PRESET.id).toBe('substrate-sketchbook')
    expect(SKETCHBOOK_PRESET.legacy).toBe(false)
  })

  it('HOTPRESS_WATERCOLOR_PRESET is a valid SubstrateDefinition', () => {
    expect(HOTPRESS_WATERCOLOR_PRESET.id).toBe('substrate-hotpress-watercolor')
    expect(HOTPRESS_WATERCOLOR_PRESET.legacy).toBe(false)
  })

  it('COLDPRESS_WATERCOLOR_PRESET is a valid SubstrateDefinition', () => {
    expect(COLDPRESS_WATERCOLOR_PRESET.id).toBe('substrate-coldpress-watercolor')
    expect(COLDPRESS_WATERCOLOR_PRESET.legacy).toBe(false)
  })

  it('ROUGH_WATERCOLOR_PRESET is a valid SubstrateDefinition', () => {
    expect(ROUGH_WATERCOLOR_PRESET.id).toBe('substrate-rough-watercolor')
    expect(ROUGH_WATERCOLOR_PRESET.legacy).toBe(false)
  })

  it('FINE_CANVAS_PRESET is a valid SubstrateDefinition', () => {
    expect(FINE_CANVAS_PRESET.id).toBe('substrate-fine-canvas')
    expect(FINE_CANVAS_PRESET.legacy).toBe(false)
  })

  it('ILLUSTRATION_BOARD_PRESET is a valid SubstrateDefinition', () => {
    expect(ILLUSTRATION_BOARD_PRESET.id).toBe('substrate-illustration-board')
    expect(ILLUSTRATION_BOARD_PRESET.legacy).toBe(false)
  })

  it('all individual exports match the array entries', () => {
    const individually = [
      SMOOTH_DRAWING_PRESET,
      SKETCHBOOK_PRESET,
      HOTPRESS_WATERCOLOR_PRESET,
      COLDPRESS_WATERCOLOR_PRESET,
      ROUGH_WATERCOLOR_PRESET,
      FINE_CANVAS_PRESET,
      ILLUSTRATION_BOARD_PRESET,
    ]
    expect(individually.length).toBe(BUILTIN_SUBSTRATE_PRESETS.length)
    for (let i = 0; i < individually.length; i++) {
      expect(individually[i]!.id).toBe(BUILTIN_SUBSTRATE_PRESETS[i]!.id)
    }
  })
})
