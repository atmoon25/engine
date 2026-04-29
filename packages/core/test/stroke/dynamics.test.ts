import { describe, it, expect } from 'vitest'
import { evaluateDynamics } from '../../src/stroke/dynamics.js'
import { strokeId, layerId } from '../../src/types/ids.js'
import type { LockedStrokeConfig } from '../../src/types/stroke.js'

const baseConfig = (): LockedStrokeConfig => ({
  strokeId: strokeId('S1'),
  brush: {
    id: 'b', name: 'b',
    stamp: { size: 20, opacity: 1 },
    path: { spacing: { base: 0.1, minDistance: 0 }, smoothing: { mode: 'none' } },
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

describe('evaluateDynamics', () => {
  it('returns identity factors with no dynamics configured', () => {
    const r = evaluateDynamics({
      config: baseConfig(),
      point: { x: 0, y: 0, timestamp: 0, pressure: 1 },
      previous: null,
      rng: () => 0.5,
    })
    expect(r.sizeFactor).toBeCloseTo(1, 6)
    expect(r.opacityFactor).toBeCloseTo(1, 6)
    expect(r.rotationOffset).toBe(0)
  })

  it('applies pressure influence on size', () => {
    const c = baseConfig()
    const cfg: LockedStrokeConfig = {
      ...c,
      brush: { ...c.brush, dynamics: { pressure: { sizeInfluence: 1, opacityInfluence: 1 } } },
    }
    const r = evaluateDynamics({
      config: cfg,
      point: { x: 0, y: 0, timestamp: 0, pressure: 0 },
      previous: null,
      rng: () => 0.5,
    })
    expect(r.sizeFactor).toBeCloseTo(0.01, 4)
    expect(r.opacityFactor).toBeCloseTo(0, 4)
  })

  it('clamps factors to safe ranges', () => {
    const c = baseConfig()
    const cfg: LockedStrokeConfig = {
      ...c,
      brush: { ...c.brush, dynamics: { jitter: { size: 5, opacity: 5 } } },
    }
    const r = evaluateDynamics({
      config: cfg,
      point: { x: 0, y: 0, timestamp: 0, pressure: 1 },
      previous: null,
      rng: () => 1,
    })
    expect(r.sizeFactor).toBeLessThanOrEqual(4)
    expect(r.opacityFactor).toBeLessThanOrEqual(1)
  })
})
