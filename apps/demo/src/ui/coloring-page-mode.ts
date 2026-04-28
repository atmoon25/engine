/**
 * Coloring-page mode for the **main demo canvas**. Wires the engine's
 * region-map + raster-mask primitives into the existing toolbar so
 * any brush, the eraser, or the bucket can paint on a loaded
 * black-and-white line-art image with proper region clipping.
 *
 * Pipeline:
 *   user clicks "Coloring page" → file picker (or built-in sample) →
 *   close current document → open fresh document sized to the image,
 *   register region map → attach alpha-keyed line-art overlay above
 *   the main stage canvas.
 *
 * On every pointerdown captured before the engine's input adapter:
 *   resolve regionId at the press point (or via findNearestRegion if
 *   the press landed on a black line) → build / reuse expanded mask
 *   → register the mask as a raster-mask asset → cache the
 *   `{ kind: 'mask-ref', maskId }` constraint for `getConstraint()` to
 *   return.
 *
 * The main demo's existing brush, color, size, and tool toolbar all
 * continue to work — strokes / fills just pick up the constraint
 * automatically through the existing `getStrokeConstraint` /
 * `getConstraint` plumbing.
 */

import {
  documentId,
  type DrawingEngine,
  type RasterConstraint,
  type RegionMapId,
  type MaskAssetId,
  type LayerId,
  type ViewportState,
} from '@drawtopia/engine-core'
import {
  COLORING_PAGE_REGION_DEFAULTS,
  type ColoringPageRegionData,
} from '../coloring-page/coloring-page-region-detection.js'
import {
  buildAlphaKeyedLineArtFromImage,
  buildSampleColoringPageCanvas,
  preprocessColoringPageImage,
  type ColoringPageImageInput,
} from '../coloring-page/coloring-page-region-preprocessor.js'
import {
  formatPreprocessProgress,
} from '../coloring-page/coloring-page-region-worker-client.js'
import {
  buildExpandedRegionMask,
} from '../coloring-page/coloring-page-mask.js'
import { ExpandedMaskCache } from '../coloring-page/coloring-page-cache.js'
import {
  resolveRegionBrushLock, buildBlockingMask,
} from '../coloring-page/region-brush-lock.js'

export type ColoringPageModeHandles = {
  isActive: () => boolean
  /**
   * Constraint provider for non-stroke tools (bucket / region fill /
   * mask demo passthrough). Always returns the press-point region
   * constraint when a coloring page is loaded — independent of the
   * brush-lock toggle, since the toggle is brush-specific. Returns
   * undefined when mode is off.
   */
  getConstraint: () => RasterConstraint | undefined
  /**
   * Constraint provider specifically for stroke begins. Returns the
   * same press-point region constraint as {@link getConstraint} when
   * the brush-lock toggle is on; returns undefined when the toggle
   * is off so strokes paint freely on the paint layer (the line-art
   * overlay still sits on top, so the page still looks the same).
   */
  getStrokeConstraint: () => RasterConstraint | undefined
  /**
   * Region id selected at the most recent pointerdown, or 0 when no
   * region is selected (mode off, no press yet, or last press
   * resolved to a black-line / off-document area). Useful for status
   * text.
   */
  getSelectedRegionId: () => number
  /**
   * True when the host's brush-lock toggle is currently on AND a
   * coloring page is loaded. Returns false when mode is off entirely.
   */
  isRegionLockEnabled: () => boolean
  /** Imperative load (e.g. wired to a sample button). */
  loadImage: (image: ColoringPageImageInput) => Promise<void>
  /** Reset to a blank default document (drops region map + overlay). */
  exit: () => void
  dispose: () => void
}

