import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { beginEvent, moveEvent, endEvent } from '../helpers/input-fixtures.js'

const brush: BrushDefinition = {
  id: 'diag', name: 'diag',
  stamp: { size: 10, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

describe('engine diagnostics integration', () => {
  it('exposes a DiagnosticsManager via getDiagnostics()', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    const d = engine.getDiagnostics()
    expect(d).toBeDefined()
    expect(d.isEnabled()).toBe(false)
  })

  it('records stroke latency when enabled', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({
      renderer, performance: { forcedTier: 'high' },
    })
    engine.registerBrush(brush)
    engine.createDocument({
      id: documentId('d'), name: 'd', size: { width: 100, height: 100 },
      background: 'transparent',
    })
    const layer = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!layer.ok) throw new Error('layer')
    const d = engine.getDiagnostics()
    d.setEnabled(true)

    // Latency compares event.timestamp against performance.now()-style clock;
    // use a real-clock-aligned base so the calculation stays in the sane range.
    const t0 = performance.now()
    const begin = engine.beginStroke(
      { brushId: 'diag', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layer.value.layerId },
      beginEvent(10, 10, t0),
    )
    if (!begin.ok) throw new Error(begin.error.message)
    engine.appendInput(begin.value.strokeId, moveEvent([{ x: 20, y: 20, t: t0 + 10 }]))
    engine.finalizeStroke(begin.value.strokeId, endEvent(20, 20, t0 + 20))

    expect(d.strokeLatency.stats().sampledStrokes).toBeGreaterThan(0)
  })

  it('does not record stroke latency while disabled', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({
      renderer, performance: { forcedTier: 'high' },
    })
    engine.registerBrush(brush)
    engine.createDocument({
      id: documentId('d'), name: 'd', size: { width: 100, height: 100 },
      background: 'transparent',
    })
    const layer = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!layer.ok) throw new Error('layer')

    const begin = engine.beginStroke(
      { brushId: 'diag', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layer.value.layerId },
      beginEvent(10, 10, 0),
    )
    if (!begin.ok) throw new Error(begin.error.message)
    engine.finalizeStroke(begin.value.strokeId, endEvent(20, 20, 20))

    // disabled by default → no samples recorded.
    expect(engine.getDiagnostics().strokeLatency.stats().sampledStrokes).toBe(0)
  })

  it('emits degradation event through diagnostics when performance trips', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({
      renderer,
      performance: { forcedTier: 'high', degradationFrameMs: 25 },
    })
    const d = engine.getDiagnostics()
    d.setEnabled(true)
    const events: unknown[] = []
    d.on('degradation', p => events.push(p))
    engine.getPerformanceManager().recordFrameTime(40)
    expect(events.length).toBe(1)
  })

  it('erase stroke started under degradation has textures disabled at lock', () => {
    // Erase strokes carry no `paint` and never reach the masked-
    // source CPU coverage path, so their brush.texture only feeds
    // the renderer-side stamp shader's GPU upload — which the
    // degradation tier rightly drops. Draw strokes whose brush
    // carries a coverage-affecting texture do NOT take this path:
    // their texture is part of the stroke's coverage shape and
    // tier gating preserves it (see `texture-gating.test.ts`).
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({
      renderer,
      performance: { forcedTier: 'high', degradationFrameMs: 20 },
    })
    const textured: BrushDefinition = {
      ...brush, id: 'textured',
      texture: { assetRef: 'any', kind: 'grain', mapping: 'per-stamp', scale: 1 },
    }
    engine.registerBrush(textured)
    engine.createDocument({
      id: documentId('d'), name: 'd', size: { width: 100, height: 100 },
      background: 'transparent',
    })
    const layer = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!layer.ok) throw new Error('layer')

    // Degrade.
    engine.getPerformanceManager().recordFrameTime(40)
    expect(engine.getPerformanceManager().isDegraded()).toBe(true)

    const begin = engine.beginStroke(
      { brushId: 'textured', toolMode: 'erase', layerId: layer.value.layerId },
      beginEvent(10, 10, 0),
    )
    if (!begin.ok) throw new Error(begin.error.message)
    const logged = renderer.getActiveConfigLog()
    // Last locked config should have no texture (degraded) even though the
    // brush carries one, because the engine passes the degraded features
    // through to lockStrokeConfig.
    const last = logged[logged.length - 1]!
    expect(last.config.brush.texture).toBeUndefined()
    engine.cancelStroke(begin.value.strokeId)
  })
})
