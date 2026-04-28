import { describe, it, expect } from 'vitest'
import { dynamicSpacingMultiplier, nextStampDistance, shouldEmitStamp } from '../../src/stroke/spacing.js'
import { strokeId, layerId } from '../../src/types/ids.js'
import type { LockedStrokeConfig } from '../../src/types/stroke.js'

const config = (): LockedStrokeConfig => ({
  strokeId: strokeId('S1'),
  brush: {
    id: 'b', name: 'b',
    stamp: { size: 20, opacity: 1 },
    path: { spacing: { base: 0.1, minDistance: 0.5 }, smoothing: { mode: 'none' } },
    shape: { kind: 'circle' },
  },
  invocation: { brushId: 'b', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layerId('L') },
  resolvedPaint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
  resolvedToolMode: 'draw',
  targetLayerId: layerId('L'),
  startedAt: 0,
  performanceTier: 'high',
  resolvedBlendMode: 'normal',
  resolvedConstraint: { kind: 'none' },
})

describe('spacing', () => {
  it('returns size * spacing factor', () => {
    expect(nextStampDistance(config())).toBeCloseTo(2.0, 6)
  })

  it('respects min distance', () => {
    const c = config()
    const tiny: LockedStrokeConfig = { ...c, brush: { ...c.brush, stamp: { size: 1, opacity: 1 }, path: { spacing: { base: 0.01, minDistance: 0.5 }, smoothing: { mode: 'none' } } } }
    expect(nextStampDistance(tiny)).toBe(0.5)
  })

  it('shouldEmitStamp gates by threshold', () => {
    expect(shouldEmitStamp(1, 2)).toBe(false)
    expect(shouldEmitStamp(2, 2)).toBe(true)
    expect(shouldEmitStamp(3, 2)).toBe(true)
  })

  it('dynamic spacing is a no-op when disabled', () => {
    const c = config()
    expect(dynamicSpacingMultiplier(c, 0.01)).toBe(1)
    expect(dynamicSpacingMultiplier(c, 10)).toBe(1)
  })

  it('dynamic spacing tightens with speed when enabled', () => {
    const c = config()
    const withDynamic: LockedStrokeConfig = {
      ...c,
      brush: {
        ...c.brush,
        path: {
          ...c.brush.path,
          spacing: { ...c.brush.path.spacing, dynamic: { enabled: true, minFactor: 0.5 } },
        },
      },
    }
    const idle = dynamicSpacingMultiplier(withDynamic, 0.05)
    const mid = dynamicSpacingMultiplier(withDynamic, 0.55)
    const quick = dynamicSpacingMultiplier(withDynamic, 2)
    expect(idle).toBeCloseTo(1, 3)
    expect(mid).toBeLessThan(idle)
    expect(mid).toBeGreaterThan(quick)
    expect(quick).toBeCloseTo(0.5, 3)
  })
})
