import type { DrawingEngine, StrokeDebugEvent, ViewportState } from '@drawtopia/engine-core'

/**
 * Draws smoothed points and stamp centers on a 2D canvas overlay for
 * catching jitter and stampiness during development.
 */
export type ValidationOverlayHandles = {
  setShowSmoothing: (on: boolean) => void
  setShowSpacing: (on: boolean) => void
  dispose: () => void
}

const MAX_POINTS = 2000

type Dot = { x: number; y: number; kind: 'point' | 'stamp'; size: number }

export const wireValidationOverlay = (deps: {
  engine: DrawingEngine
  overlay: HTMLCanvasElement
  stage: HTMLCanvasElement
}): ValidationOverlayHandles => {
  const { engine, overlay, stage } = deps
  const ctx2d = overlay.getContext('2d')
  if (!ctx2d) {
    return {
      setShowSmoothing: () => {},
      setShowSpacing: () => {},
      dispose: () => {},
    }
  }

  let showSmoothing = false
  let showSpacing = false
  const dots: Dot[] = []

  const resizeToStage = (): void => {
    const w = stage.clientWidth
    const h = stage.clientHeight
    const dpr = window.devicePixelRatio ?? 1
    overlay.width = Math.max(1, Math.round(w * dpr))
    overlay.height = Math.max(1, Math.round(h * dpr))
  }
  resizeToStage()
  const resizeObserver = new ResizeObserver(() => { resizeToStage(); scheduleRedraw() })
  resizeObserver.observe(stage)

  const vpToPixel = (state: ViewportState, x: number, y: number) => {
    // Document → viewport using the engine's own transform (the renderer uses
    // the same math internally; we reconstruct it here for overlay-only use).
    const c = Math.cos(state.rotation), s = Math.sin(state.rotation), k = state.scale
    const px = (c * k) * x + (-s * k) * y + state.translation.x
    const py = (s * k) * x + (c * k) * y + state.translation.y
    const dpr = state.devicePixelRatio
    return { px: px * dpr, py: py * dpr }
  }

  let redrawQueued = false
  const scheduleRedraw = (): void => {
    if (redrawQueued) return
    redrawQueued = true
    requestAnimationFrame(() => {
      redrawQueued = false
      draw()
    })
  }

  const draw = (): void => {
    ctx2d.clearRect(0, 0, overlay.width, overlay.height)
    if (!showSmoothing && !showSpacing) return
    const state = engine.getViewport()
    for (const dot of dots) {
      const { px, py } = vpToPixel(state, dot.x, dot.y)
      if (dot.kind === 'point' && showSmoothing) {
        ctx2d.fillStyle = 'rgba(0, 150, 255, 0.8)'
        ctx2d.beginPath()
        ctx2d.arc(px, py, 2.5, 0, Math.PI * 2)
        ctx2d.fill()
      } else if (dot.kind === 'stamp' && showSpacing) {
        ctx2d.strokeStyle = 'rgba(255, 200, 0, 0.85)'
        ctx2d.lineWidth = 1
        const radius = (dot.size * 0.5) * state.scale * state.devicePixelRatio
        ctx2d.beginPath()
        ctx2d.arc(px, py, Math.max(2, radius), 0, Math.PI * 2)
        ctx2d.stroke()
      }
    }
  }

  const onDebug = (payload: unknown): void => {
    if (!showSmoothing && !showSpacing) return
    const ev = payload as StrokeDebugEvent
    for (const p of ev.processedPoints) dots.push({ x: p.x, y: p.y, kind: 'point', size: 0 })
    for (const s of ev.stamps) dots.push({ x: s.x, y: s.y, kind: 'stamp', size: s.size })
    while (dots.length > MAX_POINTS) dots.shift()
    scheduleRedraw()
  }

  const onFinalized = (): void => {
    // Keep the overlay on screen briefly after the stroke ends so you can
    // visually inspect stampiness. It clears the next time the user draws.
    setTimeout(() => { dots.length = 0; scheduleRedraw() }, 1500)
  }

  const onViewport = (): void => { scheduleRedraw() }
  const onDocument = (): void => {
    dots.length = 0
    scheduleRedraw()
  }

  const offDebug = engine.on('stroke_debug', onDebug)
  const offFin = engine.on('stroke_finalized', onFinalized)
  const offVp = engine.on('viewport_changed', onViewport)
  const offDoc = engine.on('document_changed', onDocument)

  return {
    setShowSmoothing(on: boolean) {
      showSmoothing = on
      if (!showSmoothing && !showSpacing) dots.length = 0
      scheduleRedraw()
    },
    setShowSpacing(on: boolean) {
      showSpacing = on
      if (!showSmoothing && !showSpacing) dots.length = 0
      scheduleRedraw()
    },
    dispose() {
      resizeObserver.disconnect()
      offDebug()
      offFin()
      offVp()
      offDoc()
    },
  }
}
