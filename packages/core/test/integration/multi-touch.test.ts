import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { buildSample } from '../helpers/input-fixtures.js'
import type { NormalizedInputEvent } from '../../src/types/input.js'

const brush: BrushDefinition = {
  id: 'mt', name: 'mt',
  stamp: { size: 10, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

const begin = (pid: number, x: number, y: number, t: number, pt: 'touch' | 'pen' = 'touch'): NormalizedInputEvent => ({
  kind: 'begin',
  sample: buildSample({ pointerId: pid, pointerType: pt, phase: 'begin', x, y, timestamp: t }),
})

const move = (pid: number, x: number, y: number, t: number, pt: 'touch' | 'pen' = 'touch'): NormalizedInputEvent => ({
  kind: 'move',
  samples: [buildSample({ pointerId: pid, pointerType: pt, phase: 'move', x, y, timestamp: t })],
})

const end = (pid: number, x: number, y: number, t: number, pt: 'touch' | 'pen' = 'touch'): NormalizedInputEvent => ({
  kind: 'end',
  sample: buildSample({ pointerId: pid, pointerType: pt, phase: 'end', x, y, timestamp: t }),
})

const makeEngine = () => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer, performance: { forcedTier: 'high' } })
  engine.registerBrush(brush)
  engine.createDocument({
    id: documentId('d'), name: 'd', size: { width: 200, height: 200 }, background: 'transparent',
  })
  const layer = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!layer.ok) throw new Error('layer')
  return { engine, renderer, layerId: layer.value.layerId }
}

describe('engine multi-pointer semantics', () => {
  it('accepts rapid alternation between two pointer ids', () => {
    const { engine, layerId } = makeEngine()
    const a = engine.beginStroke(
      { brushId: 'mt', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId },
      begin(10, 1, 1, 0),
    )
    const b = engine.beginStroke(
      { brushId: 'mt', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId },
      begin(20, 50, 50, 0),
    )
    expect(a.ok && b.ok).toBe(true)
    if (!a.ok || !b.ok) return
    for (let i = 0; i < 100; i++) {
      expect(engine.appendInput(a.value.strokeId, move(10, 1 + i, 1, i + 1)).ok).toBe(true)
      expect(engine.appendInput(b.value.strokeId, move(20, 50 + i, 50, i + 1)).ok).toBe(true)
    }
    expect(engine.finalizeStroke(a.value.strokeId, end(10, 100, 1, 200)).ok).toBe(true)
    expect(engine.finalizeStroke(b.value.strokeId, end(20, 150, 50, 200)).ok).toBe(true)
  })

  it('handles an end event for a stroke that is not active by returning an error, not crashing', () => {
    const { engine, layerId } = makeEngine()
    const a = engine.beginStroke(
      { brushId: 'mt', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId },
      begin(10, 1, 1, 0),
    )
    if (!a.ok) throw new Error('begin failed')
    engine.finalizeStroke(a.value.strokeId, end(10, 1, 1, 10))
    // Second finalize on the same stroke id should be a missing_target error.
    const r = engine.finalizeStroke(a.value.strokeId, end(10, 1, 1, 20))
    expect(r.ok).toBe(false)
  })

  it('cancelling a stroke that was never begun returns a missing_target error', () => {
    const { engine } = makeEngine()
    // The StrokeId type is a brand — skip begin entirely and call cancel on a
    // fabricated id. The engine must not crash.
    const res = engine.cancelStroke('stroke-nope' as unknown as never)
    expect(res.ok).toBe(false)
  })

  it('append on unknown stroke id is rejected without affecting other strokes', () => {
    const { engine, layerId } = makeEngine()
    const a = engine.beginStroke(
      { brushId: 'mt', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId },
      begin(10, 1, 1, 0),
    )
    if (!a.ok) throw new Error('begin failed')
    const bad = engine.appendInput('stroke-nope' as unknown as never, move(10, 2, 2, 1))
    expect(bad.ok).toBe(false)
    // Good stroke still works.
    expect(engine.appendInput(a.value.strokeId, move(10, 2, 2, 2)).ok).toBe(true)
    engine.cancelStroke(a.value.strokeId)
  })
})