export type WireColoringPageModeDeps = {
  readonly engine: DrawingEngine
  readonly stage: HTMLCanvasElement
  /** "Load coloring page (file)" button. */
  readonly loadButton: HTMLButtonElement
  /** "Load sample" button. */
  readonly sampleButton: HTMLButtonElement
  /** "Exit coloring page" button. */
  readonly exitButton: HTMLButtonElement
  /** Hidden file input element. */
  readonly fileInput: HTMLInputElement
  /** Optional indicator element to show the active region id / status. */
  readonly statusEl?: HTMLElement | null
  /**
   * Predicate gating whether each pointerdown converts the press
   * point's region into a stroke constraint. When this returns false,
   * `getConstraint()` returns undefined so the stroke paints freely
   * (the line-art overlay is still on top, so the page still looks
   * like a coloring page). Defaults to "always on" so existing hosts
   * keep their previous behavior.
   */
  readonly isRegionLockEnabled?: () => boolean
  /**
   * Hook called when the host's existing document needs to be
   * recreated. v1 closes/opens silently; the host can use this to
   * persist or warn before the swap. Optional.
   */
  readonly onBeforeReplaceDocument?: () => void
}

type LoadedPage = {
  readonly image: ColoringPageImageInput
  readonly regionData: ColoringPageRegionData
  readonly regionMapId: RegionMapId
  readonly layerId: LayerId
  readonly width: number
  readonly height: number
  /** Pre-keyed RGBA so the overlay never shows the white background. */
  readonly lineArtAlpha: {
    readonly width: number
    readonly height: number
    readonly data: Uint8ClampedArray
  }
}

const DEFAULT_DOC_SIZE = { width: 1600, height: 1000 } as const

