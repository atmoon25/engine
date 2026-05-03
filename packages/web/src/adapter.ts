import type {
  CameraIntent, ColorRGBA, DrawingEngine, LayerId, NormalizedInputEvent,
  PaintSource, PaintSourceStrokeSamplingSpace,
  PointerType, RasterConstraint, StrokeId, ToolMode,
} from '@drawtopia/engine-core'
import { CoordinateMapper } from './normalize/coordinates.js'
import {
  normalizeBeginEvent, normalizeCancelEvent, normalizeEndEvent, normalizeMoveEvent,
} from './normalize/pointer-event.js'
import { computeContactRadius } from './normalize/contact-radius.js'
import { RAFBatcher } from './batching/raf-batcher.js'
import {
  type TouchRoutingPolicy, standardPolicy,
} from './policy/touch-routing.js'
import {
  type PalmRejectionPolicy, noneRejection,
} from './policy/palm-rejection.js'
import { TwoFingerGesture } from './gestures/two-finger-gesture.js'
import { WheelGesture } from './gestures/wheel-gesture.js'
import { capturePointer, releasePointer } from './pointer-capture.js'
import { CanvasResizeObserver } from './resize/observer.js'

export type WebInputAdapterOptions = {
  readonly canvas: HTMLCanvasElement
  readonly engine: DrawingEngine
  readonly defaultBrushId: string
  /**
   * Selected palette color for plain solid-color draw strokes. The
   * adapter wraps the returned color into a `{ kind: 'solid', color }`
   * PaintSource — PaintSource is the canonical visible-paint model.
   * Hosts that drive paint exclusively through {@link getPaintSource}
   * can omit this getter.
   */
  readonly getStrokeColor?: () => ColorRGBA
  readonly getToolMode?: () => ToolMode
  readonly getActiveLayerId?: () => LayerId | null
  /** Optional per-stroke brush override — called on beginStroke. */
  readonly getBrushId?: () => string
  /**
   * Optional per-stroke PaintSource. When the getter returns a
   * non-null value, the stroke is started with that PaintSource
   * directly. When the getter returns null / undefined or is omitted
   * the adapter falls back to wrapping {@link getStrokeColor} into a
   * solid PaintSource. Erase strokes never carry paint regardless.
   */
  readonly getPaintSource?: () => PaintSource | null | undefined
  /**
   * Optional sampling space for the PaintSource stroke. Defaults to
   * `'document'`. Ignored when the resolved paint is solid.
   */
  readonly getPaintSamplingSpace?: () => PaintSourceStrokeSamplingSpace | undefined
  /**
   * Optional per-stroke raster constraint. When the getter returns a
   * non-`none` constraint, it's attached to the stroke invocation so the
   * engine clips committed pixels at composite time.
   */
  readonly getStrokeConstraint?: () => RasterConstraint | undefined
  /**
   * Optional callback fired when `engine.beginStroke` rejects an attempt
   * (e.g. constraint blocked the start, layer locked, no active layer).
   * Useful so hosts can surface the reason to the user — without this,
   * a blocked stroke is silently dropped on the floor.
   */
  readonly onStrokeRejected?: (info: {
    readonly code: string
    readonly message: string
  }) => void
  readonly touchRouting?: TouchRoutingPolicy
  readonly palmRejection?: PalmRejectionPolicy
  readonly observeResize?: boolean
  /**
   * Optional document-bounds mapper. Converts client coordinates to document
   * coordinates, or returns null for points outside the document. When provided:
   * - pointerdown outside document → no stroke starts (pointer stays tracked
   *   for gesture promotion)
   * - pointerdown inside document → stroke starts with mapped coordinates
   * - pointermove inside document → append mapped coordinates
   * - pointermove outside document → sample is dropped, not appended
   * - pointerup outside document → finalize at last valid mapped point
   * No fallback full-canvas coordinates are ever injected when this returns
   * null. Legacy behavior (no mapper) preserves full-canvas drawing.
   */
  readonly mapClientPointToDocumentPoint?: (
    point: { clientX: number; clientY: number },
  ) => { x: number; y: number } | null
}

export type WebInputAdapter = {
  dispose(): void
  setTouchRoutingPolicy(p: TouchRoutingPolicy): void
  setPalmRejectionPolicy(p: PalmRejectionPolicy): void
  invalidateLayout(): void
}

