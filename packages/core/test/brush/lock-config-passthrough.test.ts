import { describe, it, expect } from 'vitest'
import { lockStrokeConfig } from '../../src/brush/lock-config.js'
import { layerId, strokeId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'

const baseBrush: BrushDefinition = {
  id: 'b1', name: 'B',
  stamp: { size: 10, opacity: 1 },
  path: { spacing: { base: 0.1, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

describe('phase 6 — lock config passthrough + isolation', () => {
  it('preserves material policy from BrushDefinition into LockedStrokeConfig', () => {
    const withMaterial: BrushDefinition = {
      ...baseBrush,
      material: { family: 'watercolor', params: { wetness: 0.5 } },
    }
    const r = lockStrokeConfig({
      brush: withMaterial,
      invocation: { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layerId('L') },
      strokeId: strokeId('S-mat'),
      startedAt: 0,
    })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.brush.material?.family).toBe('watercolor')
      expect(r.value.brush.material?.params).toEqual({ wetness: 0.5 })
    }
  })

  it('preserves effects policies from BrushDefinition into LockedStrokeConfig', () => {
    const withEffects: BrushDefinition = {
      ...baseBrush,
      effects: { policies: [{ kind: 'sparkle', params: { density: 3 } }] },
    }
    const r = lockStrokeConfig({
      brush: withEffects,
      invocation: { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layerId('L') },
      strokeId: strokeId('S-fx'),
      startedAt: 0,
    })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.brush.effects?.policies[0]?.kind).toBe('sparkle')
    }
  })

  it('preserves asset-ref on shape and texture at the high tier', () => {
    // Custom shape + custom texture exercise the masked-source CPU
    // coverage path; rolling mapping would fail the path's
    // unsupported-feature check, so we use 'document' mapping and
    // verify the locked config still carries both asset refs verbatim.
    const withAssets: BrushDefinition = {
      ...baseBrush,
      shape: { kind: 'circle', assetRef: 'shape-asset' },
      texture: { kind: 'grain', mapping: 'document', assetRef: 'tex-asset' },
    }
    const r = lockStrokeConfig({
      brush: withAssets,
      invocation: { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layerId('L') },
      strokeId: strokeId('S-assets'),
      startedAt: 0,
      performanceTier: 'high',
    })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.brush.shape.assetRef).toBe('shape-asset')
      expect(r.value.brush.texture?.assetRef).toBe('tex-asset')
    }
  })

  it('deep-clones the brush so later mutations to the source do not leak in', () => {
    const source: BrushDefinition = {
      ...baseBrush,
      composite: { strokeOpacity: 0.7 },
    }
    const r = lockStrokeConfig({
      brush: source,
      invocation: { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layerId('L') },
      strokeId: strokeId('S-iso'),
      startedAt: 0,
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    // Mutate the source composite config — the lock must not observe this.
    ;(source.composite as { strokeOpacity: number }).strokeOpacity = 0.1
    expect(r.value.brush.composite?.strokeOpacity).toBe(0.7)
  })

  it('resolved paint snapshots the invocation paint at lock time', () => {
    const color = { r: 0.1, g: 0.2, b: 0.3, a: 0.4 }
    const r = lockStrokeConfig({
      brush: baseBrush,
      invocation: { brushId: 'b1', paint: { kind: 'solid', color }, toolMode: 'draw', layerId: layerId('L') },
      strokeId: strokeId('S-color'),
      startedAt: 0,
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    color.r = 0.9
    expect(r.value.resolvedPaint?.kind).toBe('solid')
    expect((r.value.resolvedPaint as { kind: 'solid'; color: { r: number } }).color.r).toBe(0.1)
  })
})
