import { describe, it, expect } from 'vitest'
import {
  EngineStateMachine, ALLOWED_TRANSITIONS, OPS_LEGAL_FROM_STATE,
} from '../../src/engine/state-machine.js'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { beginEvent, endEvent } from '../helpers/input-fixtures.js'

const brush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 10, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

const makeEngine = () => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer })
  engine.registerBrush(brush)
  return { engine, renderer }
}

const openDoc = (engine: ReturnType<typeof makeEngine>['engine']) => {
  engine.createDocument({
    id: documentId('d'), name: 'D',
    size: { width: 100, height: 100 }, background: 'transparent',
  })
  const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!lr.ok) throw new Error('addLayer failed')
  engine.setActiveLayer(lr.value.layerId)
  return lr.value.layerId
}

describe('EngineStateMachine — transition invariants', () => {
  it('starts in uninitialized and transitions to booted on boot', () => {
    const sm = new EngineStateMachine()
    expect(sm.getState()).toBe('uninitialized')
    const r = sm.transition('boot')
    expect(r.ok).toBe(true)
    expect(sm.getState()).toBe('booted')
  })

  it('rejects transitions that are not allowed from the current state', () => {
    const sm = new EngineStateMachine()
    // Can't open a document before boot.
    const r = sm.transition('open_document')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_state')
    expect(sm.getState()).toBe('uninitialized')
  })

  it('walks the canonical lifecycle: boot → open_document → document_ready → begin_stroke → finalize_stroke → close_document → dispose', () => {
    const sm = new EngineStateMachine()
    expect(sm.transition('boot').ok).toBe(true)
    expect(sm.getState()).toBe('booted')
    expect(sm.transition('open_document').ok).toBe(true)
    expect(sm.getState()).toBe('document_open')
    expect(sm.transition('document_ready').ok).toBe(true)
    expect(sm.getState()).toBe('ready')
    expect(sm.transition('begin_stroke').ok).toBe(true)
    expect(sm.getState()).toBe('live_stroke')
    expect(sm.transition('finalize_stroke').ok).toBe(true)
    expect(sm.getState()).toBe('ready')
    expect(sm.transition('close_document').ok).toBe(true)
    expect(sm.getState()).toBe('booted')
    expect(sm.transition('dispose').ok).toBe(true)
    expect(sm.getState()).toBe('closed')
  })

  it('cancel_stroke returns to ready (mirrors finalize_stroke)', () => {
    const sm = new EngineStateMachine()
    sm.transition('boot'); sm.transition('open_document'); sm.transition('document_ready')
    sm.transition('begin_stroke')
    expect(sm.transition('cancel_stroke').ok).toBe(true)
    expect(sm.getState()).toBe('ready')
  })

  it('rejects begin_stroke from booted (no document)', () => {
    const sm = new EngineStateMachine()
    sm.transition('boot')
    const r = sm.transition('begin_stroke')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_state')
  })

  it('rejects finalize_stroke from ready (no stroke active)', () => {
    const sm = new EngineStateMachine()
    sm.transition('boot'); sm.transition('open_document'); sm.transition('document_ready')
    const r = sm.transition('finalize_stroke')
    expect(r.ok).toBe(false)
  })

  it('rejects any transition after dispose (terminal state)', () => {
    const sm = new EngineStateMachine()
    sm.transition('boot'); sm.transition('dispose')
    expect(sm.getState()).toBe('closed')
    expect(sm.transition('boot').ok).toBe(false)
    expect(sm.transition('open_document').ok).toBe(false)
  })

  it('canTransition reports without mutating state', () => {
    const sm = new EngineStateMachine()
    expect(sm.canTransition('boot')).toBe(true)
    expect(sm.canTransition('open_document')).toBe(false)
    expect(sm.getState()).toBe('uninitialized')
  })

  it('onChange emits (prev, next, transition) on every successful transition', () => {
    const sm = new EngineStateMachine()
    const log: string[] = []
    sm.onChange((next, prev, t) => log.push(`${prev}->${next}(${t})`))
    sm.transition('boot')
    sm.transition('open_document')
    expect(log).toEqual(['uninitialized->booted(boot)', 'booted->document_open(open_document)'])
  })

  it('failed transitions do NOT invoke change listeners', () => {
    const sm = new EngineStateMachine()
    const log: string[] = []
    sm.onChange(() => log.push('x'))
    sm.transition('open_document') // invalid from uninitialized
    expect(log).toEqual([])
  })
})

describe('EngineStateMachine — assertOpAllowed', () => {
  it('blocks createDocument from ready', () => {
    const sm = new EngineStateMachine()
    sm.transition('boot'); sm.transition('open_document'); sm.transition('document_ready')
    const r = sm.assertOpAllowed('createDocument')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_state')
  })

  it('allows addLayer only in document_open and ready', () => {
    const sm = new EngineStateMachine()
    expect(sm.assertOpAllowed('addLayer').ok).toBe(false) // uninitialized
    sm.transition('boot')
    expect(sm.assertOpAllowed('addLayer').ok).toBe(false) // booted
    sm.transition('open_document')
    expect(sm.assertOpAllowed('addLayer').ok).toBe(true) // document_open
    sm.transition('document_ready')
    expect(sm.assertOpAllowed('addLayer').ok).toBe(true) // ready
    sm.transition('begin_stroke')
    expect(sm.assertOpAllowed('addLayer').ok).toBe(false) // live_stroke
  })

  it('permits multi-pointer beginStroke from live_stroke', () => {
    const sm = new EngineStateMachine()
    sm.transition('boot'); sm.transition('open_document'); sm.transition('document_ready')
    sm.transition('begin_stroke')
    // beginStroke is listed as legal from live_stroke so concurrent strokes start.
    expect(sm.assertOpAllowed('beginStroke').ok).toBe(true)
  })

  it('forbids undo/redo from live_stroke', () => {
    const sm = new EngineStateMachine()
    sm.transition('boot'); sm.transition('open_document'); sm.transition('document_ready')
    sm.transition('begin_stroke')
    expect(sm.assertOpAllowed('undo').ok).toBe(false)
    expect(sm.assertOpAllowed('redo').ok).toBe(false)
  })
})

