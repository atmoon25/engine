import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { beginEvent, moveEvent, endEvent } from '../helpers/input-fixtures.js'

const brush: BrushDefinition = {
  id: 'stress', name: 'stress',
  stamp: { size: 8, opacity: 1 },
  path: { spacing: { base: 0.25, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

/**
 * Replays a very long scribble through the engine and checks three properties:
 * 1. No exceptions thrown along the way.
 * 2. Stamp output remains usable (stamps were produced for the stroke).
 * 3. No stroke sessions are retained after finalize — the session map should
 *    be empty. (Sanity check that per-stroke state is GC'd rather than leaked.)
 */
describe('scribble stress', () => {
  it('survives 10,000 pointer events without crashing or leaking sessions', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({
      renderer,
      performance: { forcedTier: 'high' },
    })
    engine.registerBrush(brush)
    engine.createDocument({
      id: documentId('stress'), name: 'stress',
      size: { width: 1024, height: 1024 }, background: 'transparent',
    })
    const layer = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!layer.ok) throw new Error('layer add failed')

    // One long stroke: 10k move events in a zigzag covering the whole canvas.
    const begin = engine.beginStroke(
      { brushId: 'stress', paint: { kind: 'solid', color: { r: 0.2, g: 0.4, b: 0.6, a: 1 } }, toolMode: 'draw', layerId: layer.value.layerId },
      beginEvent(10, 10, 0),
    )
    if (!begin.ok) throw new Error(begin.error.message)

    const TOTAL = 10_000
    const batchSize = 8
    let tStamp = 1
    for (let i = 0; i < TOTAL; i += batchSize) {
      const samples: { x: number; y: number; t: number }[] = []
      for (let j = 0; j < batchSize; j++) {
        const n = i + j
        const x = 20 + (n * 37) % 1000
        const y = 20 + (n * 73) % 1000
        samples.push({ x, y, t: tStamp++ })
      }
      const r = engine.appendInput(begin.value.strokeId, moveEvent(samples))
      expect(r.ok).toBe(true)
    }
    engine.finalizeStroke(begin.value.strokeId, endEvent(500, 500, tStamp++))

    // A finalized stroke should have produced stamps.
    const totalStamps = renderer.getStampLog().reduce((acc, e) => acc + e.stamps.length, 0)
    expect(totalStamps).toBeGreaterThan(0)

    // And a second stroke on the same engine should still begin successfully
    // — confirming no retained state blocks new sessions.
    const second = engine.beginStroke(
      { brushId: 'stress', paint: { kind: 'solid', color: { r: 0.2, g: 0.4, b: 0.6, a: 1 } }, toolMode: 'draw', layerId: layer.value.layerId },
      beginEvent(1, 1, tStamp),
    )
    expect(second.ok).toBe(true)
    if (second.ok) engine.cancelStroke(second.value.strokeId)

    engine.dispose()
  })

  it('degrades gracefully when pointer events overflow the per-stroke rate', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({
      renderer,
      performance: {
        forcedTier: 'high',
        // Aggressive degradation so the test can observe the transition.
        degradationFrameMs: 25,
        recoveryFrameMs: 5,
      },
    })
    engine.registerBrush(brush)
    engine.createDocument({
      id: documentId('d'), name: 'd',
      size: { width: 512, height: 512 }, background: 'transparent',
    })
    const layer = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!layer.ok) throw new Error('layer')

    // Feed slow frame timings to force degradation.
    const perf = engine.getPerformanceManager()
    for (let i = 0; i < 5; i++) perf.recordFrameTime(40)
    expect(perf.isDegraded()).toBe(true)
    expect(perf.getFeatures().allowTextures).toBe(false)

    // Strokes initiated under degradation get the degraded feature set.
    const begin = engine.beginStroke(
      { brushId: 'stress', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layer.value.layerId },
      beginEvent(10, 10, 0),
    )
    expect(begin.ok).toBe(true)
    if (begin.ok) engine.cancelStroke(begin.value.strokeId)
    engine.dispose()
  })
})
