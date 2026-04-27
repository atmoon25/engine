import type {
  DrawingEngine, MaskAssetId, RasterConstraint,
} from '@drawtopia/engine-core'

export type MaskDemoHandles = {
  isActive: () => boolean
  setActive: (next: boolean) => void
  getConstraint: () => RasterConstraint | undefined
  /** Centered rectangle mask asset id, registered against the open document. */
  getMaskId: () => MaskAssetId | null
  dispose: () => void
}

/**
 * Minimal demo wiring for the engine-native raster constraint system.
 *
 * Registers a centered rectangle mask asset against the open document and
 * exposes a toggle. While active, the host's stroke + bucket pipelines
 * attach `{ kind: 'mask-ref', maskId }` to their operations and the engine
 * clips committed pixels to the rectangle.
 *
 * The mask covers the central 50% of the document (x = 25%..75%, y =
 * 25%..75%). This is intentionally not coloring-book UI — it is the
 * smallest possible demonstration of the constraint primitive.
 */
export const wireMaskDemo = (deps: {
  engine: DrawingEngine
  /** Optional toggle button. When clicked, flips active state. */
  toggle?: HTMLButtonElement | null
}): MaskDemoHandles => {
  const { engine, toggle } = deps
  let active = false
  let maskId: MaskAssetId | null = null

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
    return maskId
  }

  const onToggle = (): void => {
    setActive(!active)
  }

  const setActive = (next: boolean): void => {
    if (next === active) return
    if (next && !ensureMask()) return
    active = next
    toggle?.classList.toggle('active', active)
    if (toggle) toggle.textContent = active ? 'Mask: on' : 'Mask: off'
  }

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
    dispose: () => {
      toggle?.removeEventListener('click', onToggle)
      if (maskId) {
        engine.releaseRasterMask(maskId)
        maskId = null
      }
    },
  }
}
