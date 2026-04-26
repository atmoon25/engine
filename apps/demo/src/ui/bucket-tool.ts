import {
  buildViewportTransform, viewportToDocument,
  FILL_PRESET_SKETCHY_LINE,
  type ColorRGBA, type DrawingEngine,
} from '@drawtopia/engine-core'

export type BucketToolHandles = {
  isActive: () => boolean
  setActive: (active: boolean) => void
  dispose: () => void
}

/**
 * Demo-only bucket tool. The fill itself is an engine primitive
 * (`engine.fillAtPoint`) — this wiring just translates a pointer-down on
 * the stage canvas to a document-space coordinate and forwards it.
 *
 * The capture-phase listener on the canvas runs before the web input
 * adapter's pointerdown handler, so when bucket mode is active we can
 * intercept the click and stop it from kicking off a stroke.
 */
export const wireBucketTool = (deps: {
  engine: DrawingEngine
  stage: HTMLCanvasElement
  getColor: () => ColorRGBA
  /** Visual feedback hooks called immediately after a fill resolves. */
  onFillResolved?: (info: {
    readonly ok: boolean
    readonly changedPixelCount: number
    readonly reason?: string
  }) => void
}): BucketToolHandles => {
  const { engine, stage, getColor, onFillResolved } = deps
  let active = false

  const screenToDoc = (clientX: number, clientY: number) => {
    const rect = stage.getBoundingClientRect()
    const vpx = clientX - rect.left
    const vpy = clientY - rect.top
    // viewport (CSS-pixel) → document
    const t = buildViewportTransform(engine.getViewport())
    return viewportToDocument(t, { x: vpx, y: vpy })
  }

  const onPointerDown = (e: PointerEvent): void => {
    if (!active) return
    // Both the bucket capture-phase listener AND the web adapter's bubble-phase
    // listener live on the same canvas element. Plain stopPropagation() only
    // blocks ancestor listeners — same-node listeners still fire, which means
    // a stroke would begin alongside the fill. stopImmediatePropagation() is
    // the only call that suppresses same-node siblings.
    e.stopImmediatePropagation()
    e.stopPropagation()
    e.preventDefault()
    const docPt = screenToDoc(e.clientX, e.clientY)
    // Vetted preset for sketchy / pencil artwork: closes sub-pixel
    // gaps in the line, eats the AA halo, and recovers any trapped
    // specks. Hosts that need stricter behaviour can swap in
    // FILL_PRESET_GENERAL or FILL_PRESET_STRICT; coloring-page hosts
    // should use FILL_PRESET_COLORING_PAGE plus an alpha-mask
    // constraint at COLORING_PAGE_ALPHA_MASK_THRESHOLD.
    const result = engine.fillAtPoint({
      ...FILL_PRESET_SKETCHY_LINE,
      point: docPt,
      paint: { kind: 'solid', color: getColor() },
    })
    if (result.ok) {
      onFillResolved?.({
        ok: true,
        changedPixelCount: result.value.changedPixelCount,
        ...(result.value.skippedReason ? { reason: result.value.skippedReason } : {}),
      })
    } else {
      onFillResolved?.({ ok: false, changedPixelCount: 0, reason: result.error.message })
    }
    engine.requestRender()
  }

  // The bucket tool also needs to swallow pointerup / pointercancel for the
  // same pointer id so the adapter doesn't see a half-event sequence and try
  // to finalize a stroke that never began.
  const swallow = (e: PointerEvent): void => {
    if (!active) return
    e.stopImmediatePropagation()
    e.stopPropagation()
  }

  // Capture phase ensures we run before the web input adapter, which is
  // attached to the same canvas with a non-capture listener.
  stage.addEventListener('pointerdown', onPointerDown, { capture: true })
  stage.addEventListener('pointerup', swallow, { capture: true })
  stage.addEventListener('pointercancel', swallow, { capture: true })

  return {
    isActive: () => active,
    setActive: next => {
      active = next
      stage.style.cursor = next ? 'crosshair' : ''
    },
    dispose: () => {
      stage.removeEventListener('pointerdown', onPointerDown, { capture: true })
      stage.removeEventListener('pointerup', swallow, { capture: true })
      stage.removeEventListener('pointercancel', swallow, { capture: true })
      stage.style.cursor = ''
    },
  }
}
