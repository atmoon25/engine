import {
  createBubbleSpawnerHook,
  type Bubble,
  type BubbleSpawnerHook,
  type DrawingEngine,
} from '@drawtopia/engine-core'
import { buildDocumentPresentation, documentToViewport } from '@drawtopia/engine-core'

/**
 * Demo FX overlay: composites a bubble spawner onto a 2D canvas that sits
 * above the paint canvas. The bubble spawner is a drop-in FxHook that
 * observes stroke events and schedules its own rendering — paint latency
 * is unaffected.
 */
export type FxOverlayHandles = {
  setEnabled: (on: boolean) => void
  isEnabled: () => boolean
  getActiveBubbleCount: () => number
  dispose: () => void
}

export const wireFxOverlay = (deps: {
  engine: DrawingEngine
  overlay: HTMLCanvasElement
  stage: HTMLCanvasElement
}): FxOverlayHandles => {
  const { engine, overlay, stage } = deps
  const ctx2d = overlay.getContext('2d')
  if (!ctx2d) {
    return {
      setEnabled: () => {},
      isEnabled: () => false,
      getActiveBubbleCount: () => 0,
      dispose: () => {},
    }
  }

  const fx = engine.getFxManager()
  const hook: BubbleSpawnerHook = createBubbleSpawnerHook({
    spawnRate: 0.5,
    radius: 8,
    maxBubbles: 150,
    riseSpeed: 70,
    life: 3,
  })

  // Initial state: disabled — the user must opt in via the toggle.
  fx.setEnabled(false)
  fx.register(hook)

  const resizeToStage = (): void => {
    const w = stage.clientWidth
    const h = stage.clientHeight
    const dpr = window.devicePixelRatio ?? 1
    overlay.width = Math.max(1, Math.round(w * dpr))
    overlay.height = Math.max(1, Math.round(h * dpr))
  }
  resizeToStage()
  const resizeObserver = new ResizeObserver(resizeToStage)
  resizeObserver.observe(stage)

  const vpToPixel = (state: import('@drawtopia/engine-core').ViewportState, x: number, y: number): { px: number; py: number } => {
    const pres = buildDocumentPresentation(state)
    const screen = documentToViewport(pres.transform, { x, y })
    const dpr = state.devicePixelRatio
    return { px: screen.x * dpr, py: screen.y * dpr }
  }

  const drawBubble = (state: import('@drawtopia/engine-core').ViewportState, b: Bubble): void => {
    const { px, py } = vpToPixel(state, b.x, b.y)
    const r = Math.max(1, b.radius * state.scale * state.devicePixelRatio)
    const fade = Math.max(0, 1 - b.age / b.life)
    const alpha = 0.35 + 0.5 * fade
    ctx2d.save()
    // Gradient fill for a bubble-y look.
    const grad = ctx2d.createRadialGradient(px - r * 0.3, py - r * 0.3, r * 0.1, px, py, r)
    const rgb = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)))
    const col = `rgba(${rgb(b.r)}, ${rgb(b.g)}, ${rgb(b.b)}, ${alpha.toFixed(3)})`
    const edge = `rgba(${rgb(b.r)}, ${rgb(b.g)}, ${rgb(b.b)}, ${(alpha * 0.2).toFixed(3)})`
    grad.addColorStop(0, 'rgba(255,255,255,0.8)')
    grad.addColorStop(0.4, col)
    grad.addColorStop(1, edge)
    ctx2d.fillStyle = grad
    ctx2d.beginPath()
    ctx2d.arc(px, py, r, 0, Math.PI * 2)
    ctx2d.fill()
    // Highlight dot.
    ctx2d.fillStyle = `rgba(255,255,255,${(fade * 0.8).toFixed(3)})`
    ctx2d.beginPath()
    ctx2d.arc(px - r * 0.35, py - r * 0.35, Math.max(0.5, r * 0.18), 0, Math.PI * 2)
    ctx2d.fill()
    ctx2d.restore()
  }

  const draw = (): void => {
    ctx2d.clearRect(0, 0, overlay.width, overlay.height)
    if (!fx.isEnabled()) return
    const state = engine.getViewport()
    for (const b of hook.getBubbles()) drawBubble(state, b)
  }

  // FX animates on its OWN raf loop, decoupled from the paint pipeline.
  let rafId: number | null = null
  let lastT = 0
  const loop = (t: number): void => {
    rafId = null
    if (!fx.isEnabled()) {
      // Idle: stop the tick loop entirely until re-enabled. No CPU cost.
      ctx2d.clearRect(0, 0, overlay.width, overlay.height)
      lastT = 0
      return
    }
    const dt = lastT > 0 ? Math.min(0.05, (t - lastT) / 1000) : 0
    lastT = t
    fx.tick(dt)
    draw()
    // Only keep ticking if there are active bubbles OR the user is mid-stroke
    // (the hook will spawn more). Otherwise let the loop idle.
    if (hook.getActiveCount() > 0) {
      rafId = requestAnimationFrame(loop)
    } else {
      lastT = 0
    }
  }
  const kick = (): void => {
    if (rafId !== null) return
    lastT = 0
    rafId = requestAnimationFrame(loop)
  }

  // Engine's scheduleFxRender is wired by the host in a more typical setup.
  // Here we poll: whenever a stroke event occurs, the hook's onStrokeEvent
  // queues a render. We detect that by observing stroke_finalized + a simple
  // "pressure ping": register our own listener that just kicks the loop when
  // the engine emits stroke_debug (once per paint tick).
  const kickOnActivity = (): void => { if (fx.isEnabled()) kick() }
  const offDebug = engine.on('stroke_debug', kickOnActivity)
  const offFin = engine.on('stroke_finalized', kickOnActivity)

  return {
    setEnabled(on: boolean) {
      fx.setEnabled(on)
      if (on) {
        kick()
      } else {
        if (rafId !== null) cancelAnimationFrame(rafId)
        rafId = null
        lastT = 0
        hook.clear()
        ctx2d.clearRect(0, 0, overlay.width, overlay.height)
      }
    },
    isEnabled() { return fx.isEnabled() },
    getActiveBubbleCount() { return hook.getActiveCount() },
    dispose() {
      if (rafId !== null) cancelAnimationFrame(rafId)
      rafId = null
      resizeObserver.disconnect()
      offDebug()
      offFin()
      fx.unregister(hook.id)
    },
  }
}
