import { describe, expect, it } from 'vitest'
import { SubstratePresetManager } from '../../src/surfaces/substrate-preset-manager.js'
import { SurfaceRegistry } from '../../src/surfaces/surface-registry.js'
import {
  SUBSTRATE_PRESET_IDS,
  SUBSTRATE_SMOOTH_DRAWING,
  SUBSTRATE_SKETCHBOOK,
  SUBSTRATE_HOTPRESS_WATERCOLOR,
  SUBSTRATE_COLDPRESS_WATERCOLOR,
  SUBSTRATE_ROUGH_WATERCOLOR,
  SUBSTRATE_FINE_CANVAS,
  SUBSTRATE_ILLUSTRATION_BOARD,
  type SubstratePresetId,
} from '../../src/types/substrate.js'
import type { SubstrateDefinition } from '../../src/types/substrate.js'

const createManager = () => {
  const registry = new SurfaceRegistry()
  const manager = new SubstratePresetManager(registry)
  return { registry, manager }
}

describe('SubstratePresetManager', () => {
  it('constructor accepts SurfaceRegistry', () => {
    const { manager } = createManager()
    expect(manager).toBeInstanceOf(SubstratePresetManager)
  })

  it('registerDefaultPresets() registers all 7 presets', () => {
    const { registry, manager } = createManager()
    manager.registerDefaultPresets()

    for (const id of SUBSTRATE_PRESET_IDS) {
      expect(registry.has(id)).toBe(true)
    }
    expect(registry.ids.size).toBe(7)
  })

  it('registerDefaultPresets() is idempotent (upsert semantics)', () => {
    const { registry, manager } = createManager()
    manager.registerDefaultPresets()
    manager.registerDefaultPresets()
    expect(registry.ids.size).toBe(7)
  })

  it('getPresetDefinition returns correct definition for each preset', () => {
    const { manager } = createManager()

    for (const id of SUBSTRATE_PRESET_IDS) {
      const def = manager.getPresetDefinition(id)
      expect(def).not.toBeNull()
      expect(def!.id).toBe(id)
      expect(typeof def!.name).toBe('string')
      expect(typeof def!.tileSize).toBe('number')
    }
  })

  it('getPresetDefinition returns null for unknown IDs', () => {
    const { manager } = createManager()
    expect(manager.getPresetDefinition('unknown-surface')).toBeNull()
    expect(manager.getPresetDefinition('')).toBeNull()
    expect(manager.getPresetDefinition('substrate-nonexistent')).toBeNull()
  })

  it('getPresetList returns 7 preset IDs', () => {
    const { manager } = createManager()
    const list = manager.getPresetList()
    expect(list.length).toBe(7)
    expect(list).toEqual(SUBSTRATE_PRESET_IDS)
  })

  it('isRegisteredPreset returns true for known presets', () => {
    const { manager } = createManager()
    for (const id of SUBSTRATE_PRESET_IDS) {
      expect(manager.isRegisteredPreset(id)).toBe(true)
    }
  })

  it('isRegisteredPreset returns false for unknown IDs', () => {
    const { manager } = createManager()
    expect(manager.isRegisteredPreset('not-a-preset')).toBe(false)
    expect(manager.isRegisteredPreset('')).toBe(false)
    expect(manager.isRegisteredPreset('substrate-unknown-material')).toBe(false)
  })
})

describe('SubstratePresetManager — registerPreset (custom)', () => {
  it('individual registerPreset() works for custom definitions', () => {
    const { registry, manager } = createManager()

    const customDef: SubstrateDefinition = {
      id: 'substrate-custom-test' as SubstratePresetId,
      name: 'Custom Test Surface',
      visual: {
        baseColor: [0.9, 0.85, 0.8] as const,
        heightStrength: 0.3,
        fiberScale: 2.0,
        fiberDirection: null,
        fiberStrength: 0.4,
        warmth: 0.6,
      },
      channel: {
        height: { octaves: 4, frequencyBase: 3.0, persistence: 0.5, lacunarity: 2.0, domainRotation: 0.5, contrast: 0.35, offset: 0 },
        absorbency: { octaves: 4, frequencyBase: 3.5, persistence: 0.5, lacunarity: 2.1, domainRotation: 0.6, contrast: 0.3, offset: 0 },
        tooth: { octaves: 4, frequencyBase: 3.0, persistence: 0.5, lacunarity: 2.0, domainRotation: 0.5, contrast: 0.35, offset: 0 },
        weave: { octaves: 3, frequencyBase: 2.0, persistence: 0.4, lacunarity: 1.9, domainRotation: 0.25, contrast: 0.2, offset: 0 },
      },
      tileSize: 1024,
      legacy: false,
    }

    manager.registerPreset(customDef)

    // Check it's in the surface registry
    expect(registry.has('substrate-custom-test')).toBe(true)
    expect(registry.get('substrate-custom-test')?.procedural).toBe(true)

    // But it won't be in the built-in preset map (only built-in presets are)
    expect(manager.getPresetDefinition('substrate-custom-test')).toBeNull()
    expect(manager.isRegisteredPreset('substrate-custom-test')).toBe(false)
  })

  it('registerPreset registers procedural surface with correct tile size', () => {
    const { registry, manager } = createManager()

    const customDef: SubstrateDefinition = {
      id: 'substrate-custom-size' as SubstratePresetId,
      name: 'Custom Size',
      visual: {
        baseColor: [0.9, 0.85, 0.8] as const,
        heightStrength: 0.3,
        fiberScale: 2.0,
        fiberDirection: null,
        fiberStrength: 0.4,
        warmth: 0.6,
      },
      channel: {
        height: { octaves: 3, frequencyBase: 4.0, persistence: 0.45, lacunarity: 2.0, domainRotation: 0.3, contrast: 0.3, offset: 0 },
        absorbency: { octaves: 3, frequencyBase: 4.0, persistence: 0.45, lacunarity: 2.0, domainRotation: 0.3, contrast: 0.3, offset: 0 },
        tooth: { octaves: 3, frequencyBase: 4.0, persistence: 0.45, lacunarity: 2.0, domainRotation: 0.3, contrast: 0.3, offset: 0 },
        weave: { octaves: 3, frequencyBase: 4.0, persistence: 0.45, lacunarity: 2.0, domainRotation: 0.3, contrast: 0.3, offset: 0 },
      },
      tileSize: 512,
      legacy: true,
    }

    manager.registerPreset(customDef)
    const info = registry.get('substrate-custom-size')
    expect(info).not.toBeNull()
    expect(info!.width).toBe(512)
    expect(info!.height).toBe(512)

    // Should be detected as legacy-height since all channels are identical
    expect(info!.encoding).toBe('legacy-height')
  })
})
