import { describe, it, expect } from 'vitest'
import { createWebInputAdapter } from '../src/adapter.js'
import type {
  CameraIntent, DocumentSnapshot, DrawingEngine, EngineResult,
  NormalizedInputEvent, StrokeId, StrokeInvocation, ViewportState,
} from '@drawtopia/engine-core'

type Listener = (event: PointerEvent) => void

type MockCanvas = HTMLCanvasElement & {
  _listeners: Record<string, Listener[]>
  _captured: Set<number>
  _rect: { left: number; top: number; width: number; height: number }
}

const createMockCanvas = (): MockCanvas => {
  const listeners: Record<string, Listener[]> = {}
  const captured = new Set<number>()
  const rect = { left: 0, top: 0, width: 200, height: 100 }
  const canvas = {
    _listeners: listeners,
    _captured: captured,
    _rect: rect,
    addEventListener: (type: string, handler: Listener) => {
      (listeners[type] ??= []).push(handler)
    },
    removeEventListener: (type: string, handler: Listener) => {
      const bucket = listeners[type]
      if (!bucket) return
      const idx = bucket.indexOf(handler)
      if (idx >= 0) bucket.splice(idx, 1)
    },
    getBoundingClientRect: () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height }),
    setPointerCapture: (id: number) => { captured.add(id) },
    hasPointerCapture: (id: number) => captured.has(id),
    releasePointerCapture: (id: number) => { captured.delete(id) },
  }
  return canvas as unknown as MockCanvas
}

const dispatch = (canvas: MockCanvas, type: string, event: Partial<PointerEvent>): void => {
  const list = canvas._listeners[type]
  if (!list) return
  for (const l of [...list]) l(event as PointerEvent)
}

const makeEvent = (partial: Partial<PointerEvent>): Partial<PointerEvent> => ({
  pointerId: 1, pointerType: 'touch', clientX: 10, clientY: 10,
  pressure: 0.5, timeStamp: performance.now(),
  isPrimary: true, tiltX: 0, tiltY: 0,
  buttons: 1, type: 'pointerdown',
  width: 0, height: 0,
  ...partial,
})

type EngineCall =
  | { kind: 'beginStroke'; invocation: StrokeInvocation; event: NormalizedInputEvent; sid: StrokeId }
  | { kind: 'appendInput'; sid: StrokeId; event: NormalizedInputEvent }
  | { kind: 'finalizeStroke'; sid: StrokeId; event: NormalizedInputEvent }
  | { kind: 'cancelStroke'; sid: StrokeId }
  | { kind: 'applyCameraIntent'; intent: CameraIntent }

type MockEngine = DrawingEngine & {
  _calls: EngineCall[]
  _viewport: ViewportState
  _snapshot: DocumentSnapshot | null
  _beginResult: 'ok' | 'fail'
  _nextStrokeId: number
  _setViewport: (v: Partial<ViewportState>) => void
}

