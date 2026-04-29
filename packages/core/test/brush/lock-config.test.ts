import { describe, it, expect } from 'vitest'
import { lockStrokeConfig } from '../../src/brush/lock-config.js'
import { layerId, strokeId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'

const brush: BrushDefinition = {
  id: 'b1',
  name: 'B',
  stamp: { size: 10, opacity: 1 },
  path: { spacing: { base: 0.1, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

describe('lockStrokeConfig', () => {
  it('produces a deterministic snapshot', () => {
    const r = lockStrokeConfig({
      brush,
      invocation: { brushId: 'b1', paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layerId('L1') },
      strokeId: strokeId('S1'),
      startedAt: 100,
    })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.targetLayerId).toBe('L1')
      expect(r.value.brush).not.toBe(brush)
      expect(r.value.brush.id).toBe('b1')
    }
  })

  it('rejects mismatched brush id', () => {
    const r = lockStrokeConfig({
      brush,
      invocation: { brushId: 'other', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layerId('L1') },
      strokeId: strokeId('S2'),
      startedAt: 100,
    })
    expect(r.ok).toBe(false)
  })

  it('defaults performanceTier to high when not supplied', () => {
    const r = lockStrokeConfig({
      brush,
      invocation: { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layerId('L1') },
      strokeId: strokeId('S3'),
      startedAt: 0,
    })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.performanceTier).toBe('high')
  })

  it('strips brush textures on the low tier for erase strokes (no masked-source coverage)', () => {
    // Erase strokes never reach the masked-source CPU coverage path
    // — their brush.texture only feeds the renderer-side stamp
    // shader's GPU upload, which low tier rightly drops. Draw
    // strokes with a textured brush keep the texture (it is part
    // of the stroke's coverage shape under the canonical
    // PaintSource model); see `texture-gating.test.ts`.
    const withTexture: BrushDefinition = {
      ...brush,
      texture: { kind: 'grain', mapping: 'per-stamp', scale: 1 },
      dynamics: { jitter: { size: 0.2 } },
    }
    const r = lockStrokeConfig({
      brush: withTexture,
      invocation: { brushId: 'b1', toolMode: 'erase', layerId: layerId('L1') },
      strokeId: strokeId('S4'),
      startedAt: 0,
      performanceTier: 'low',
    })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.brush.texture).toBeUndefined()
      expect(r.value.brush.dynamics?.jitter).toBeUndefined()
    }
  })

  it('raises spacing base to the tier minimum', () => {
    const tight: BrushDefinition = {
      ...brush,
      path: { ...brush.path, spacing: { base: 0.01, minDistance: 0 } },
    }
    const r = lockStrokeConfig({
      brush: tight,
      invocation: { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layerId('L1') },
      strokeId: strokeId('S5'),
      startedAt: 0,
      performanceTier: 'low',
    })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.brush.path.spacing.base).toBeGreaterThanOrEqual(0.08)
  })

  it('resolves draw strokes to a normal blend mode by default', () => {
    const r = lockStrokeConfig({
      brush,
      invocation: { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layerId('L1') },
      strokeId: strokeId('S6'),
      startedAt: 0,
    })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.resolvedBlendMode).toBe('normal')
  })

  it('forces destination-out for erase strokes regardless of brush hint', () => {
    const r = lockStrokeConfig({
      brush,
      invocation: { brushId: 'b1', toolMode: 'erase', layerId: layerId('L1') },
      strokeId: strokeId('S7'),
      startedAt: 0,
    })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.resolvedBlendMode).toBe('destination-out')
  })

  it('honors a brush composite.blendMode hint when toolMode is draw', () => {
    const eraserStyle: BrushDefinition = {
      ...brush,
      composite: { blendMode: 'destination-out' },
    }
    const r = lockStrokeConfig({
      brush: eraserStyle,
      invocation: { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layerId('L1') },
      strokeId: strokeId('S8'),
      startedAt: 0,
    })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.resolvedBlendMode).toBe('destination-out')
  })

  it('ignores invalid blend mode hints and falls back to normal', () => {
    const broken: BrushDefinition = {
      ...brush,
      composite: { blendMode: 'not-a-real-blend' },
    }
    const r = lockStrokeConfig({
      brush: broken,
      invocation: { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layerId('L1') },
      strokeId: strokeId('S9'),
      startedAt: 0,
    })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.resolvedBlendMode).toBe('normal')
  })
})