export const createWebInputAdapter = (options: WebInputAdapterOptions): WebInputAdapter => {
  const { canvas, engine, defaultBrushId } = options
  let touchPolicy = options.touchRouting ?? standardPolicy()
  let palmPolicy = options.palmRejection ?? noneRejection()
  const mapper = options.mapClientPointToDocumentPoint
    ? new DocumentBoundsCoordinateMapper(canvas, options.mapClientPointToDocumentPoint)
    : new CoordinateMapper(canvas)

  // Defensive: drawing requires the browser to NOT pan/zoom on the canvas.
  // Most hosts set `touch-action: none` in CSS; we set it inline only when the
  // computed value is the browser default ('auto') so we never override host
  // intent. The original inline value is restored on dispose.
  const view = canvas.ownerDocument?.defaultView ?? (typeof window !== 'undefined' ? window : null)
  let originalTouchAction: string | null = null
  if (view) {
    try {
      if (view.getComputedStyle(canvas).touchAction === 'auto') {
        originalTouchAction = canvas.style.touchAction
        canvas.style.touchAction = 'none'
      }
    } catch { /* getComputedStyle can throw in detached/locked-down contexts */ }
  }

  // Active strokes are keyed by browser pointer id.
  const activeStrokes = new Map<number, StrokeId>()
  const activePointers = new Map<number, PointerType>()
  // Last-known client position per pointer. Used when promoting an in-flight
  // touch draw into a gesture: we need a last position to seed the gesture.
  const lastClient = new Map<number, { x: number; y: number }>()
  let stylusActive = false

  // Keep the coordinate mapper synced with engine viewport state so that
  // samples taken mid-stroke (while another pointer drives a gesture, or the
  // host applies a camera change) convert to document space correctly.
  const syncTransform = () => { mapper.update(asTransform(engine)) }
  syncTransform()

  // Refresh the cached canvas rect on layout-affecting events. Mobile is the
  // motivating case: URL bar collapse/expand, virtual keyboard, address-bar
  // height changes, pinch-zoom, orientation, and ancestor scroll all shift
  // the canvas under the user. Without this the cached rect from construction
  // becomes stale and pointer events map to the wrong document Y.
  const refreshLayout = () => mapper.recomputeRect()
  const layoutTargets: Array<{ target: EventTarget; type: string; opts?: AddEventListenerOptions }> = []
  if (view) {
    const passive: AddEventListenerOptions = { passive: true }
    const passiveCapture: AddEventListenerOptions = { passive: true, capture: true }
    // Capture-phase scroll picks up scrolls in any ancestor, not just window.
    layoutTargets.push({ target: view, type: 'scroll', opts: passiveCapture })
    layoutTargets.push({ target: view, type: 'resize', opts: passive })
    layoutTargets.push({ target: view, type: 'orientationchange', opts: passive })
    const vv = view.visualViewport
    if (vv) {
      layoutTargets.push({ target: vv, type: 'scroll', opts: passive })
      layoutTargets.push({ target: vv, type: 'resize', opts: passive })
    }
    for (const t of layoutTargets) t.target.addEventListener(t.type, refreshLayout, t.opts)
  }


  const sink = (event: NormalizedInputEvent) => {
    if (event.kind === 'begin') {
      // Stroke begin happens in the pointer-down path, not here. The batcher
      // never emits a synthetic begin.
      return
    }
    if (event.kind === 'cancel') {
      const sid = activeStrokes.get(event.pointerId)
      if (sid) {
        engine.cancelStroke(sid)
        activeStrokes.delete(event.pointerId)
      }
      return
    }
    if (event.kind === 'end') {
      const sid = activeStrokes.get(event.sample.pointerId)
      if (sid) {
        engine.finalizeStroke(sid, event)
        activeStrokes.delete(event.sample.pointerId)
      }
      return
    }
    // move — batcher guarantees all samples share one pointerId
    const samples = event.samples
    if (samples.length === 0) return
    const first = samples[0]
    if (!first) return
    const sid = activeStrokes.get(first.pointerId)
    if (!sid) return
    engine.appendInput(sid, event)
  }

  // Caps per-pointer queue growth so a runaway input device can't balloon memory.
  const batcher = new RAFBatcher(sink, { maxBucketSize: 512 })

  const gestureEmit = (intent: CameraIntent) => {
    engine.applyCameraIntent(intent)
  }
  const gesture = new TwoFingerGesture(gestureEmit)
  const wheel = new WheelGesture(gestureEmit)
  const toCanvasCss = (clientX: number, clientY: number): { x: number; y: number } => {
    const rect = canvas.getBoundingClientRect()
    return { x: clientX - rect.left, y: clientY - rect.top }
  }

  // Cancel any draw stroke in flight for a pointer id — used by both the
  // pen-preempts-touch path and the gesture-preempts-touch path below.
  const cancelActiveDrawStroke = (pid: number): boolean => {
    const sid = activeStrokes.get(pid)
    if (!sid) return false
    batcher.discardPointer(pid)
    engine.cancelStroke(sid)
    activeStrokes.delete(pid)
    releasePointer(canvas, pid)
    return true
  }

  // Finalize any draw stroke currently in flight for this pointer id. Used
  // when a second touch promotes a 1-finger draw into a 2-finger gesture:
  // cancel would roll back wet-media state, so we commit the in-progress
  // stroke at its last known pointer location before handing control to pan/zoom.
  const finalizeActiveDrawStroke = (pid: number, pointerType: PointerType, timestamp: number): boolean => {
    if (!activeStrokes.has(pid)) return false
    const last = lastClient.get(pid)
    if (!last) {
      return cancelActiveDrawStroke(pid)
    }
    batcher.flush()
    syncTransform()
    sink(normalizeEndEvent({
      pointerId: pid,
      pointerType,
      clientX: last.x,
      clientY: last.y,
      pressure: 0,
      // Keep the same clock domain as real pointer events to avoid non-monotonic
      // dt at stroke tail in environments where Event.timeStamp isn't monotonic
      // with performance.now().
      timeStamp: timestamp,
      isPrimary: true,
      tiltX: 0,
      tiltY: 0,
      buttons: 0,
      type: 'pointerup',
      width: 0,
      height: 0,
    } as PointerEvent, mapper))
    releasePointer(canvas, pid)
    return true
  }

  const onPointerDown = (event: PointerEvent) => {
    // Catch any layout shift between strokes that the layout listeners didn't
    // cover (e.g. CSS-driven moves with no scroll/resize event).
    mapper.recomputeRect()
    syncTransform()
    lastClient.set(event.pointerId, { x: event.clientX, y: event.clientY })
    // If a stale stroke exists for this pointer id (missed up/cancel), tear
    // it down before starting a new one — drivers sometimes recycle ids.
    cancelActiveDrawStroke(event.pointerId)
    activePointers.set(event.pointerId, mapType(event.pointerType))
    if (event.pointerType === 'pen') stylusActive = true
    // A pen going down while touches are drawing pre-empts those touches —
    // the user clearly switched tools. Cancel in-flight touch strokes so they
    // don't draw alongside the pen.
    if (event.pointerType === 'pen') {
      for (const [pid, pt] of activePointers) {
        if (pid === event.pointerId) continue
        if (pt !== 'touch') continue
        cancelActiveDrawStroke(pid)
      }
    }
    // Stylus priority applies universally: once a pen is down, any touch is
    // ignored outright (before routing), so palm contacts can't drive gestures
    // or palm-rejection policies that expose a small radius.
    if (event.pointerType === 'touch' && stylusActive) {
      activePointers.delete(event.pointerId)
      lastClient.delete(event.pointerId)
      return
    }
    const radius = computeContactRadius(event)
    const palm = palmPolicy.evaluate({
      pointerType: mapType(event.pointerType),
      ...(radius !== undefined ? { contactRadius: radius } : {}),
      stylusActive,
    })
    if (palm === 'reject') {
      activePointers.delete(event.pointerId)
      lastClient.delete(event.pointerId)
      return
    }
    const route = touchPolicy.route({
      pointerType: mapType(event.pointerType),
      activePointers: activePointers.size,
      isPrimary: event.isPrimary,
    })
    if (route === 'ignore') {
      activePointers.delete(event.pointerId)
      lastClient.delete(event.pointerId)
      return
    }
    if (route === 'gesture') {
      // Promoting to gesture: every currently-down touch pointer needs
      // to be in the gesture's 2-finger map so the pinch fires. We
      // fold:
      //   - mid-draw pointers (finalize their stroke first), AND
      //   - pointers that never started a stroke (rejected by palm
      //     policy, by an engine-level raster constraint, or by any
      //     other beginStroke failure). Without this fallback fold,
      //     a user starts a pinch in a region the constraint blocked
      //     and the gesture handler only sees the second finger,
      //     so pan/zoom silently does nothing.
      for (const [pid, pt] of activePointers) {
        if (pid === event.pointerId) continue
        if (pt !== 'touch') continue
        if (activeStrokes.has(pid)) {
          finalizeActiveDrawStroke(pid, pt, event.timeStamp)
        }
        const last = lastClient.get(pid)
        if (last) {
          const local = toCanvasCss(last.x, last.y)
          gesture.pointerDown(pid, local.x, local.y)
        }
      }
      const local = toCanvasCss(event.clientX, event.clientY)
      gesture.pointerDown(event.pointerId, local.x, local.y)
      capturePointer(canvas, event.pointerId)
      return
    }
    // Hit-test: if a document-bounds mapper rejects the point, don't start
    // a stroke. The pointer stays in activePointers so it can still be
    // promoted to gesture mode if a second finger arrives.
    if (options.mapClientPointToDocumentPoint) {
      const docPoint = options.mapClientPointToDocumentPoint(
        { clientX: event.clientX, clientY: event.clientY },
      )
      if (docPoint === null) return
    }
    const layerId = options.getActiveLayerId?.() ?? engine.getSnapshot()?.activeLayerId ?? null
    if (!layerId) return
    const begin = normalizeBeginEvent(event, mapper)
    const constraint = options.getStrokeConstraint?.()
    const advancedPaint = options.getPaintSource?.()
    const toolMode = options.getToolMode?.() ?? 'draw'
    // PaintSource is the canonical paint model. For draw strokes we
    // either forward an advanced paint source (gradient/pattern/image)
    // or wrap the palette color into a solid PaintSource. Erase
    // strokes carry no paint at all.
    let paint: PaintSource | undefined
    if (toolMode === 'draw') {
      if (advancedPaint) {
        paint = advancedPaint
      } else {
        const palette = options.getStrokeColor?.() ?? { r: 0, g: 0, b: 0, a: 1 }
        paint = { kind: 'solid', color: palette }
      }
    }
    const samplingSpace = paint && paint.kind !== 'solid'
      ? options.getPaintSamplingSpace?.()
      : undefined
    const result = engine.beginStroke({
      brushId: options.getBrushId?.() ?? defaultBrushId,
      toolMode,
      layerId,
      ...(constraint && constraint.kind !== 'none' ? { constraint } : {}),
      ...(paint !== undefined ? { paint } : {}),
      ...(samplingSpace !== undefined ? { paintSamplingSpace: samplingSpace } : {}),
    }, begin)
    if (!result.ok) {
      options.onStrokeRejected?.({
        code: result.error.code, message: result.error.message,
      })
      return
    }
    activeStrokes.set(event.pointerId, result.value.strokeId)
    capturePointer(canvas, event.pointerId)
  }

  const onPointerMove = (event: PointerEvent) => {
    lastClient.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (gesture.activeCount() >= 1 && !activeStrokes.has(event.pointerId)) {
      const local = toCanvasCss(event.clientX, event.clientY)
      gesture.pointerMove(event.pointerId, local.x, local.y)
      return
    }
    if (!activeStrokes.has(event.pointerId)) return
    // When a document-bounds mapper is active and the pointer is outside
    // the document, skip this move sample — don't draw on the pasteboard.
    if (options.mapClientPointToDocumentPoint) {
      const docPoint = options.mapClientPointToDocumentPoint(
        { clientX: event.clientX, clientY: event.clientY },
      )
      if (docPoint === null) return
    }
    // Viewport may have shifted since pointerdown — refresh the inverse so
    // move samples convert against the current camera.
    syncTransform()
    batcher.push(normalizeMoveEvent(event, mapper))
  }

  const onPointerUp = (event: PointerEvent) => {
    activePointers.delete(event.pointerId)
    lastClient.delete(event.pointerId)
    if (event.pointerType === 'pen') stylusActive = hasAnyPen()
    if (gesture.activeCount() >= 1 && !activeStrokes.has(event.pointerId)) {
      gesture.pointerUp(event.pointerId)
      releasePointer(canvas, event.pointerId)
      return
    }
    if (activeStrokes.has(event.pointerId)) {
      batcher.flush()
      syncTransform()
      // When a document-bounds mapper is active and the pointer is outside
      // the document, DocumentBoundsCoordinateMapper.toDocument() returns
      // the last valid mapped point (not canvas-local coords), so the
      // stroke finalizes at the document boundary — no fallback coordinates.
      sink(normalizeEndEvent(event, mapper))
      releasePointer(canvas, event.pointerId)
    } else {
      // Orphan up (no prior down, or already cleaned up). Release capture
      // defensively so we don't leak a pointer capture lease on the canvas.
      releasePointer(canvas, event.pointerId)
    }
  }

  const onPointerCancel = (event: PointerEvent) => {
    activePointers.delete(event.pointerId)
    lastClient.delete(event.pointerId)
    if (event.pointerType === 'pen') stylusActive = hasAnyPen()
    if (gesture.activeCount() >= 1 && !activeStrokes.has(event.pointerId)) {
      gesture.pointerUp(event.pointerId)
      releasePointer(canvas, event.pointerId)
      return
    }
    if (activeStrokes.has(event.pointerId)) {
      // Any queued moves for this pointer are now meaningless; drop them
      // before cancelling so the engine doesn't see samples after cancel.
      // `sink(cancel)` cleans up activeStrokes internally.
      batcher.discardPointer(event.pointerId)
      sink(normalizeCancelEvent(event))
      releasePointer(canvas, event.pointerId)
    } else {
      releasePointer(canvas, event.pointerId)
    }
  }

  const hasAnyPen = (): boolean => {
    for (const pt of activePointers.values()) if (pt === 'pen') return true
    return false
  }

  const onWheel = (event: WheelEvent) => {
    event.preventDefault()
    const rect = canvas.getBoundingClientRect()
    wheel.handle(event, { x: (event.clientX - rect.left), y: (event.clientY - rect.top) })
  }

  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointercancel', onPointerCancel)
  canvas.addEventListener('wheel', onWheel, { passive: false })

  let resize: CanvasResizeObserver | null = null
  if (options.observeResize !== false) {
    resize = new CanvasResizeObserver(canvas, ({ width, height, dpr }) => {
      engine.setViewportSize({ width, height }, dpr)
    })
  }

  return {
    dispose() {
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerCancel)
      canvas.removeEventListener('wheel', onWheel as EventListener)
      for (const t of layoutTargets) t.target.removeEventListener(t.type, refreshLayout, t.opts)
      if (originalTouchAction !== null) canvas.style.touchAction = originalTouchAction
      batcher.dispose()
      gesture.reset()
      resize?.dispose()
      for (const [pid, sid] of activeStrokes) {
        engine.cancelStroke(sid)
        releasePointer(canvas, pid)
      }
      activeStrokes.clear()
      activePointers.clear()
      lastClient.clear()
    },
    setTouchRoutingPolicy(p: TouchRoutingPolicy) { touchPolicy = p },
    setPalmRejectionPolicy(p: PalmRejectionPolicy) { palmPolicy = p },
    invalidateLayout() { mapper.recomputeRect() },
  }
}

