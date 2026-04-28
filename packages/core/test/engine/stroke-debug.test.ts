import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import type { StrokeDebugEvent } from '../../src/types/engine.js'
import { beginEvent, moveEvent, endEvent } from '../helpers/input-fixtures.js'

const brush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 10, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

describe('stroke_debug event', () => {
  it('emits processed points and stamp positions during a stroke', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({
      renderer,
      performance: { forcedTier: 'high' },
    })
    engine.registerBrush(brush)
    engine.createDocument({
      id: documentId('d1'), name: 'D', size: { width: 200, height: 200 }, background: 'transparent',
    })
    const layer = engine.addLayer({ kind: 'paint_raster', name: 'L1' })
    if (!layer.ok) throw new Error('layer')

    const events: StrokeDebugEvent[] = []
    engine.on('stroke_debug', payload => { events.push(payload as StrokeDebugEvent) })

    const begin = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layer.value.layerId },
      beginEvent(10, 10, 0),
    )
    if (!begin.ok) throw new Error(begin.error.message)

    engine.appendInput(begin.value.strokeId, moveEvent([
      { x: 30, y: 10, t: 10 },
    ]))
    engine.finalizeStroke(begin.value.strokeId, endEvent(30, 10, 20))

    expect(events.length).toBeGreaterThan(0)
    const totalPoints = events.reduce((acc, e) => acc + e.processedPoints.length, 0)
    const totalStamps = events.reduce((acc, e) => acc + e.stamps.length, 0)
    expect(totalPoints).toBeGreaterThan(0)
    expect(totalStamps).toBeGreaterThan(0)
    // All debug events should belong to the same stroke.
    expect(new Set(events.map(e => e.strokeId)).size).toBe(1)
  })
})