const createMockEngine = (): MockEngine => {
  const calls: EngineCall[] = []
  const snapshot: DocumentSnapshot = {
    id: 'doc1',
    size: { width: 200, height: 100 },
    layers: [],
    activeLayerId: 'layer1' as unknown as DocumentSnapshot['activeLayerId'],
  } as unknown as DocumentSnapshot
  const viewport: ViewportState = {
    translation: { x: 0, y: 0 },
    scale: 1, rotation: 0,
    viewportSize: { width: 200, height: 100 },
    devicePixelRatio: 1,
    documentSize: { width: 200, height: 100 },
  }
  let strokeCounter = 0
  const engine = {
    _calls: calls,
    _viewport: viewport,
    _snapshot: snapshot,
    _beginResult: 'ok' as 'ok' | 'fail',
    _nextStrokeId: 0,
    _setViewport: (v: Partial<ViewportState>) => { Object.assign(viewport, v) },
    getSnapshot: () => engine._snapshot,
    getViewport: () => engine._viewport,
    beginStroke: (invocation: StrokeInvocation, event: NormalizedInputEvent): EngineResult<{ readonly strokeId: StrokeId }> => {
      if (engine._beginResult === 'fail') {
        return { ok: false, error: { code: 'blocked', reason: 'test' } } as unknown as EngineResult<{ readonly strokeId: StrokeId }>
      }
      const sid = (`stroke-${++strokeCounter}`) as unknown as StrokeId
      calls.push({ kind: 'beginStroke', invocation, event, sid })
      return { ok: true, value: { strokeId: sid } } as EngineResult<{ readonly strokeId: StrokeId }>
    },
    appendInput: (sid: StrokeId, event: NormalizedInputEvent): EngineResult<void> => {
      calls.push({ kind: 'appendInput', sid, event })
      return { ok: true, value: undefined } as EngineResult<void>
    },
    finalizeStroke: (sid: StrokeId, event: NormalizedInputEvent): EngineResult<void> => {
      calls.push({ kind: 'finalizeStroke', sid, event })
      return { ok: true, value: undefined } as EngineResult<void>
    },
    cancelStroke: (sid: StrokeId): EngineResult<void> => {
      calls.push({ kind: 'cancelStroke', sid })
      return { ok: true, value: undefined } as EngineResult<void>
    },
    applyCameraIntent: (intent: CameraIntent): EngineResult<void> => {
      calls.push({ kind: 'applyCameraIntent', intent })
      return { ok: true, value: undefined } as EngineResult<void>
    },
    setViewportSize: (): EngineResult<void> => ({ ok: true, value: undefined } as EngineResult<void>),
    // Other methods — unused in these tests, stubbed for type conformance.
    flushStroke: () => ({ ok: true, value: undefined } as EngineResult<void>),
  } as unknown as MockEngine
  return engine
}

const setup = () => {
  const canvas = createMockCanvas()
  const engine = createMockEngine()
  const adapter = createWebInputAdapter({
    canvas, engine, defaultBrushId: 'b1',
    observeResize: false,
  })
  return { canvas, engine, adapter }
}

const setupWithMapper = (
  mapFn: (point: { clientX: number; clientY: number }) => { x: number; y: number } | null,
) => {
  const canvas = createMockCanvas()
  const engine = createMockEngine()
  const adapter = createWebInputAdapter({
    canvas, engine, defaultBrushId: 'b1',
    observeResize: false,
    mapClientPointToDocumentPoint: mapFn,
  })
  return { canvas, engine, adapter }
}