/**
 * Extends CoordinateMapper so that `toDocument` delegates to a host-provided
 * document-bounds mapper. When the mapper returns coordinates, those are
 * used as the authoritative document-space position. When it returns null
 * (point outside the finite document), returns the last valid mapped point
 * so end/finalize events land at the document boundary instead of injecting
 * fallback full-canvas coordinates. The adapter's move path skips samples
 * when the mapper returns null, so no outside-document samples are appended.
 */
class DocumentBoundsCoordinateMapper extends CoordinateMapper {
  private lastValid: { x: number; y: number } | null = null

  constructor(
    canvas: HTMLCanvasElement,
    private readonly mapFn: (point: { clientX: number; clientY: number }) => { x: number; y: number } | null,
  ) {
    super(canvas)
  }

  toDocument(event: { clientX: number; clientY: number }): { x: number; y: number } {
    const mapped = this.mapFn(event)
    if (mapped !== null) {
      this.lastValid = mapped
      return mapped
    }
    // Outside the finite document — return last valid point for end events.
    // The adapter's move path skips null-mapped samples entirely, so this
    // path is only reached for finalize/end events where we need a valid
    // coordinate rather than injecting fallback canvas-local coords.
    if (this.lastValid !== null) return this.lastValid
    // No valid point yet (shouldn't happen — begin path blocks null).
    return super.toDocument(event)
  }
}

const mapType = (raw: string): PointerType => {
  switch (raw) {
    case 'mouse': return 'mouse'
    case 'pen': return 'pen'
    case 'touch': return 'touch'
    default: return 'unknown'
  }
}

const asTransform = (engine: DrawingEngine) => {
  const state = engine.getViewport()
  // Build a forward-only matrix from state — the mapper only uses the inverse.
  const c = Math.cos(state.rotation), s = Math.sin(state.rotation), k = state.scale
  const matrix = {
    a: c * k, b: s * k, c: -s * k, d: c * k,
    tx: state.translation.x, ty: state.translation.y,
  }
  const det = matrix.a * matrix.d - matrix.b * matrix.c
  const inv = det === 0 ? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } : {
    a: matrix.d / det,
    b: -matrix.b / det,
    c: -matrix.c / det,
    d: matrix.a / det,
    tx: (matrix.c * matrix.ty - matrix.d * matrix.tx) / det,
    ty: (matrix.b * matrix.tx - matrix.a * matrix.ty) / det,
  }
  return { matrix, inverse: inv }
}
