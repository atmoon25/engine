import { describe, it, expect } from 'vitest'
import { evaluateDynamics } from '../../src/stroke/dynamics.js'
import { strokeId, layerId } from '../../src/types/ids.js'
import type { LockedStrokeConfig } from '../../src/types/stroke.js'
import type { BrushDynamicsCurve } from '../../src/types/brush.js'

const base = (curves?: readonly BrushDynamicsCurve[]): LockedStrokeConfig => ({
  strokeId: strokeId('S1'),
  brush: {
    id: 'b', name: 'b',
    stamp: { size: 20, opacity: 1 },
    path: { spacing: { base: 0.1, minDistance: 0 }, smoothing: { mode: 'none' } },
    shape: { kind: 'circle' },
    ...(curves ? { dynamics: { curves } } : {}),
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

describe('dynamics curves', () => {
  it('drives size from pressure via a curve', () => {
    const cfg = base([
      { source: 'pressure', target: 'size', points: [
        { input: 0, output: 0.2 },
        { input: 1, output: 1.5 },
      ] },
    ])
    const low = evaluateDynamics({
      config: cfg,
      point: { x: 0, y: 0, timestamp: 0, pressure: 0 },
      previous: null,
      rng: () => 0.5,
    })
    const high = evaluateDynamics({
      config: cfg,
      point: { x: 0, y: 0, timestamp: 0, pressure: 1 },
      previous: null,
      rng: () => 0.5,
    })
    expect(low.sizeFactor).toBeCloseTo(0.2, 3)
    expect(high.sizeFactor).toBeCloseTo(1.5, 3)
  })

  it('drives opacity independently of size', () => {
    const cfg = base([
      { source: 'pressure', target: 'opacity', points: [
        { input: 0, output: 0.1 },
        { input: 1, output: 1 },
      ] },
    ])
    const r = evaluateDynamics({
      config: cfg,
      point: { x: 0, y: 0, timestamp: 0, pressure: 0.5 },
      previous: null,
      rng: () => 0.5,
    })
    expect(r.opacityFactor).toBeCloseTo(0.55, 2)
    expect(r.sizeFactor).toBeCloseTo(1, 3) // size curve not provided → neutral
  })

  it('accepts a speed-driven curve with a non-null previous sample', () => {
    const cfg = base([
      { source: 'speed', target: 'size', points: [
        { input: 0, output: 1.5 },
        { input: 1, output: 0.5 },
      ] },
    ])
    const r = evaluateDynamics({
      config: cfg,
      point: { x: 10, y: 0, timestamp: 10, pressure: 0.5 },
      previous: { x: 0, y: 0, timestamp: 0, pressure: 0.5 },
      rng: () => 0.5,
    })
    // speed = 10px / 10ms = 1 px/ms → output clamps to 0.5
    expect(r.sizeFactor).toBeCloseTo(0.5, 3)
  })

  it('combines curve rotation additively with jitter rotation', () => {
    const cfg = base([
      { source: 'pressure', target: 'rotation', points: [
        { input: 0, output: 0 },
        { input: 1, output: 0.5 },
      ] },
    ])
    const r = evaluateDynamics({
      config: cfg,
      point: { x: 0, y: 0, timestamp: 0, pressure: 1 },
      previous: null,
      rng: () => 0.5,
    })
    expect(r.rotationOffset).toBeCloseTo(0.5, 3)
  })

  it('reads tiltX source and normalizes to -1..1', () => {
    const cfg = base([
      { source: 'tilt-x', target: 'size', points: [
        { input: -1, output: 0.5 },
        { input: 1, output: 1.5 },
      ] },
    ])
    const r = evaluateDynamics({
      config: cfg,
      point: { x: 0, y: 0, timestamp: 0, pressure: 0.5, tiltX: 45 },
      previous: null,
      rng: () => 0.5,
    })
    // tiltX 45deg → 0.5 on normalized axis → size = 1.25
    expect(r.sizeFactor).toBeCloseTo(1.25, 3)
  })

  it('produces a scatter offset along the segment normal', () => {
    const cfg = base([
      { source: 'pressure', target: 'scatter', points: [
        { input: 0, output: 0 },
        { input: 1, output: 0.4 },
      ] },
    ])
    const r = evaluateDynamics({
      config: cfg,
      point: { x: 0, y: 0, timestamp: 0, pressure: 1 },
      previous: null,
      rng: () => 0.5,
    })
    expect(r.scatterOffset).toBeCloseTo(0.4, 3)
  })
})