describe('engine wires state machine across lifecycle', () => {
  it('exposes state via getEngineState(), starts booted', () => {
    const { engine } = makeEngine()
    expect(engine.getEngineState()).toBe('booted')
  })

  it('createDocument takes engine booted → ready', () => {
    const { engine } = makeEngine()
    openDoc(engine)
    expect(engine.getEngineState()).toBe('ready')
  })

  it('beginStroke → live_stroke; finalize → ready', () => {
    const { engine } = makeEngine()
    const layerId = openDoc(engine)
    const r = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId },
      beginEvent(0, 0, 0),
    )
    expect(r.ok).toBe(true)
    expect(engine.getEngineState()).toBe('live_stroke')
    if (!r.ok) return
    engine.finalizeStroke(r.value.strokeId, endEvent(0, 0, 10))
    expect(engine.getEngineState()).toBe('ready')
  })

  it('cancelStroke returns engine to ready', () => {
    const { engine } = makeEngine()
    const layerId = openDoc(engine)
    const r = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId },
      beginEvent(0, 0, 0),
    )
    if (!r.ok) throw new Error('begin')
    engine.cancelStroke(r.value.strokeId)
    expect(engine.getEngineState()).toBe('ready')
  })

  it('multi-pointer: state stays live_stroke until last stroke finalizes', () => {
    const { engine } = makeEngine()
    const layerId = openDoc(engine)
    const a = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId },
      beginEvent(0, 0, 0),
    )
    const b = engine.beginStroke(
      { brushId: 'b1', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId },
      { kind: 'begin', sample: {
        pointerId: 2, pointerType: 'touch', phase: 'begin', x: 5, y: 5,
        timestamp: 0, pressure: 0.5, tiltX: 0, tiltY: 0, isPrimary: false,
      } },
    )
    if (!a.ok || !b.ok) throw new Error('begin')
    expect(engine.getEngineState()).toBe('live_stroke')
    engine.finalizeStroke(a.value.strokeId, endEvent(0, 0, 10))
    // Still live because b is active.
    expect(engine.getEngineState()).toBe('live_stroke')
    engine.finalizeStroke(b.value.strokeId, endEvent(5, 5, 20))
    expect(engine.getEngineState()).toBe('ready')
  })

  it('closeDocument returns engine to booted', () => {
    const { engine } = makeEngine()
    openDoc(engine)
    expect(engine.getEngineState()).toBe('ready')
    engine.closeDocument()
    expect(engine.getEngineState()).toBe('booted')
  })

  it('dispose transitions engine to closed', () => {
    const { engine } = makeEngine()
    openDoc(engine)
    engine.dispose()
    expect(engine.getEngineState()).toBe('closed')
  })

  it('rejects double-createDocument with invalid_state (state-machine gate)', () => {
    const { engine } = makeEngine()
    openDoc(engine)
    const r = engine.createDocument({
      id: documentId('d2'), name: 'D2',
      size: { width: 10, height: 10 }, background: 'transparent',
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_state')
  })

  it('emits state_changed events', () => {
    const { engine } = makeEngine()
    const log: unknown[] = []
    engine.on('state_changed', p => log.push(p))
    openDoc(engine)
    // booted → document_open → ready across createDocument.
    const transitions = log.map(p => (p as { transition: string }).transition)
    expect(transitions).toContain('open_document')
    expect(transitions).toContain('document_ready')
  })
})

describe('state-machine ops/transitions tables are internally consistent', () => {
  it('every state in OPS_LEGAL_FROM_STATE appears as a valid "to" target of some transition (or is uninitialized)', () => {
    for (const state of Object.keys(OPS_LEGAL_FROM_STATE)) {
      if (state === 'uninitialized') continue
      const reachable = Object.values(ALLOWED_TRANSITIONS).some(pairs =>
        pairs.some(([, to]) => to === state),
      )
      expect(reachable, `state '${state}' must be reachable via some transition`).toBe(true)
    }
  })

  it('uninitialized and closed have no legal ops', () => {
    expect(OPS_LEGAL_FROM_STATE.uninitialized.size).toBe(0)
    expect(OPS_LEGAL_FROM_STATE.closed.size).toBe(0)
  })

  it('live_stroke permits appendInput/finalizeStroke/cancelStroke but NOT addLayer', () => {
    const legal = OPS_LEGAL_FROM_STATE.live_stroke
    expect(legal.has('appendInput')).toBe(true)
    expect(legal.has('finalizeStroke')).toBe(true)
    expect(legal.has('cancelStroke')).toBe(true)
    expect(legal.has('addLayer')).toBe(false)
    expect(legal.has('undo')).toBe(false)
  })
})
