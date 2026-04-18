import { describe, it, expect } from 'vitest'
import {
  builtInBrushPresets,
  pencilPreset, markerPreset, crayonPreset, watercolorPreset, eraserPreset,
} from '../../src/brush/presets.js'
import { validateBrushDefinition } from '../../src/brush/validate.js'

describe('builtInBrushPresets', () => {
  it('exports five distinct presets', () => {
    expect(builtInBrushPresets).toHaveLength(5)
    const ids = builtInBrushPresets.map(p => p.id)
    expect(new Set(ids).size).toBe(5)
  })

  it('every preset passes validation', () => {
    for (const preset of builtInBrushPresets) {
      const result = validateBrushDefinition(preset)
      expect(result.ok, `preset ${preset.id} failed validation`).toBe(true)
    }
  })

  it('includes the kid-friendly default lineup by name', () => {
    const names = builtInBrushPresets.map(p => p.name).sort()
    expect(names).toEqual(['Crayon', 'Eraser', 'Marker', 'Pencil', 'Watercolor'])
  })

  it('eraser preset declares a destination-out blend mode', () => {
    expect(eraserPreset.composite?.blendMode).toBe('destination-out')
  })

  it('pencil is pressure-sensitive with a small base size', () => {
    expect(pencilPreset.dynamics?.pressure?.sizeInfluence).toBeGreaterThan(0)
    expect(pencilPreset.stamp.size).toBeLessThan(markerPreset.stamp.size)
  })

  it('marker is opaque with stable width', () => {
    expect(markerPreset.stamp.opacity).toBe(1)
    expect(markerPreset.path.spacing.base).toBeGreaterThan(0)
  })

  it('crayon has texture and scatter jitter for a broken edge', () => {
    expect(crayonPreset.texture?.kind).toBeDefined()
    expect(crayonPreset.dynamics?.jitter?.position).toBeGreaterThan(0)
  })

  it('watercolor has wide spacing and a watercolor material family', () => {
    expect(watercolorPreset.path.spacing.base).toBeGreaterThan(markerPreset.path.spacing.base)
    expect(watercolorPreset.material?.family).toBe('watercolor')
    expect(watercolorPreset.composite?.strokeOpacity).toBeLessThan(1)
  })
})