export const wireColoringPageMode = (deps: WireColoringPageModeDeps): ColoringPageModeHandles => {
  const { engine, stage } = deps
  const cache = new ExpandedMaskCache(COLORING_PAGE_REGION_DEFAULTS.maxCachedMasks)
  let loaded: LoadedPage | null = null
  /** Constraint cached at the most recent pointerdown — what `getConstraint` returns. */
  let currentConstraint: RasterConstraint | undefined = undefined
  /**
   * Region id selected at the most recent pointerdown. 0 means "no
   * region currently selected" (e.g. the user pressed in white space
   * with the lock toggle on, or the lock toggle is off). Exposed via
   * {@link ColoringPageModeHandles.getSelectedRegionId} for status UIs.
   */
  let selectedRegionId = 0
  /** Last-applied {regionId, dilation} so we don't re-register the same mask. */
  let appliedRegionId = 0
  let appliedDilation = -1
  let appliedMaskAssetId: MaskAssetId | null = null
  const isLockEnabled = (): boolean => {
    if (!loaded) return false
    return deps.isRegionLockEnabled ? deps.isRegionLockEnabled() : true
  }
  // Tracks the currently in-flight preprocessing job. Loading another
  // image (or exiting the mode) aborts whatever is running so we
  // don't replace the host's document with a stale preprocess result.
  let preprocessAbort: AbortController | null = null
  // Monotonic load id so a late result from a superseded job is
  // ignored. The current document is left alone until the live
  // preprocess succeeds — no premature `closeDocument()`.
  let loadSeq = 0

  const cleanups: Array<() => void> = []

  const setStatus = (msg: string): void => {
    if (deps.statusEl) deps.statusEl.textContent = msg
  }

  // -------------------------------------------------------------------------
  // Alpha-keyed line-art overlay. Sized in CSS to match the stage in
  // viewport space, identical to how `mask-demo.ts` positions its
  // dashed outline. Uses `image-rendering: pixelated` so the line art
  // stays crisp at any zoom.
  const overlay = document.createElement('canvas')
  overlay.className = 'coloring-page-line-overlay'
  overlay.style.cssText = [
    'position:absolute',
    'pointer-events:none',
    'image-rendering:pixelated',
    'z-index:6', // above mask-demo dashed outline (z-index:5)
    'display:none',
  ].join(';')
  const mountTarget = stage.parentElement ?? document.body
  mountTarget.appendChild(overlay)

  const docToViewportPx = (
    state: ViewportState, x: number, y: number,
  ): { px: number; py: number } => {
    const c = Math.cos(state.rotation), s = Math.sin(state.rotation), k = state.scale
    const px = (c * k) * x + (-s * k) * y + state.translation.x
    const py = (s * k) * x + (c * k) * y + state.translation.y
    return { px, py }
  }

  const refreshOverlayPosition = (): void => {
    if (!loaded) {
      overlay.style.display = 'none'
      return
    }
    const stageRect = stage.getBoundingClientRect()
    const parentRect = mountTarget.getBoundingClientRect()
    const state = engine.getViewport()
    const offsetX = stageRect.left - parentRect.left
    const offsetY = stageRect.top - parentRect.top
    const tl = docToViewportPx(state, 0, 0)
    const br = docToViewportPx(state, loaded.width, loaded.height)
    const x = Math.min(tl.px, br.px)
    const y = Math.min(tl.py, br.py)
    const w = Math.abs(br.px - tl.px)
    const h = Math.abs(br.py - tl.py)
    overlay.style.left = `${offsetX + x}px`
    overlay.style.top = `${offsetY + y}px`
    overlay.style.width = `${w}px`
    overlay.style.height = `${h}px`
    overlay.style.display = 'block'
  }

  const drawOverlayBitmap = (): void => {
    if (!loaded) return
    overlay.width = loaded.lineArtAlpha.width
    overlay.height = loaded.lineArtAlpha.height
    const ctx = overlay.getContext('2d')
    if (!ctx) return
    const imageData = ctx.createImageData(loaded.lineArtAlpha.width, loaded.lineArtAlpha.height)
    imageData.data.set(loaded.lineArtAlpha.data)
    ctx.putImageData(imageData, 0, 0)
  }

  const offViewport = engine.on('viewport_changed', () => refreshOverlayPosition())
  const offDocument = engine.on('document_changed', () => refreshOverlayPosition())
  cleanups.push(offViewport, offDocument)

  const ro = new ResizeObserver(() => refreshOverlayPosition())
  ro.observe(stage)
  cleanups.push(() => ro.disconnect())
  const onScroll = (): void => refreshOverlayPosition()
  window.addEventListener('scroll', onScroll, { passive: true })
  cleanups.push(() => window.removeEventListener('scroll', onScroll))

  // -------------------------------------------------------------------------
  // Pointerdown interceptor. Listens in CAPTURE phase so it runs
  // before the @drawtopia/engine-web input adapter starts a stroke;
  // updates `currentConstraint` so `getConstraint()` returns the
  // expanded mask for the region the user pressed in.
  const ensureExpandedMaskAsset = (regionId: number): MaskAssetId | null => {
    if (!loaded) return null
    const dilation = COLORING_PAGE_REGION_DEFAULTS.maskDilationRadius
    if (regionId === appliedRegionId && dilation === appliedDilation && appliedMaskAssetId) {
      return appliedMaskAssetId
    }
    const cacheKey = {
      version: loaded.regionData.version,
      regionId,
      dilationRadius: dilation,
      width: loaded.width,
      height: loaded.height,
    }
    let mask = cache.get(cacheKey)
    if (!mask) {
      mask = buildExpandedRegionMask({
        regionData: loaded.regionData, regionId, dilationRadius: dilation,
      })
      cache.set(cacheKey, mask)
    }
    if (appliedMaskAssetId) {
      engine.releaseRasterMask(appliedMaskAssetId)
      appliedMaskAssetId = null
    }
    const reg = engine.registerRasterMask({
      source: {
        kind: 'binary-mask',
        width: loaded.width,
        height: loaded.height,
        // Defensive copy: the cached buffer must not be aliased into
        // the engine's registry.
        data: new Uint8Array(mask),
      },
      name: `coloring-page-region-${regionId}`,
    })
    if (!reg.ok) {
      console.warn('[coloring-page-mode] registerRasterMask failed', reg.error.message)
      return null
    }
    appliedRegionId = regionId
    appliedDilation = dilation
    appliedMaskAssetId = reg.value.maskId
    return appliedMaskAssetId
  }

  const onPointerDownCapture = (ev: PointerEvent): void => {
    if (!loaded) {
      currentConstraint = undefined
      selectedRegionId = 0
      return
    }
    // Translate client → document. The engine's viewport may be panned
    // / zoomed, so we go through the inverse transform instead of the
    // bounding-rect ratio used in the panel's isolated engine (which
    // has no pan/zoom of its own).
    const stageRect = stage.getBoundingClientRect()
    const vpx = ev.clientX - stageRect.left
    const vpy = ev.clientY - stageRect.top
    const state = engine.getViewport()
    // Inverse 2D affine: docX = ((vpx - tx) * d - (vpy - ty) * c) / det,
    //                    docY = ((vpy - ty) * a - (vpx - tx) * b) / det
    // For viewport state with rotation r and scale k, the matrix is
    //   [a b]   [ c*k  -s*k]
    //   [c d] = [ s*k   c*k]
    // det = k². Inverse rotation is just the negative angle.
    const c = Math.cos(state.rotation), s = Math.sin(state.rotation), k = state.scale
    const dx = vpx - state.translation.x
    const dy = vpy - state.translation.y
    const docX = (c * dx + s * dy) / k
    const docY = (-s * dx + c * dy) / k

    // Always resolve the region under the press point — the brush-lock
    // toggle only gates *strokes* (`getStrokeConstraint`), not other
    // tools that read the coloring-page constraint. Bucket fills must
    // stay region-locked regardless of the brush toggle, otherwise a
    // tap with the toggle off would flood the whole page (the line
    // art is an overlay canvas, not paint pixels — there is nothing
    // for an engine flood-fill to stop at).
    const decision = resolveRegionBrushLock({
      regionData: loaded.regionData,
      point: { x: docX, y: docY },
      lockEnabled: true,
    })
    // The 'free' branch only fires when `lockEnabled` is false; we
    // hard-code true above, so the helper can never return it here.
    // Treat it as a defensive no-op so the type narrowing is exhaustive.
    if (decision.kind === 'free') {
      currentConstraint = undefined
      selectedRegionId = 0
      return
    }

    if (decision.kind === 'block') {
      // No colorable region under the press — register an all-zero
      // mask so `mask-ref` blocks every pixel and the engine refuses
      // both strokes and fills. Silently flooding outside any region
      // is the explicit anti-goal.
      if (appliedMaskAssetId) {
        engine.releaseRasterMask(appliedMaskAssetId)
        appliedMaskAssetId = null
      }
      const reg = engine.registerRasterMask({
        source: {
          kind: 'binary-mask',
          width: loaded.width, height: loaded.height,
          data: buildBlockingMask(loaded.regionData),
        },
        name: 'coloring-page-empty',
      })
      if (reg.ok) {
        appliedMaskAssetId = reg.value.maskId
        appliedRegionId = 0
        appliedDilation = COLORING_PAGE_REGION_DEFAULTS.maskDilationRadius
        currentConstraint = { kind: 'mask-ref', maskId: reg.value.maskId }
        selectedRegionId = 0
        setStatus('Select a region first — operation blocked')
      } else {
        currentConstraint = undefined
        selectedRegionId = 0
      }
      return
    }

    // decision.kind === 'paint'
    const maskId = ensureExpandedMaskAsset(decision.regionId)
    if (!maskId) {
      currentConstraint = undefined
      selectedRegionId = 0
      return
    }
    currentConstraint = { kind: 'mask-ref', maskId }
    selectedRegionId = decision.regionId
    const lockSuffix = isLockEnabled() ? '' : ' (brush lock off)'
    setStatus(`Region ${decision.regionId} selected${lockSuffix}`)
  }

  // CAPTURE phase so we resolve before the input adapter triggers
  // beginStroke / fillAtPoint with `getStrokeConstraint`.
  stage.addEventListener('pointerdown', onPointerDownCapture, { capture: true })
  cleanups.push(() => stage.removeEventListener('pointerdown', onPointerDownCapture, { capture: true }))

  // -------------------------------------------------------------------------
  // Public lifecycle.
  const tearDownPage = (): void => {
    if (!loaded) return
    if (appliedMaskAssetId) {
      engine.releaseRasterMask(appliedMaskAssetId)
      appliedMaskAssetId = null
    }
    appliedRegionId = 0
    appliedDilation = -1
    cache.clear()
    currentConstraint = undefined
    selectedRegionId = 0
    loaded = null
  }

  const loadImage = async (image: ColoringPageImageInput): Promise<void> => {
    // Cancel any preprocess from a previous load attempt before
    // starting another. The current document stays untouched until
    // the new preprocess actually succeeds — that's the UX safety
    // contract here.
    preprocessAbort?.abort()
    const seq = ++loadSeq
    const abort = new AbortController()
    preprocessAbort = abort

    setStatus('Decoding image…')
    const w = image instanceof HTMLImageElement
      ? (image.naturalWidth || image.width)
      : image.width
    const h = image instanceof HTMLImageElement
      ? (image.naturalHeight || image.height)
      : image.height
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
      setStatus('Image has invalid dimensions.')
      if (seq === loadSeq) preprocessAbort = null
      return
    }
    const t0 = performance.now()
    let regionData
    try {
      regionData = await preprocessColoringPageImage({
        image,
        signal: abort.signal,
        onProgress: (p) => {
          if (seq !== loadSeq) return
          setStatus(formatPreprocessProgress(p))
        },
      })
    } catch (error) {
      if (seq !== loadSeq) return
      preprocessAbort = null
      const isAbort = (error as { name?: string } | null)?.name === 'AbortError'
        || abort.signal.aborted
      if (isAbort) {
        // Preserve whatever document is currently loaded. We never
        // touched it on the cancelled path, so this is a no-op for
        // engine state.
        setStatus('Preprocessing cancelled')
        return
      }
      const message = error instanceof Error ? error.message : String(error)
      setStatus(`Preprocessing failed: ${message}`)
      console.warn('[coloring-page-mode] preprocess failed', error)
      return
    }
    const lineArtAlpha = buildAlphaKeyedLineArtFromImage(image)
    const elapsed = performance.now() - t0

    // Stale: another load took over while we were awaiting. Drop the
    // result; the live job will replace the document.
    if (seq !== loadSeq || abort.signal.aborted) return

    deps.onBeforeReplaceDocument?.()
    tearDownPage()

    // Replace the open document with one sized to the image. Engine
    // requires region map dimensions to match the document exactly.
    const close = engine.closeDocument()
    if (!close.ok) {
      setStatus(`Could not close current document: ${close.error.message}`)
      preprocessAbort = null
      return
    }
    const open = engine.createDocument({
      id: documentId('coloring-page-host'),
      name: 'Coloring Page',
      size: { width: w, height: h },
      background: { r: 1, g: 1, b: 1, a: 1 },
    })
    if (!open.ok) {
      setStatus(`createDocument failed: ${open.error.message}`)
      preprocessAbort = null
      return
    }
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'Paint' })
    if (!lr.ok) {
      setStatus(`addLayer failed: ${lr.error.message}`)
      preprocessAbort = null
      return
    }
    engine.setActiveLayer(lr.value.layerId)
    const reg = engine.registerRegionMap({
      source: {
        kind: 'uint16-region-map',
        width: w, height: h,
        data: regionData.regionMapData,
      },
      name: 'coloring-page-host',
    })
    if (!reg.ok) {
      setStatus(`registerRegionMap failed: ${reg.error.message}`)
      preprocessAbort = null
      return
    }
    loaded = {
      image, regionData,
      regionMapId: reg.value.regionMapId,
      layerId: lr.value.layerId,
      width: w, height: h,
      lineArtAlpha,
    }
    drawOverlayBitmap()
    refreshOverlayPosition()
    engine.applyCameraIntent({ kind: 'zoom_to_fit' })
    engine.requestRender()
    setStatus(`Loaded ${w}×${h} · ${regionData.regionCount} regions · ${elapsed.toFixed(1)} ms`)
    preprocessAbort = null
  }

  const exit = (): void => {
    // Cancel any in-flight preprocessing so it doesn't try to swap
    // the document we're about to recreate as the blank default.
    if (preprocessAbort) {
      preprocessAbort.abort()
      preprocessAbort = null
    }
    loadSeq++
    tearDownPage()
    overlay.style.display = 'none'
    setStatus('Off')
    // Restore a blank default document so the toolbar doesn't sit
    // pointing at a closed engine. The host can replace this with
    // whatever default it wants via `onBeforeReplaceDocument`.
    deps.onBeforeReplaceDocument?.()
    const close = engine.closeDocument()
    if (!close.ok && close.error.code !== 'invalid_state') {
      console.warn('[coloring-page-mode] closeDocument', close.error)
    }
    const open = engine.createDocument({
      id: documentId('demo-default'),
      name: 'Demo',
      size: DEFAULT_DOC_SIZE,
      background: { r: 1, g: 1, b: 1, a: 1 },
    })
    if (!open.ok) {
      console.warn('[coloring-page-mode] createDocument restore', open.error)
      return
    }
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'Paint' })
    if (lr.ok) engine.setActiveLayer(lr.value.layerId)
    engine.applyCameraIntent({ kind: 'zoom_to_fit' })
    engine.requestRender()
  }

  // Wire the buttons.
  const onLoadClick = (): void => {
    deps.fileInput.click()
  }
  const onFileChange = (): void => {
    const file = deps.fileInput.files?.[0]
    if (!file) return
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      void loadImage(img).finally(() => URL.revokeObjectURL(url))
    }
    img.onerror = () => {
      setStatus('Failed to decode image.')
      URL.revokeObjectURL(url)
    }
    img.src = url
  }
  const onSampleClick = (): void => {
    void loadImage(buildSampleColoringPageCanvas())
  }
  const onExitClick = (): void => exit()

  deps.loadButton.addEventListener('click', onLoadClick)
  cleanups.push(() => deps.loadButton.removeEventListener('click', onLoadClick))
  deps.fileInput.addEventListener('change', onFileChange)
  cleanups.push(() => deps.fileInput.removeEventListener('change', onFileChange))
  deps.sampleButton.addEventListener('click', onSampleClick)
  cleanups.push(() => deps.sampleButton.removeEventListener('click', onSampleClick))
  deps.exitButton.addEventListener('click', onExitClick)
  cleanups.push(() => deps.exitButton.removeEventListener('click', onExitClick))

  setStatus('Off')

  return {
    isActive: () => loaded !== null,
    getConstraint: () => loaded ? currentConstraint : undefined,
    getStrokeConstraint: () => {
      if (!loaded) return undefined
      // Brush-lock toggle off → strokes paint freely. Bucket / fill
      // tools keep using `getConstraint` so they stay region-locked.
      if (!isLockEnabled()) return undefined
      return currentConstraint
    },
    getSelectedRegionId: () => loaded ? selectedRegionId : 0,
    isRegionLockEnabled: () => isLockEnabled(),
    loadImage,
    exit,
    dispose: () => {
      // Abort any preprocessing first so its result can't try to
      // mutate engine state after teardown.
      if (preprocessAbort) {
        preprocessAbort.abort()
        preprocessAbort = null
      }
      loadSeq++
      for (const off of cleanups) {
        try { off() } catch { /* contained */ }
      }
      cleanups.length = 0
      tearDownPage()
      overlay.remove()
    },
  }
}
