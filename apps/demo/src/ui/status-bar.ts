import type { DrawingEngine } from '@drawtopia/engine-core'

/**
 * Bottom status bar showing performance tier, active layer name, zoom level,
 * brush name. FPS and stroke latency are added when diagnostics is enabled.
 */
export type StatusBarHandles = {
  setBrushName: (name: string) => void
  setDiagnosticsEnabled: (enabled: boolean) => void
  setBubbleCount: (count: number) => void
  setBubblesVisible: (visible: boolean) => void
  /**
   * Show a transient status message, auto-clearing after `timeoutMs`
   * (default 6000 ms). Used to surface stroke/fill rejections to the
   * user instead of dropping them silently. Pass `0` to keep the
   * message visible until the next call. Calling with an empty string
   * hides the message immediately.
   */
  showMessage: (message: string, timeoutMs?: number) => void
  dispose: () => void
}

export const wireStatusBar = (deps: { engine: DrawingEngine }): StatusBarHandles => {
  const { engine } = deps
  const tierEl = byId('status-tier')
  const layerEl = byId('status-layer')
  const zoomEl = byId('status-zoom')
  const brushEl = byId('status-brush')
  const fpsWrap = byId('status-fps-wrap')
  const fpsEl = byId('status-fps')
  const latencyWrap = byId('status-latency-wrap')
  const latencyEl = byId('status-latency')
  const fxWrap = byId('status-fx')
  const fxCountEl = byId('status-fx-count')
  const messageWrap = byId('status-message-wrap')
  const messageEl = byId('status-message')

  let diagnosticsOn = false
  let raf: number | null = null
  let messageTimeout: ReturnType<typeof setTimeout> | null = null

  const clearMessageTimer = (): void => {
    if (messageTimeout !== null) {
      clearTimeout(messageTimeout)
      messageTimeout = null
    }
  }

  const refreshTier = (): void => {
    const perf = engine.getPerformanceManager()
    const tier = engine.getPerformanceTier()
    const degraded = perf.isDegraded()
    tierEl.textContent = degraded ? `${tier} (degraded)` : tier
    tierEl.className = `tier-pill ${degraded ? 'degraded' : tier}`
  }

  const refreshLayer = (): void => {
    const snap = engine.getSnapshot()
    if (!snap) { layerEl.textContent = '—'; return }
    const active = snap.layers.find(l => l.id === snap.activeLayerId)
    layerEl.textContent = active?.name ?? '—'
  }

  const refreshZoom = (): void => {
    const vp = engine.getViewport()
    zoomEl.textContent = `${Math.round(vp.scale * 100)}%`
  }

  const refreshDiagnostics = (): void => {
    if (!diagnosticsOn) return
    const snap = engine.getDiagnostics().snapshot()
    fpsEl.textContent = snap.frame.averageMs > 0
      ? `${(1000 / snap.frame.averageMs).toFixed(0)}`
      : '—'
    latencyEl.textContent = snap.strokeLatency.sampledStrokes > 0
      ? `${snap.strokeLatency.averageMs.toFixed(1)}ms`
      : '—'
    raf = requestAnimationFrame(refreshDiagnostics)
  }

  refreshTier()
  refreshLayer()
  refreshZoom()

  const offDoc = engine.on('document_changed', refreshLayer)
  const offVp = engine.on('viewport_changed', refreshZoom)
  const offTier = engine.getPerformanceManager().subscribe(refreshTier)
  const offDeg = engine.getPerformanceManager().subscribeDegradation(refreshTier)

  return {
    setBrushName: name => { brushEl.textContent = name },
    setDiagnosticsEnabled: enabled => {
      diagnosticsOn = enabled
      fpsWrap.style.display = enabled ? 'inline-flex' : 'none'
      latencyWrap.style.display = enabled ? 'inline-flex' : 'none'
      if (enabled) {
        if (raf === null) raf = requestAnimationFrame(refreshDiagnostics)
      } else if (raf !== null) {
        cancelAnimationFrame(raf)
        raf = null
      }
    },
    setBubbleCount: count => { fxCountEl.textContent = String(count) },
    setBubblesVisible: visible => {
      fxWrap.style.display = visible ? 'inline-flex' : 'none'
    },
    showMessage: (message, timeoutMs = 6000) => {
      clearMessageTimer()
      if (!message) {
        messageWrap.style.display = 'none'
        messageEl.textContent = ''
        return
      }
      messageEl.textContent = message
      messageWrap.style.display = 'inline-flex'
      if (timeoutMs > 0) {
        messageTimeout = setTimeout(() => {
          messageWrap.style.display = 'none'
          messageEl.textContent = ''
          messageTimeout = null
        }, timeoutMs)
      }
    },
    dispose: () => {
      clearMessageTimer()
      if (raf !== null) cancelAnimationFrame(raf)
      offDoc()
      offVp()
      offTier()
      offDeg()
    },
  }
}

const byId = (id: string): HTMLElement => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`status-bar: missing #${id}`)
  return el
}
