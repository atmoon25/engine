import type {
  DrawingEngine, MaskAssetId, RasterConstraint, ViewportState,
} from '@drawtopia/engine-core'

export type MaskDemoHandles = {
  isActive: () => boolean
  setActive: (next: boolean) => void
  getConstraint: () => RasterConstraint | undefined
  /** Centered rectangle mask asset id, registered against the open document. */
  getMaskId: () => MaskAssetId | null
  /** Document-space rect of the mask, for callers that want to clamp pointer hits. */
  getMaskDocRect: () => { x: number; y: number; width: number; height: number } | null
  dispose: () => void
}

/**
 * Minimal demo wiring for the engine-native raster constraint system.
 *
 * Registers a centered rectangle mask asset against the open document and
 * exposes a toggle. While active, the host's stroke + bucket pipelines
 * attach `{ kind: 'mask-ref', maskId }` to their operations and the engine
 * clips committed pixels to the rectangle. A dashed div is positioned over
 * the stage so the user can see exactly which area is paintable.
 *
 * The mask covers the central 50% of the document (x = 25%..75%, y =
 * 25%..75%). This is intentionally not coloring-book UI — it is the
 * smallest possible demonstration of the constraint primitive.
 */
export const wireMaskDemo = (deps: {
  engine: DrawingEngine
  stage: HTMLCanvasElement
  /** Optional toggle button. When clicked, flips active state. */
  toggle?: HTMLButtonElement | null
}): MaskDemoHandles => {
  const { engine, stage, toggle } = deps
  let active = false
  let maskId: MaskAssetId | null = null
  let docRect: { x: number; y: number; width: number; height: number } | null = null

  // Position-tracked outline div. `pointer-events: none` so it never eats
  // clicks; `outline` (not `border`) so the inner area exactly matches the
  // mask region in document space. Uses a CSS class hook for app styling
  // and inline fallbacks so it shows up without index.html edits.
  const outline = document.createElement('div')
  outline.className = 'mask-demo-outline'
  outline.style.cssText = [
    'position:absolute',
    'pointer-events:none',
    'border:2px dashed rgba(255,80,80,0.95)',
    'box-shadow:0 0 0 9999px rgba(0,0,0,0.18)',
    'box-sizing:border-box',
    'display:none',
    'z-index:5',
  ].join(';')
  // Mount as a sibling of the stage so it lives in the same offsetParent.
  // Falls back to body if the stage parent isn't ready yet.
  const mountTarget = stage.parentElement ?? document.body
  mountTarget.appendChild(outline)

  const docToViewportPx = (
    state: ViewportState, x: number, y: number,
  ): { px: number; py: number } => {
    const c = Math.cos(state.rotation), s = Math.sin(state.rotation), k = state.scale
    const px = (c * k) * x + (-s * k) * y + state.translation.x
    const py = (s * k) * x + (c * k) * y + state.translation.y
    return { px, py }
  }

  const refreshOutline = (): void => {
    if (!active || !docRect) {
      outline.style.display = 'none'
      return
    }
    const stageRect = stage.getBoundingClientRect()
    const parentRect = mountTarget.getBoundingClientRect()
    const state = engine.getViewport()
    // The outline div is positioned in CSS pixels relative to the
    // mount target. The viewport state's translation is in viewport
    // (CSS) pixels, with the canvas's top-left as origin. Add the
    // stage's offset within its parent so the outline tracks the
    // canvas even when the canvas is laid out with margins.
    const offsetX = stageRect.left - parentRect.left
    const offsetY = stageRect.top - parentRect.top
    const tl = docToViewportPx(state, docRect.x, docRect.y)
    const br = docToViewportPx(state, docRect.x + docRect.width, docRect.y + docRect.height)
    const x = Math.min(tl.px, br.px)
    const y = Math.min(tl.py, br.py)
    const w = Math.abs(br.px - tl.px)
    const h = Math.abs(br.py - tl.py)
    outline.style.left = `${offsetX + x}px`
    outline.style.top = `${offsetY + y}px`
    outline.style.width = `${w}px`
    outline.style.height = `${h}px`
    outline.style.display = 'block'
  }

  const ensureMask = (): MaskAssetId | null => {
    if (maskId) return maskId
    const snapshot = engine.getSnapshot()
    if (!snapshot) return null
    const { width, height } = snapshot.size
    const x0 = Math.floor(width * 0.25)
    const y0 = Math.floor(height * 0.25)
    const x1 = Math.floor(width * 0.75)
    const y1 = Math.floor(height * 0.75)
    const data = new Uint8Array(width * height)
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        data[y * width + x] = 1
      }
    }
    const r = engine.registerRasterMask({
      source: { kind: 'binary-mask', width, height, data },
      name: 'mask-demo:center-rect',
    })
    if (!r.ok) {
      console.warn('[mask-demo] register failed:', r.error.message)
      return null
    }
    maskId = r.value.maskId
    docRect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
    return maskId
  }

  const onToggle = (): void => { setActive(!active) }

  const setActive = (next: boolean): void => {
    if (next === active) return
    if (next && !ensureMask()) return
    active = next
    toggle?.classList.toggle('active', active)
    if (toggle) toggle.textContent = active ? 'Mask: on' : 'Mask: off'
    refreshOutline()
  }

  // Track viewport / document changes so the outline keeps lining up
  // with the canvas under pan, zoom, and resize.
  const offViewport = engine.on('viewport_changed', () => refreshOutline())
  const offDocument = engine.on('document_changed', () => refreshOutline())
  const ro = new ResizeObserver(() => refreshOutline())
  ro.observe(stage)
  window.addEventListener('scroll', refreshOutline, { passive: true })

  toggle?.addEventListener('click', onToggle)
  if (toggle) toggle.textContent = 'Mask: off'

  return {
    isActive: () => active,
    setActive,
    getConstraint: () => {
      if (!active || !maskId) return undefined
      return { kind: 'mask-ref', maskId }
    },
    getMaskId: () => maskId,
    getMaskDocRect: () => docRect,
    dispose: () => {
      toggle?.removeEventListener('click', onToggle)
      offViewport()
      offDocument()
      ro.disconnect()
      window.removeEventListener('scroll', refreshOutline)
      outline.remove()
      if (maskId) {
        engine.releaseRasterMask(maskId)
        maskId = null
      }
    },
  }
}
