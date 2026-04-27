import {
  buildViewportTransform, viewportToDocument,
  FILL_PRESET_AGGRESSIVE_GAP_CLOSE, FILL_PRESET_COLORING_PAGE,
  FILL_PRESET_GENERAL, FILL_PRESET_SKETCHY_LINE, FILL_PRESET_STRICT,
  type ColorRGBA, type DrawingEngine, type FillTuning,
  type RasterConstraint,
} from '@drawtopia/engine-core'

export type BucketPresetId =
  | 'strict' | 'general' | 'sketchy' | 'aggressive' | 'coloring'

export type BucketToolHandles = {
  isActive: () => boolean
  setActive: (active: boolean) => void
  getPresetId: () => BucketPresetId
  setPresetId: (id: BucketPresetId) => void
  dispose: () => void
}

const PRESETS: Readonly<Record<BucketPresetId, FillTuning>> = Object.freeze({
  strict: FILL_PRESET_STRICT,
  general: FILL_PRESET_GENERAL,
  sketchy: FILL_PRESET_SKETCHY_LINE,
  aggressive: FILL_PRESET_AGGRESSIVE_GAP_CLOSE,
  coloring: FILL_PRESET_COLORING_PAGE,
})

/**
 * Demo-only bucket tool. The fill itself is an engine primitive
 * (`engine.fillAtPoint`) — this wiring just translates a pointer-down on
 * the stage canvas to a document-space coordinate and forwards it.
 *
 * The capture-phase listener on the canvas runs before the web input
 * adapter's pointerdown handler, so when bucket mode is active we can
 * intercept the click and stop it from kicking off a stroke.
 *
 * The preset is selectable at runtime via `setPresetId` so the demo can
 * A/B test different fill profiles without code changes.
 */
export const wireBucketTool = (deps: {
  engine: DrawingEngine
  stage: HTMLCanvasElement
  getColor: () => ColorRGBA
  /**
   * Optional constraint resolver. When provided and returning a non-`none`
   * constraint, it's attached to every bucket-fill invocation. The mask
   * demo wires this to the same mask asset the stroke pipeline uses.
   */
  getConstraint?: () => RasterConstraint | undefined
  /** Initial preset. Defaults to 'sketchy'. */
  initialPresetId?: BucketPresetId
  /** Visual feedback hooks called immediately after a fill resolves. */
  onFillResolved?: (info: {
    readonly ok: boolean
    readonly changedPixelCount: number
    readonly reason?: string
    readonly presetId: BucketPresetId
  }) => void
}): BucketToolHandles => {
  const { engine, stage, getColor, getConstraint, onFillResolved } = deps
  let active = false
  let presetId: BucketPresetId = deps.initialPresetId ?? 'sketchy'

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
    const tuning = PRESETS[presetId]
    const constraint = getConstraint?.()
    const result = engine.fillAtPoint({
      ...tuning,
      point: docPt,
      paint: { kind: 'solid', color: getColor() },
      ...(constraint && constraint.kind !== 'none' ? { constraint } : {}),
    })
    if (result.ok) {
      onFillResolved?.({
        ok: true,
        changedPixelCount: result.value.changedPixelCount,
        ...(result.value.skippedReason ? { reason: result.value.skippedReason } : {}),
        presetId,
      })
    } else {
      onFillResolved?.({
        ok: false, changedPixelCount: 0,
        reason: result.error.message, presetId,
      })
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
    getPresetId: () => presetId,
    setPresetId: id => { presetId = id },
    dispose: () => {
      stage.removeEventListener('pointerdown', onPointerDown, { capture: true })
      stage.removeEventListener('pointerup', swallow, { capture: true })
      stage.removeEventListener('pointercancel', swallow, { capture: true })
      stage.style.cursor = ''
    },
  }
}
