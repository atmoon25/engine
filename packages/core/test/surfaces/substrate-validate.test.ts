import { describe, expect, it } from 'vitest'
import { validateSubstrateDefinition } from '../../src/surfaces/substrate-validate.js'
import type { SubstrateDefinition, SubstratePresetId } from '../../src/types/substrate.js'

const VALID_DEF: SubstrateDefinition = {
  id: 'substrate-test-valid' as SubstratePresetId,
  name: 'Valid Test Surface',
  visual: {
    baseColor: [0.95, 0.93, 0.88] as const,
    heightStrength: 0.4,
    fiberScale: 4.0,
    fiberDirection: null,
    fiberStrength: 0.55,
    warmth: 0.7,
  },
  channel: {
    height: { octaves: 4, frequencyBase: 3.0, persistence: 0.5, lacunarity: 2.0, domainRotation: 0.5, contrast: 0.4, offset: 0 },
    absorbency: { octaves: 4, frequencyBase: 3.5, persistence: 0.5, lacunarity: 2.1, domainRotation: 0.6, contrast: 0.35, offset: 0 },
    tooth: { octaves: 4, frequencyBase: 3.0, persistence: 0.5, lacunarity: 2.0, domainRotation: 0.5, contrast: 0.4, offset: 0 },
    weave: { octaves: 3, frequencyBase: 2.0, persistence: 0.4, lacunarity: 1.9, domainRotation: 0.25, contrast: 0.2, offset: 0 },
  },
  tileSize: 1024,
  legacy: false,
}

