import type { DrawingEngine } from '@drawtopia/engine-core'

type Options = {
  readonly engine: DrawingEngine
  readonly container: HTMLElement
  readonly toggle: HTMLInputElement
}

export type DiagnosticsOverlayHandles = {
  dispose(): void
  setEnabled(v: boolean): void
  isEnabled(): boolean
}

const fmt = (v: number, digits = 1): string => v.toFixed(digits)
const fmtKB = (bytes: number): string => `${(bytes / 1024).toFixed(0)}KB`
const fmtMB = (bytes: number): string => `${(bytes / (1024 * 1024)).toFixed(1)}MB`

export const wireDiagnosticsOverlay = (opts: Options): DiagnosticsOverlayHandles => {
  const { engine, container, toggle } = opts
  const diagnostics = engine.getDiagnostics()
  let raf: number | null = null

  container.style.display = 'none'
  container.innerHTML = `
    <div class="diag-row"><span>FPS</span><b id="d-fps">—</b></div>
    <div class="diag-row"><span>Frame (avg/p95)</span><b id="d-frame">—</b></div>
    <div class="diag-row"><span>Stroke latency</span><b id="d-latency">—</b></div>
    <div class="diag-row"><span>Tier</span><b id="d-tier">—</b></div>
    <div class="diag-row"><span>Degraded</span><b id="d-degraded">no</b></div>
    <div class="diag-row"><span>Layers</span><b id="d-layers">—</b></div>
    <div class="diag-row"><span>Scratch slots</span><b id="d-scratch">—</b></div>
    <div class="diag-row"><span>GPU memory</span><b id="d-mem">—</b></div>
    <div class="diag-row"><span>History</span><b id="d-hist">—</b></div>
  `

  const el = (id: string): HTMLElement | null => container.querySelector(`#${id}`)

  const render = () => {
    const snap = diagnostics.snapshot()
    const fps = snap.frame.averageMs > 0 ? (1000 / snap.frame.averageMs) : 0
    const tier = engine.getPerformanceTier()
    const perf = engine.getPerformanceManager()
    const setText = (id: string, text: string) => { const n = el(id); if (n) n.textContent = text }
    setText('d-fps', snap.frame.averageMs > 0 ? fmt(fps, 0) : '—')
    setText('d-frame', snap.frame.sampledFrames > 0
      ? `${fmt(snap.frame.averageMs)}/${fmt(snap.frame.p95Ms)} ms`
      : '—')
    setText('d-latency', snap.strokeLatency.sampledStrokes > 0
      ? `${fmt(snap.strokeLatency.averageMs)}/${fmt(snap.strokeLatency.worstMs)} ms`
      : '—')
    setText('d-tier', tier)
    setText('d-degraded', perf.isDegraded() ? 'YES (slow frames)' : 'no')
    setText('d-layers', `${snap.memory.layerCount} (${fmtMB(snap.memory.layerTextureBytes)})`)
    setText('d-scratch', `${snap.memory.scratchSlotCount} (${fmtKB(snap.memory.scratchPoolBytes)})`)
    setText('d-mem', fmtMB(snap.memory.totalBytes))
    setText('d-hist', fmtKB(snap.memory.historyBytes))
    raf = requestAnimationFrame(render)
  }

  const setEnabled = (v: boolean): void => {
    diagnostics.setEnabled(v)
    container.style.display = v ? 'block' : 'none'
    if (v) {
      if (raf === null) raf = requestAnimationFrame(render)
    } else if (raf !== null) {
      cancelAnimationFrame(raf)
      raf = null
    }
  }

  const onToggle = () => setEnabled(!!toggle.checked)
  toggle.addEventListener('change', onToggle)

  return {
    dispose: () => {
      toggle.removeEventListener('change', onToggle)
      if (raf !== null) cancelAnimationFrame(raf)
      diagnostics.setEnabled(false)
    },
    setEnabled,
    isEnabled: () => diagnostics.isEnabled(),
  }
}
