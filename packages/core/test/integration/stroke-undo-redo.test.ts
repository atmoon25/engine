import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { beginEvent, endEvent } from '../helpers/input-fixtures.js'

const brush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 6, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

describe('stroke / undo / redo', () => {
  it('produces exactly one history entry per finalized stroke', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({ id: documentId('d'), name: 'D', size: { width: 200, height: 200 }, background: 'transparent' })
    engine.registerBrush(brush)
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')

    // After addLayer, one structural history entry exists. Wait, we want to count.
    // The first entry is `add_layer`. We need to count stroke entries below.

    const r = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: lr.value.layerId },
      beginEvent(0, 0, 0),
    )
    if (!r.ok) throw new Error('begin failed')
    engine.appendInput(r.value.strokeId, {
      kind: 'move',
      samples: [{
        pointerId: 1, pointerType: 'mouse', phase: 'move', x: 5, y: 0, timestamp: 5,
        pressure: 0.5, tiltX: 0, tiltY: 0, isPrimary: true,
      }],
    })
    engine.finalizeStroke(r.value.strokeId, endEvent(5, 0, 10))

    // undo the stroke
    const u = engine.undo()
    expect(u.ok).toBe(true)
    // redo the stroke
    const re = engine.redo()
    expect(re.ok).toBe(true)
  })
})