describe('validateSubstrateDefinition', () => {
  it('valid SubstrateDefinition passes validation', () => {
    const result = validateSubstrateDefinition(VALID_DEF)
    expect(result.ok).toBe(true)
  })

  it('all 7 built-in presets pass validation', async () => {
    // Dynamic import to avoid circular-ish deps at module load
    const { BUILTIN_SUBSTRATE_PRESETS } = await import('../../src/surfaces/substrate-presets.js') as {
      BUILTIN_SUBSTRATE_PRESETS: readonly SubstrateDefinition[]
    }
    for (const preset of BUILTIN_SUBSTRATE_PRESETS) {
      const result = validateSubstrateDefinition(preset)
      expect(result.ok).toBe(true)
    }
  })

  describe('id validation', () => {
    it('rejects empty id', () => {
      const result = validateSubstrateDefinition({ ...VALID_DEF, id: '' })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/id/)
      }
    })

    it('rejects missing id', () => {
      const { id, ...rest } = VALID_DEF
      const result = validateSubstrateDefinition(rest as unknown as SubstrateDefinition)
      expect(result.ok).toBe(false)
    })

    it('rejects invalid ID pattern (starts with number)', () => {
      const result = validateSubstrateDefinition({ ...VALID_DEF, id: '1-invalid' })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/id/)
      }
    })

    it('rejects invalid ID pattern (uppercase)', () => {
      const result = validateSubstrateDefinition({ ...VALID_DEF, id: 'Substrate-Test' })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/id/)
      }
    })

    it('rejects invalid ID pattern (special characters)', () => {
      const result = validateSubstrateDefinition({ ...VALID_DEF, id: 'substrate_test!' })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/id/)
      }
    })
  })

  describe('name validation', () => {
    it('rejects empty name', () => {
      const result = validateSubstrateDefinition({ ...VALID_DEF, name: '' })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/name/)
      }
    })
  })

  describe('tileSize validation', () => {
    it('rejects tileSize < 256', () => {
      const result = validateSubstrateDefinition({ ...VALID_DEF, tileSize: 255 })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/tileSize/)
      }
    })

    it('rejects tileSize > 4096', () => {
      const result = validateSubstrateDefinition({ ...VALID_DEF, tileSize: 4097 })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/tileSize/)
      }
    })

    it('accepts tileSize = 256 (minimum)', () => {
      const result = validateSubstrateDefinition({ ...VALID_DEF, tileSize: 256 })
      expect(result.ok).toBe(true)
    })

    it('accepts tileSize = 4096 (maximum)', () => {
      const result = validateSubstrateDefinition({ ...VALID_DEF, tileSize: 4096 })
      expect(result.ok).toBe(true)
    })

    it('rejects non-integer tileSize', () => {
      const result = validateSubstrateDefinition({ ...VALID_DEF, tileSize: 512.5 })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/tileSize/)
      }
    })
  })

  describe('legacy validation', () => {
    it('rejects non-boolean legacy', () => {
      const result = validateSubstrateDefinition({ ...VALID_DEF, legacy: 'yes' as unknown as boolean })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/legacy/)
      }
    })
  })

  describe('visual params validation', () => {
    it('rejects missing visual', () => {
      const { visual, ...rest } = VALID_DEF
      const result = validateSubstrateDefinition(rest as unknown as SubstrateDefinition)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/visual/)
      }
    })

    it('rejects baseColor with wrong length (2 elements)', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        visual: { ...VALID_DEF.visual, baseColor: [0.5, 0.5] as unknown as readonly [number, number, number] },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/baseColor/)
      }
    })

    it('rejects baseColor with wrong length (4 elements)', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        visual: { ...VALID_DEF.visual, baseColor: [0.5, 0.5, 0.5, 0.5] as unknown as readonly [number, number, number] },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/baseColor/)
      }
    })

    it('rejects baseColor value out of [0, 1]', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        visual: { ...VALID_DEF.visual, baseColor: [1.5, 0.5, 0.5] as const },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/baseColor/)
      }
    })

    it('rejects heightStrength < 0', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        visual: { ...VALID_DEF.visual, heightStrength: -0.1 },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/heightStrength/)
      }
    })

    it('rejects heightStrength > 1', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        visual: { ...VALID_DEF.visual, heightStrength: 1.1 },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/heightStrength/)
      }
    })

    it('rejects fiberScale < 0.1', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        visual: { ...VALID_DEF.visual, fiberScale: 0 },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/fiberScale/)
      }
    })

    it('rejects fiberScale > 20', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        visual: { ...VALID_DEF.visual, fiberScale: 21 },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/fiberScale/)
      }
    })

    it('rejects fiberStrength > 1', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        visual: { ...VALID_DEF.visual, fiberStrength: 1.5 },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/fiberStrength/)
      }
    })

    it('rejects warmth < 0', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        visual: { ...VALID_DEF.visual, warmth: -0.5 },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/warmth/)
      }
    })

    it('rejects warmth > 1', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        visual: { ...VALID_DEF.visual, warmth: 1.5 },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/warmth/)
      }
    })
  })

  describe('channel validation', () => {
    it('rejects missing channels entirely', () => {
      const { channel, ...rest } = VALID_DEF
      const result = validateSubstrateDefinition(rest as unknown as SubstrateDefinition)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/channel/)
      }
    })

    it('all-zero-octaves channels are rejected', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        channel: {
          height: { ...VALID_DEF.channel.height, octaves: 0 },
          absorbency: { ...VALID_DEF.channel.absorbency, octaves: 0 },
          tooth: { ...VALID_DEF.channel.tooth, octaves: 0 },
          weave: { ...VALID_DEF.channel.weave, octaves: 0 },
        },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/octaves/)
      }
    })

    it('rejects channel config with octaves > 8', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        channel: {
          ...VALID_DEF.channel,
          height: { ...VALID_DEF.channel.height, octaves: 10 },
        },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/octaves/)
      }
    })

    it('rejects channel config with negative frequencyBase', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        channel: {
          ...VALID_DEF.channel,
          height: { ...VALID_DEF.channel.height, frequencyBase: -1 },
        },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/frequencyBase/)
      }
    })

    it('rejects channel config with persistence > 1', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        channel: {
          ...VALID_DEF.channel,
          height: { ...VALID_DEF.channel.height, persistence: 2 },
        },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/persistence/)
      }
    })

    it('rejects channel config with lacunarity < 1.5', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        channel: {
          ...VALID_DEF.channel,
          height: { ...VALID_DEF.channel.height, lacunarity: 1.0 },
        },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/lacunarity/)
      }
    })

    it('rejects channel config with contrast < 0', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        channel: {
          ...VALID_DEF.channel,
          height: { ...VALID_DEF.channel.height, contrast: -0.5 },
        },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/contrast/)
      }
    })

    it('rejects channel config with offset < -0.5', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        channel: {
          ...VALID_DEF.channel,
          height: { ...VALID_DEF.channel.height, offset: -1 },
        },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/offset/)
      }
    })

    it('rejects channel config with offset > 0.5', () => {
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        channel: {
          ...VALID_DEF.channel,
          height: { ...VALID_DEF.channel.height, offset: 1 },
        },
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/offset/)
      }
    })

    it('rejects missing individual channel config', () => {
      const { height, ...restChannels } = VALID_DEF.channel
      const result = validateSubstrateDefinition({
        ...VALID_DEF,
        channel: restChannels as SubstrateDefinition['channel'],
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toMatch(/channel/)
      }
    })
  })

  describe('top-level rejects', () => {
    it('rejects null', () => {
      const result = validateSubstrateDefinition(null)
      expect(result.ok).toBe(false)
    })

    it('rejects non-object', () => {
      const result = validateSubstrateDefinition('not-an-object')
      expect(result.ok).toBe(false)
    })
  })
})