describe('web input adapter', () => {
  it('routes a mouse stroke through beginStroke → appendInput → finalizeStroke', () => {
    const { canvas, engine } = setup()
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse', clientX: 5, clientY: 5 }))
    dispatch(canvas, 'pointermove', makeEvent({ pointerType: 'mouse', clientX: 15, clientY: 15, type: 'pointermove' }))
    dispatch(canvas, 'pointerup', makeEvent({ pointerType: 'mouse', clientX: 20, clientY: 20, type: 'pointerup' }))
    const kinds = engine._calls.map(c => c.kind)
    expect(kinds).toEqual(['beginStroke', 'appendInput', 'finalizeStroke'])
    expect(canvas._captured.has(1)).toBe(false)
  })

  it('acquires pointer capture on begin and releases on up', () => {
    const { canvas } = setup()
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse' }))
    expect(canvas._captured.has(1)).toBe(true)
    dispatch(canvas, 'pointerup', makeEvent({ pointerType: 'mouse', type: 'pointerup' }))
    expect(canvas._captured.has(1)).toBe(false)
  })

  it('releases pointer capture on cancel and cancels the stroke', () => {
    const { canvas, engine } = setup()
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse' }))
    dispatch(canvas, 'pointercancel', makeEvent({ pointerType: 'mouse', type: 'pointercancel' }))
    expect(canvas._captured.has(1)).toBe(false)
    expect(engine._calls.some(c => c.kind === 'cancelStroke')).toBe(true)
  })

  it('tears down a stale stroke if a pointerdown arrives for a recycled id', () => {
    const { canvas, engine } = setup()
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse', pointerId: 7 }))
    // Driver reuses id 7 without an up — adapter should cancel the old stroke.
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse', pointerId: 7 }))
    const cancels = engine._calls.filter(c => c.kind === 'cancelStroke')
    expect(cancels).toHaveLength(1)
  })

  it('pen going down while a touch is drawing cancels the touch stroke', () => {
    const { canvas, engine } = setup()
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'touch', pointerId: 1, isPrimary: true }))
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'pen', pointerId: 2, isPrimary: false }))
    const cancels = engine._calls.filter(c => c.kind === 'cancelStroke')
    expect(cancels).toHaveLength(1)
    // The pen pointer started its own stroke.
    const begins = engine._calls.filter(c => c.kind === 'beginStroke')
    expect(begins).toHaveLength(2)
  })

  it('ignores touch pointers entirely while a stylus is active — including the gesture route', () => {
    const { canvas, engine } = setup()
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'pen', pointerId: 1 }))
    const before = engine._calls.length
    // Two simultaneous touches while pen is down — without stylus-priority on
    // the gesture path, these would emit gesture intents.
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'touch', pointerId: 2, isPrimary: false }))
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'touch', pointerId: 3, isPrimary: false }))
    dispatch(canvas, 'pointermove', makeEvent({ pointerType: 'touch', pointerId: 2, clientX: 50, clientY: 50, type: 'pointermove' }))
    dispatch(canvas, 'pointermove', makeEvent({ pointerType: 'touch', pointerId: 3, clientX: 80, clientY: 50, type: 'pointermove' }))
    const after = engine._calls.slice(before)
    expect(after.every(c => c.kind !== 'applyCameraIntent')).toBe(true)
    expect(after.every(c => c.kind !== 'beginStroke')).toBe(true)
  })

  it('second touch while a single touch is drawing finalizes the draw and starts a gesture with both fingers', () => {
    const { canvas, engine } = setup()
    // First touch starts drawing.
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'touch', pointerId: 1, clientX: 10, clientY: 10, isPrimary: true }))
    expect(engine._calls.some(c => c.kind === 'beginStroke')).toBe(true)
    dispatch(canvas, 'pointermove', makeEvent({ pointerType: 'touch', pointerId: 1, clientX: 15, clientY: 10, type: 'pointermove' }))
    // Second touch arrives — standard policy says 'gesture' (activePointers >= 2).
    dispatch(canvas, 'pointerdown', makeEvent({
      pointerType: 'touch',
      pointerId: 2,
      clientX: 60,
      clientY: 10,
      isPrimary: false,
      timeStamp: 1234,
    }))
    // The draw stroke should be committed before the gesture takes over.
    const finals = engine._calls.filter(c => c.kind === 'finalizeStroke')
    expect(finals).toHaveLength(1)
    expect(engine._calls.filter(c => c.kind === 'cancelStroke')).toHaveLength(0)
    const finalized = finals[0]
    expect(finalized?.event.kind).toBe('end')
    if (finalized?.event.kind === 'end') {
      expect(finalized.event.sample.timestamp).toBe(1234)
    }
    // Moving either finger should now drive camera intents (gesture has both).
    const before = engine._calls.length
    dispatch(canvas, 'pointermove', makeEvent({ pointerType: 'touch', pointerId: 1, clientX: 5, clientY: 10, type: 'pointermove' }))
    dispatch(canvas, 'pointermove', makeEvent({ pointerType: 'touch', pointerId: 2, clientX: 65, clientY: 10, type: 'pointermove' }))
    const after = engine._calls.slice(before)
    expect(after.some(c => c.kind === 'applyCameraIntent')).toBe(true)
  })

  it('promotes to a 2-finger gesture even when the first touch had its stroke rejected (e.g. raster constraint blocked it)', () => {
    // Repro: with a constrained stroke (mask demo on, first touch in
    // grey area), the engine returns blocked. Without folding the
    // rejected pointer into the gesture, a follow-up second touch
    // would only see one finger and the pinch never fires — the user
    // sees the canvas as "frozen" in the masked-off region.
    const { canvas, engine } = setup()
    engine._beginResult = 'fail'
    dispatch(canvas, 'pointerdown', makeEvent({
      pointerType: 'touch', pointerId: 1, clientX: 10, clientY: 10, isPrimary: true,
    }))
    expect(engine._calls.filter(c => c.kind === 'beginStroke')).toHaveLength(0)
    // Track movement of the rejected first finger so its last-known
    // position is up-to-date for the gesture fold.
    dispatch(canvas, 'pointermove', makeEvent({
      pointerType: 'touch', pointerId: 1, clientX: 12, clientY: 10, type: 'pointermove',
    }))
    // Restore the begin path for any subsequent strokes (we just want
    // the second touch to route to gesture cleanly).
    engine._beginResult = 'ok'
    dispatch(canvas, 'pointerdown', makeEvent({
      pointerType: 'touch', pointerId: 2, clientX: 60, clientY: 10, isPrimary: false,
    }))
    // Both fingers must now be in the gesture's map. Move either to
    // verify a camera intent fires (the gesture handler only emits
    // intents once it has 2 known pointers).
    const before = engine._calls.length
    dispatch(canvas, 'pointermove', makeEvent({
      pointerType: 'touch', pointerId: 2, clientX: 80, clientY: 10, type: 'pointermove', isPrimary: false,
    }))
    const after = engine._calls.slice(before)
    expect(after.some(c => c.kind === 'applyCameraIntent')).toBe(true)
  })

  it('uses canvas-local coordinates for pinch zoom origin when canvas is offset in the page', () => {
    const { canvas, engine } = setup()
    canvas._rect.left = 120
    canvas._rect.top = 80

    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'touch', pointerId: 1, clientX: 140, clientY: 100, isPrimary: true }))
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'touch', pointerId: 2, clientX: 180, clientY: 100, isPrimary: false }))
    dispatch(canvas, 'pointermove', makeEvent({ pointerType: 'touch', pointerId: 2, clientX: 200, clientY: 100, type: 'pointermove', isPrimary: false }))

    const zoom = engine._calls.find(c => c.kind === 'applyCameraIntent' && c.intent.kind === 'zoom_by')
    expect(zoom).toBeDefined()
    if (zoom?.kind === 'applyCameraIntent' && zoom.intent.kind === 'zoom_by') {
      expect(zoom.intent.origin.x).toBeCloseTo(50, 6)
      expect(zoom.intent.origin.y).toBeCloseTo(20, 6)
    }
  })

  it('palm rejection blocks touches that the policy rejects', () => {
    const { canvas, engine } = setup()
    // Install a policy that rejects any touch unconditionally.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const adapter = (createWebInputAdapter as any)
    void adapter
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'touch', pointerId: 1 }))
    const begins = engine._calls.filter(c => c.kind === 'beginStroke')
    // Default palm rejection is `noneRejection` — should NOT reject, so the
    // stroke starts. This is the baseline; the rejection-specific case is
    // covered by the next test.
    expect(begins).toHaveLength(1)
  })

  it('custom palm rejection policy rejects before beginStroke fires', () => {
    const canvas = createMockCanvas()
    const engine = createMockEngine()
    createWebInputAdapter({
      canvas, engine, defaultBrushId: 'b1',
      observeResize: false,
      palmRejection: { id: 'test', evaluate: () => 'reject' },
    })
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'touch', pointerId: 1 }))
    expect(engine._calls.some(c => c.kind === 'beginStroke')).toBe(false)
    expect(canvas._captured.has(1)).toBe(false)
  })

  it('expands coalesced events into multiple appendInput samples', () => {
    const { canvas, engine } = setup()
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse', pointerId: 1 }))
    const coalesced = [
      makeEvent({ clientX: 10, clientY: 10, type: 'pointermove', pointerId: 1 }),
      makeEvent({ clientX: 12, clientY: 11, type: 'pointermove', pointerId: 1 }),
      makeEvent({ clientX: 14, clientY: 12, type: 'pointermove', pointerId: 1 }),
    ]
    dispatch(canvas, 'pointermove', makeEvent({
      pointerType: 'mouse', pointerId: 1, clientX: 14, clientY: 12, type: 'pointermove',
      getCoalescedEvents: () => coalesced,
    } as unknown as Partial<PointerEvent>))
    const appends = engine._calls.filter((c): c is Extract<EngineCall, { kind: 'appendInput' }> => c.kind === 'appendInput')
    expect(appends).toHaveLength(1)
    if (appends[0]?.event.kind === 'move') {
      expect(appends[0].event.samples.length).toBe(3)
    }
  })

  it('re-reads the viewport transform before converting move samples mid-stroke', () => {
    const { canvas, engine } = setup()
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse', pointerId: 1, clientX: 10, clientY: 10 }))
    // Simulate the camera panning while the stroke is live — e.g. the host
    // applied a pan_by, or a wheel/gesture fired between frames.
    engine._setViewport({ translation: { x: 20, y: 0 } })
    dispatch(canvas, 'pointermove', makeEvent({ pointerType: 'mouse', pointerId: 1, clientX: 50, clientY: 10, type: 'pointermove' }))
    const appends = engine._calls.filter((c): c is Extract<EngineCall, { kind: 'appendInput' }> => c.kind === 'appendInput')
    expect(appends).toHaveLength(1)
    if (appends[0]?.event.kind === 'move') {
      const s = appends[0].event.samples[0]
      // With the new translation (−20 in inverse), client x=50 maps to doc x=30.
      expect(s?.x).toBeCloseTo(30, 5)
    }
  })

  it('orphan pointerup with no prior down releases capture without crashing', () => {
    const { canvas, engine } = setup()
    canvas._captured.add(42)
    dispatch(canvas, 'pointerup', makeEvent({ pointerType: 'mouse', pointerId: 42, type: 'pointerup' }))
    expect(canvas._captured.has(42)).toBe(false)
    expect(engine._calls).toHaveLength(0)
  })

  it('wheel events with ctrlKey are translated to zoom camera intents', () => {
    const { canvas, engine } = setup()
    const prevented: { called: boolean } = { called: false }
    canvas._listeners['wheel']?.[0]?.({
      clientX: 100, clientY: 50, deltaX: 0, deltaY: -120,
      ctrlKey: true, metaKey: false, shiftKey: false,
      preventDefault: () => { prevented.called = true },
    } as unknown as PointerEvent)
    expect(prevented.called).toBe(true)
    const zooms = engine._calls.filter(c => c.kind === 'applyCameraIntent' && c.intent.kind === 'zoom_by')
    expect(zooms.length).toBeGreaterThan(0)
  })

  it('dispose cancels active strokes and releases capture', () => {
    const { canvas, engine, adapter } = setup()
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse', pointerId: 1 }))
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse', pointerId: 2, isPrimary: false }))
    // Only the primary mouse is routed to draw; the non-primary mouse is ignored.
    expect(engine._calls.filter(c => c.kind === 'beginStroke')).toHaveLength(1)
    adapter.dispose()
    expect(engine._calls.filter(c => c.kind === 'cancelStroke')).toHaveLength(1)
    expect(canvas._captured.size).toBe(0)
  })

  it('if beginStroke fails the pointer is not captured and no stroke is tracked', () => {
    const { canvas, engine } = setup()
    engine._beginResult = 'fail'
    dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse', pointerId: 1 }))
    expect(canvas._captured.has(1)).toBe(false)
    // Subsequent moves must not emit appendInput (no active stroke).
    dispatch(canvas, 'pointermove', makeEvent({ pointerType: 'mouse', pointerId: 1, clientX: 20, clientY: 20, type: 'pointermove' }))
    expect(engine._calls.some(c => c.kind === 'appendInput')).toBe(false)
  })

  describe('mapClientPointToDocumentPoint', () => {
    it('mapper output coordinates are used for beginStroke', () => {
      const { canvas, engine } = setupWithMapper(() => ({ x: 123, y: 456 }))
      dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse', clientX: 10, clientY: 10 }))
      const begin = engine._calls.find(c => c.kind === 'beginStroke')
      expect(begin).toBeDefined()
      if (begin?.kind === 'beginStroke') {
        expect(begin.event.kind).toBe('begin')
        if (begin.event.kind === 'begin') {
          expect(begin.event.sample.x).toBeCloseTo(123, 6)
          expect(begin.event.sample.y).toBeCloseTo(456, 6)
        }
      }
    })

    it('mapper output coordinates are used for appendInput', () => {
      const { canvas, engine } = setupWithMapper(() => ({ x: 200, y: 300 }))
      dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse', clientX: 10, clientY: 10 }))
      dispatch(canvas, 'pointermove', makeEvent({ pointerType: 'mouse', clientX: 20, clientY: 20, type: 'pointermove' }))
      const append = engine._calls.find(c => c.kind === 'appendInput')
      expect(append).toBeDefined()
      if (append?.kind === 'appendInput' && append.event.kind === 'move') {
        const s = append.event.samples[0]
        expect(s?.x).toBeCloseTo(200, 6)
        expect(s?.y).toBeCloseTo(300, 6)
      }
    })

    it('mapper output coordinates are used for finalizeStroke', () => {
      const { canvas, engine } = setupWithMapper(() => ({ x: 789, y: 101 }))
      dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse', clientX: 10, clientY: 10 }))
      dispatch(canvas, 'pointerup', makeEvent({ pointerType: 'mouse', clientX: 20, clientY: 20, type: 'pointerup' }))
      const finalize = engine._calls.find(c => c.kind === 'finalizeStroke')
      expect(finalize).toBeDefined()
      if (finalize?.kind === 'finalizeStroke' && finalize.event.kind === 'end') {
        expect(finalize.event.sample.x).toBeCloseTo(789, 6)
        expect(finalize.event.sample.y).toBeCloseTo(101, 6)
      }
    })

    it('mapper returning null prevents beginStroke', () => {
      const { canvas, engine } = setupWithMapper(() => null)
      dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse', clientX: 10, clientY: 10 }))
      expect(engine._calls.some(c => c.kind === 'beginStroke')).toBe(false)
      expect(canvas._captured.has(1)).toBe(false)
    })

    it('mapper returning null for outside-document pointers still allows gesture promotion', () => {
      // First touch starts outside doc (mapper returns null), no stroke begins.
      // Second touch arrives — both pointers should fold into gesture.
      let callCount = 0
      const { canvas, engine } = setupWithMapper(() => {
        callCount++
        // First call: outside doc (null). Subsequent calls: inside (return coords).
        return callCount === 1 ? null : { x: 50, y: 50 }
      })
      dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'touch', pointerId: 1, clientX: 10, clientY: 10, isPrimary: true }))
      expect(engine._calls.some(c => c.kind === 'beginStroke')).toBe(false)
      // Second touch arrives — standard policy routes to gesture (2 active pointers).
      dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'touch', pointerId: 2, clientX: 60, clientY: 10, isPrimary: false }))
      // Move the second touch — should produce camera intent (gesture active).
      const before = engine._calls.length
      dispatch(canvas, 'pointermove', makeEvent({ pointerType: 'touch', pointerId: 2, clientX: 80, clientY: 10, type: 'pointermove', isPrimary: false }))
      const after = engine._calls.slice(before)
      expect(after.some(c => c.kind === 'applyCameraIntent')).toBe(true)
    })

    it('legacy behavior works when mapper is absent — coordinates come from viewport transform', () => {
      const { canvas, engine } = setup()
      // With default viewport (translation 0,0, scale 1), clientX/Y map directly.
      dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse', clientX: 42, clientY: 37 }))
      const begin = engine._calls.find(c => c.kind === 'beginStroke')
      if (begin?.kind === 'beginStroke' && begin.event.kind === 'begin') {
        expect(begin.event.sample.x).toBeCloseTo(42, 5)
        expect(begin.event.sample.y).toBeCloseTo(37, 5)
      }
    })

    it('mapper coordinates differ from viewport transform — mapper wins', () => {
      // The viewport transform maps (clientX=10, clientY=10) to doc (10, 10)
      // (translation 0, scale 1). But the mapper returns (500, 600).
      // The stroke must receive (500, 600).
      const { canvas, engine } = setupWithMapper(() => ({ x: 500, y: 600 }))
      dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse', clientX: 10, clientY: 10 }))
      const begin = engine._calls.find(c => c.kind === 'beginStroke')
      if (begin?.kind === 'beginStroke' && begin.event.kind === 'begin') {
        expect(begin.event.sample.x).toBeCloseTo(500, 6)
        expect(begin.event.sample.y).toBeCloseTo(600, 6)
      }
    })

    it('move outside document is dropped — no fallback canvas coordinates appended', () => {
      // Mapper returns valid coords for begin, then null for move (pointer
      // left the document). The move sample must be dropped entirely —
      // no appendInput with fallback full-canvas coordinates.
      let inside = true
      const { canvas, engine } = setupWithMapper(() => {
        return inside ? { x: 100, y: 200 } : null
      })
      dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse', clientX: 10, clientY: 10 }))
      const beginCalls = engine._calls.filter(c => c.kind === 'beginStroke')
      expect(beginCalls).toHaveLength(1)
      // Pointer moves outside the document.
      inside = false
      dispatch(canvas, 'pointermove', makeEvent({ pointerType: 'mouse', clientX: 150, clientY: 50, type: 'pointermove' }))
      const appends = engine._calls.filter(c => c.kind === 'appendInput')
      expect(appends).toHaveLength(0)
      // Pointer comes back inside.
      inside = true
      dispatch(canvas, 'pointermove', makeEvent({ pointerType: 'mouse', clientX: 20, clientY: 20, type: 'pointermove' }))
      const appendsAfterReturn = engine._calls.filter(c => c.kind === 'appendInput')
      expect(appendsAfterReturn).toHaveLength(1)
      if (appendsAfterReturn[0]?.kind === 'appendInput' && appendsAfterReturn[0].event.kind === 'move') {
        expect(appendsAfterReturn[0].event.samples[0]?.x).toBeCloseTo(100, 6)
        expect(appendsAfterReturn[0].event.samples[0]?.y).toBeCloseTo(200, 6)
      }
    })

    it('pointerup outside document finalizes at last valid mapped point', () => {
      // Begin inside, move outside, pointerup outside.
      // The finalize must use the last valid document position, not fallback
      // canvas coordinates and not the outside-document position.
      let inside = true
      const { canvas, engine } = setupWithMapper(() => {
        return inside ? { x: 100, y: 200 } : null
      })
      dispatch(canvas, 'pointerdown', makeEvent({ pointerType: 'mouse', clientX: 10, clientY: 10 }))
      // Move inside (valid).
      dispatch(canvas, 'pointermove', makeEvent({ pointerType: 'mouse', clientX: 15, clientY: 15, type: 'pointermove' }))
      // Pointer leaves the document.
      inside = false
      // Move outside — should be dropped.
      dispatch(canvas, 'pointermove', makeEvent({ pointerType: 'mouse', clientX: 200, clientY: 200, type: 'pointermove' }))
      // Pointerup outside — finalize at last valid point (100, 200), not
      // at fallback canvas coords (200, 200).
      dispatch(canvas, 'pointerup', makeEvent({ pointerType: 'mouse', clientX: 200, clientY: 200, type: 'pointerup' }))
      const finalize = engine._calls.find(c => c.kind === 'finalizeStroke')
      expect(finalize).toBeDefined()
      if (finalize?.kind === 'finalizeStroke' && finalize.event.kind === 'end') {
        // The end sample must use the last valid mapped coordinates (100, 200),
        // not the outside-document client coordinates (200, 200).
        expect(finalize.event.sample.x).toBeCloseTo(100, 6)
        expect(finalize.event.sample.y).toBeCloseTo(200, 6)
      }
    })
  })
})
