import { describe, it, expect } from 'vitest'
import { StampGenerator } from '../../src/stroke/stamp-generator.js'
import { strokeId, layerId } from '../../src/types/ids.js'
import type { LockedStrokeConfig } from '../../src/types/stroke.js'
import type { NormalizedInputSample } from '../../src/types/input.js'

const config = (): LockedStrokeConfig => ({
  strokeId: strokeId('S1'),
  brush: {
    id: 'b', name: 'b',
    stamp: { size: 10, opacity: 1 },
    path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
    shape: { kind: 'circle' },
  },
  invocation: { brushId: 'b', paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layerId('L') },
  resolvedPaint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
  resolvedToolMode: 'draw',
  targetLayerId: layerId('L'),
  startedAt: 0,
  performanceTier: 'high',
  resolvedBlendMode: 'normal',
  resolvedConstraint: { kind: 'none' },
})

const sample = (x: number, y: number, t: number): NormalizedInputSample => ({
  pointerId: 1, pointerType: 'mouse', phase: 'move',
  x, y, timestamp: t, pressure: 0.5, tiltX: 0, tiltY: 0, isPrimary: true,
})

describe('StampGenerator', () => {
  it('emits the first stamp on the first sample', () => {
    const gen = new StampGenerator(config(), () => 0.5)
    const out = gen.process([{ ...sample(0, 0, 0), phase: 'begin' }])
    expect(out.stamps).toHaveLength(1)
    expect(out.stamps[0]?.position).toEqual({ x: 0, y: 0 })
  })

  it('emits stamps at regular distance intervals', () => {
    const gen = new StampGenerator(config(), () => 0.5)
    gen.process([{ ...sample(0, 0, 0), phase: 'begin' }])
    const out = gen.process([
      sample(20, 0, 10),
    ])
    expect(out.stamps.length).toBeGreaterThanOrEqual(3)
    const xs = out.stamps.map(s => s.position.x)
    for (let i = 1; i < xs.length; i++) {
      expect(xs[i]! - xs[i - 1]!).toBeCloseTo(5, 3)
    }
  })

  it('skips zero-distance moves', () => {
    const gen = new StampGenerator(config(), () => 0.5)
    gen.process([{ ...sample(0, 0, 0), phase: 'begin' }])
    const out = gen.process([sample(0, 0, 5)])
    expect(out.stamps).toHaveLength(0)
  })
})
