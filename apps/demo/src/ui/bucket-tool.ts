import {
  buildViewportTransform, viewportToDocument,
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
    const result = engine.fillAtPoint({
      point: docPt,
      paint: { kind: 'solid', color: getColor() },
      // 1. Close sub-pixel gaps inside sketchy / pencil strokes BEFORE
      //    the fill runs. Three passes chain through wider streaks;
      //    threshold=192 lets AA-grey count as line; darkNeighbors=2
      //    is *very* aggressive — basically dilates the line zone by
      //    one pixel so any bright pixel touching ≥ 2 line pixels
      //    locks. Combined with edge-expand + speckle-fill below,
      //    this should leave nothing visible.
      lineGapClose: 3,
      lineGapDarkThreshold: 192,
      lineGapDarkNeighbors: 2,
      // 2. After the strict fill, two forgiving dilation passes with
      //    a wider secondary tolerance pull the fill back to where
      //    the line visually starts (compensating for the over-eager
      //    line-gap lock above).
      edgeExpand: 2,
      edgeExpandTolerance: 128,
      // 3. Final speckle-fill: four passes, 3/8 filled neighbors,
      //    tolerance 200. Catches remaining trapped specks anywhere
      //    in the dirty bounds — the colour tolerance still keeps
      //    the truly-dark line core safe (brightness < 55 = delta
      //    > 200 from target = untouched).
      speckleFill: 4,
      speckleFillNeighbors: 3,
      speckleFillTolerance: 200,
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
