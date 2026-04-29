import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import type { FxStrokeEvent } from '../../src/fx/types.js'
import { beginEvent, moveEvent, endEvent } from '../helpers/input-fixtures.js'

const brush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 10, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

const waitForMicrotask = (): Promise<void> =>
  new Promise(resolve => queueMicrotask(() => resolve()))

describe('fx manager <-> engine integration', () => {
  it('emits begin/move/end fx events for a stroke', async () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({
      renderer,
      performance: { forcedTier: 'high' },
    })
    engine.registerBrush(brush)
    engine.createDocument({
      id: documentId('d1'), name: 'D', size: { width: 200, height: 200 },
      background: 'transparent',
    })
    const layer = engine.addLayer({ kind: 'paint_raster', name: 'L1' })
    if (!layer.ok) throw new Error('layer')

    const events: FxStrokeEvent[] = []
    engine.getFxManager().register({
      id: 'collector',
      onStrokeEvent: e => { events.push(e) },
    })

    const begin = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layer.value.layerId },
      beginEvent(10, 10, 0),
    )
    if (!begin.ok) throw new Error('begin')
    engine.appendInput(begin.value.strokeId, moveEvent([{ x: 30, y: 10, t: 10 }]))
    engine.finalizeStroke(begin.value.strokeId, endEvent(30, 10, 20))

    // Events are deferred — wait for microtasks to drain.
    await waitForMicrotask()
    await waitForMicrotask()

    const kinds = events.map(e => e.kind)
    expect(kinds).toContain('begin')
    expect(kinds).toContain('move')
    expect(kinds).toContain('end')
    // All events carry the stroke color.
    for (const e of events) expect(e.color.r).toBe(1)
  })

  it('fx events do NOT block the paint pipeline — paint ops return synchronously', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({
      renderer,
      performance: { forcedTier: 'high' },
    })
    engine.registerBrush(brush)
    engine.createDocument({
      id: documentId('d1'), name: 'D', size: { width: 200, height: 200 },
      background: 'transparent',
    })
    const layer = engine.addLayer({ kind: 'paint_raster', name: 'L1' })
    if (!layer.ok) throw new Error('layer')

    // Register a hook that would throw if called synchronously on the paint path.
    let hookInvokedDuringPaint = false
    let paintDone = false
    engine.getFxManager().register({
      id: 'slow',
      onStrokeEvent: () => {
        if (!paintDone) hookInvokedDuringPaint = true
      },
    })

    const begin = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layer.value.layerId },
      beginEvent(10, 10, 0),
    )
    if (!begin.ok) throw new Error('begin')
    engine.appendInput(begin.value.strokeId, moveEvent([{ x: 30, y: 10, t: 10 }]))
    engine.finalizeStroke(begin.value.strokeId, endEvent(30, 10, 20))
    paintDone = true

    expect(hookInvokedDuringPaint).toBe(false)
  })

  it('engine works fine with zero fx hooks registered (no overhead)', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer, performance: { forcedTier: 'high' } })
    engine.registerBrush(brush)
    engine.createDocument({
      id: documentId('d1'), name: 'D', size: { width: 200, height: 200 },
      background: 'transparent',
    })
    const layer = engine.addLayer({ kind: 'paint_raster', name: 'L1' })
    if (!layer.ok) throw new Error('layer')

    const begin = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layer.value.layerId },
      beginEvent(10, 10, 0),
    )
    expect(begin.ok).toBe(true)
    if (!begin.ok) return
    expect(engine.appendInput(begin.value.strokeId, moveEvent([{ x: 30, y: 10, t: 10 }])).ok).toBe(true)
    expect(engine.finalizeStroke(begin.value.strokeId, endEvent(30, 10, 20)).ok).toBe(true)
    expect(engine.getFxManager().list()).toHaveLength(0)
  })

  it('fx manager is disposed when the engine is disposed', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    const fx = engine.getFxManager()
    fx.register({ id: 'a' })
    engine.dispose()
    expect(fx.list()).toHaveLength(0)
  })

  it('disabled fx manager does not dispatch events (but paint still works)', async () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer, performance: { forcedTier: 'high' } })
    engine.registerBrush(brush)
    engine.createDocument({
      id: documentId('d1'), name: 'D', size: { width: 200, height: 200 }, background: 'transparent',
    })
    const layer = engine.addLayer({ kind: 'paint_raster', name: 'L1' })
    if (!layer.ok) throw new Error('layer')

    const fx = engine.getFxManager()
    const seen: FxStrokeEvent[] = []
    fx.register({ id: 'h', onStrokeEvent: e => { seen.push(e) } })
    fx.setEnabled(false)

    const begin = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: layer.value.layerId },
      beginEvent(10, 10, 0),
    )
    if (!begin.ok) throw new Error('begin')
    engine.finalizeStroke(begin.value.strokeId, endEvent(30, 10, 20))
    await new Promise(r => queueMicrotask(() => r(undefined)))
    expect(seen).toHaveLength(0)
  })
})
