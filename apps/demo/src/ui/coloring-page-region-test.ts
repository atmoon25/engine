/**
 * Demo-only "Coloring Page Region Test" panel. Runs an isolated
 * drawing engine on its own canvas, accepts an uploaded coloring-page
 * image, generates a region map, registers it with the engine, and
 * exposes tap-to-fill + brush-inside-region modes.
 *
 * Crucially, the uploaded line art is NEVER modified. The black
 * outlines are rendered in a CSS-positioned overlay above the engine
 * canvas; paint goes underneath. To eliminate white halos at line
 * boundaries, the hidden fill mask is dilated under the line by a
 * small radius — see `coloring-page-mask.ts`. The visible image
 * remains pixel-identical to the upload.
 */

import {
  createDrawingEngine,
  documentId,
  type DrawingEngine,
  type LayerId,
  type RegionMapId,
  type MaskAssetId,
  type StrokeId,
  type NormalizedInputSample,
} from '@drawtopia/engine-core'
import { createWebGLRenderer } from '@drawtopia/engine-renderer-webgl'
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
  findNearestRegion,
  findRepresentativePixelInRegion,
} from '../coloring-page/coloring-page-mask.js'
import { ExpandedMaskCache } from '../coloring-page/coloring-page-cache.js'

const PENCIL_BRUSH_ID = 'coloring-page-pencil'

export type WireColoringPageRegionTestDeps = {
  readonly stage: HTMLCanvasElement
  readonly lineArtOverlay: HTMLCanvasElement
  readonly debugOverlay: HTMLCanvasElement
  readonly fileInput: HTMLInputElement
  readonly sampleButton: HTMLButtonElement
  readonly generateButton: HTMLButtonElement
  readonly clearButton: HTMLButtonElement
  readonly modeSelect: HTMLSelectElement
  /**
   * Tap-fill algorithm selector. `'expanded'` (default) uses the
   * boundary-aware dilated mask via `engine.fillAtPoint` for visibly
   * halo-free fills; `'strict'` uses `engine.fillRegion` to prove the
   * deterministic strict-region path.
   */
  readonly fillModeSelect: HTMLSelectElement
  readonly colorPicker: HTMLInputElement
  readonly alphaInput: HTMLInputElement
  readonly darkInput: HTMLInputElement
  readonly dilationInput: HTMLInputElement
  readonly nearestInput: HTMLInputElement
  readonly statsEl: HTMLElement
  readonly statusEl: HTMLElement
  readonly debugRegionMapToggle: HTMLInputElement
  readonly debugSelectedMaskToggle: HTMLInputElement
  readonly debugExpandedMaskToggle: HTMLInputElement
  readonly debugLineArtToggle: HTMLInputElement
}

export type ColoringPageRegionTestPanel = {
  refresh: () => void
  dispose: () => void
}

type EngineState = {
  readonly engine: DrawingEngine
  readonly layerId: LayerId
  readonly width: number
  readonly height: number
}

type LoadedPage = {
  readonly image: ColoringPageImageInput
  readonly regionData: ColoringPageRegionData
  readonly regionMapId: RegionMapId
  readonly engineState: EngineState
  readonly preprocessTimeMs: number
  /**
   * Pre-computed alpha-keyed view of the uploaded line art. The
   * uploaded image data is NOT modified; this is a derived
   * `ImageData`-shaped buffer where white background pixels become
   * transparent and dark outline pixels stay opaque. Drawn into the
   * overlay canvas above the engine so paint shows through everything
   * but the actual line.
   *
   * Mapping: alpha = 255 - luminance (Rec. 709). RGB is kept as in
   * the original, so a coloring page printed in dark grey or sepia
   * keeps that color — only the white background becomes see-through.
   * Anti-aliased edges fade gracefully via the continuous mapping.
   */
  readonly lineArtAlpha: {
    readonly width: number
    readonly height: number
    readonly data: Uint8ClampedArray
  }
}

const hexToRGBA = (hex: string): { r: number; g: number; b: number; a: number } => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return { r: 0.13, g: 0.13, b: 0.13, a: 1 }
  const v = parseInt(m[1]!, 16)
  return {
    r: ((v >> 16) & 0xff) / 255,
    g: ((v >> 8) & 0xff) / 255,
    b: (v & 0xff) / 255,
    a: 1,
  }
}

/** Stable color per region id for the debug overlay. */
const colorForRegionId = (id: number): [number, number, number] => {
  // Cheap hashed HSL → RGB. Translucent blend is applied at draw time.
  const h = ((id * 137.508) % 360) / 360
  const s = 0.65, l = 0.6
  const k = (n: number) => (n + h * 12) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)]
}

export const wireColoringPageRegionTestPanel = (
  deps: WireColoringPageRegionTestDeps,
): ColoringPageRegionTestPanel => {
  const cache = new ExpandedMaskCache(COLORING_PAGE_REGION_DEFAULTS.maxCachedMasks)
  let loaded: LoadedPage | null = null
  let selectedRegionId = 0
  let expandedMaskAssetId: MaskAssetId | null = null
  // Cache key components used to know if the expanded mask asset
  // currently registered with the engine matches the user's current
  // selection + dilation. When this differs, we re-register.
  let lastAppliedRegionId = 0
  let lastAppliedDilation = -1
  // Tracks the in-flight preprocessing job. A new upload / sample /
  // generate click aborts the previous one before starting another.
  let preprocessAbort: AbortController | null = null
  // Monotonic load id so a late-resolving result from a job that has
  // already been superseded never overwrites the live state.
  let loadSeq = 0
  // While preprocessing, we visually disable the load buttons to make
  // the "you can't start another job mid-flight" rule obvious. The
  // abort path supports overlapping jobs in principle, but the panel
  // UX is clearer with a hard lock.
  let preprocessBusy = false
  const cleanups: Array<() => void> = []

  const setStatus = (msg: string): void => {
    deps.statusEl.textContent = msg
  }

  const setControlsBusy = (busy: boolean): void => {
    preprocessBusy = busy
    deps.fileInput.disabled = busy
    deps.sampleButton.disabled = busy
    deps.generateButton.disabled = busy
    // Clear stays enabled even during preprocess so the user has an
    // explicit "give up" affordance besides waiting.
  }

  const tearDownEngine = (): void => {
    if (!loaded) return
    try { loaded.engineState.engine.dispose() } catch (e) {
      console.warn('[coloring-page] engine dispose failed', e)
    }
  }

  const buildEngineForSize = (width: number, height: number): EngineState => {
    deps.stage.width = width
    deps.stage.height = height
    const renderer = createWebGLRenderer()
    renderer.initialize(deps.stage)
    const engine = createDrawingEngine({ renderer })
    const created = engine.createDocument({
      id: documentId('coloring-page-demo'),
      name: 'Coloring Page',
      size: { width, height },
      background: 'transparent',
    })
    if (!created.ok) throw new Error(`createDocument failed: ${created.error.message}`)
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'Paint' })
    if (!lr.ok) throw new Error(`addLayer failed: ${lr.error.message}`)
    engine.setActiveLayer(lr.value.layerId)
    engine.registerBrush({
      id: PENCIL_BRUSH_ID, name: 'Coloring Pencil',
      stamp: { size: 8, opacity: 1 },
      path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
      shape: { kind: 'circle' },
    })
    engine.applyCameraIntent({ kind: 'zoom_to_fit' })
    engine.requestRender()
    return { engine, layerId: lr.value.layerId, width, height }
  }

  const drawLineArt = (): void => {
    const ctx = deps.lineArtOverlay.getContext('2d')
    if (!ctx) return
    const w = deps.lineArtOverlay.width
    const h = deps.lineArtOverlay.height
    ctx.clearRect(0, 0, w, h)
    if (!loaded) return
    if (!deps.debugLineArtToggle.checked) return
    // Use the pre-computed alpha-keyed view so paint underneath the
    // line art shows through. The original uploaded image is not
    // modified — `lineArtAlpha` is a derived buffer.
    const { lineArtAlpha } = loaded
    if (lineArtAlpha.width !== w || lineArtAlpha.height !== h) {
      // Overlay canvas dimensions drift out of sync with the source —
      // resize them to match before drawing.
      deps.lineArtOverlay.width = lineArtAlpha.width
      deps.lineArtOverlay.height = lineArtAlpha.height
    }
    // `new ImageData(Uint8ClampedArray, ...)` is technically the
    // shorter path, but TS's lib types disagree about whether
    // `Uint8ClampedArray<ArrayBufferLike>` satisfies the constructor's
    // `ImageDataArray` (it accepts `ArrayBuffer` only). We round-trip
    // through `createImageData → set` to dodge that mismatch without
    // an unsafe cast.
    const imageData = ctx.createImageData(lineArtAlpha.width, lineArtAlpha.height)
    imageData.data.set(lineArtAlpha.data)
    ctx.putImageData(imageData, 0, 0)
  }

  const drawDebugOverlay = (): void => {
    const ctx = deps.debugOverlay.getContext('2d')
    if (!ctx) return
    const w = deps.debugOverlay.width
    const h = deps.debugOverlay.height
    ctx.clearRect(0, 0, w, h)
    if (!loaded) return
    const showRegionMap = deps.debugRegionMapToggle.checked
    const showSelected = deps.debugSelectedMaskToggle.checked
    const showExpanded = deps.debugExpandedMaskToggle.checked
    if (!showRegionMap && !showSelected && !showExpanded) return
    const { regionData } = loaded
    const img = ctx.createImageData(w, h)
    const data = img.data
    const total = w * h
    const dilation = Math.max(0, parseInt(deps.dilationInput.value || '0', 10) || 0)
    const expandedForSelected = (showExpanded && selectedRegionId > 0)
      ? buildExpandedRegionMask({ regionData, regionId: selectedRegionId, dilationRadius: dilation })
      : null
    for (let i = 0; i < total; i++) {
      const id = regionData.regionMapData[i]!
      let r = 0, g = 0, b = 0, a = 0
      if (showRegionMap && id > 0) {
        const c = colorForRegionId(id)
        r = c[0]; g = c[1]; b = c[2]; a = 110
      }
      if (showSelected && selectedRegionId > 0 && id === selectedRegionId) {
        r = 255; g = 235; b = 80; a = 180
      }
      if (expandedForSelected && expandedForSelected[i] === 1) {
        r = 80; g = 200; b = 255; a = 130
      }
      const px = i * 4
      data[px] = r; data[px + 1] = g; data[px + 2] = b; data[px + 3] = a
    }
    ctx.putImageData(img, 0, 0)
  }

  const refreshStats = (): void => {
    if (!loaded) {
      deps.statsEl.innerHTML =
        '<span class="cp-stat">No image loaded</span>'
      return
    }
    const sel = selectedRegionId > 0 ? `${selectedRegionId}` : '—'
    deps.statsEl.innerHTML = [
      `<span class="cp-stat">Image <b>${loaded.regionData.imageWidth}×${loaded.regionData.imageHeight}</b></span>`,
      `<span class="cp-stat">Regions <b>${loaded.regionData.regionCount}</b></span>`,
      `<span class="cp-stat">Preprocess <b>${loaded.preprocessTimeMs.toFixed(1)} ms</b></span>`,
      `<span class="cp-stat">Selected <b>${sel}</b></span>`,
      `<span class="cp-stat">Cache <b>${cache.size}/${cache.capacity}</b></span>`,
    ].join('')
  }

  const refresh = (): void => {
    drawLineArt()
    drawDebugOverlay()
    refreshStats()
  }

  const sizeOverlaysToImage = (width: number, height: number): void => {
    deps.lineArtOverlay.width = width
    deps.lineArtOverlay.height = height
    deps.debugOverlay.width = width
    deps.debugOverlay.height = height
  }

  const loadFromImage = async (image: ColoringPageImageInput): Promise<void> => {
    // Cancel any in-flight preprocess from a previous upload / sample
    // / generate click so we don't paint stale region data over the
    // newly-loaded image.
    preprocessAbort?.abort()
    const seq = ++loadSeq
    const abort = new AbortController()
    preprocessAbort = abort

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
    setControlsBusy(true)
    setStatus('Decoding image…')
    const t0 = performance.now()
    let regionData
    try {
      regionData = await preprocessColoringPageImage({
        image,
        alphaThreshold: parseInt(deps.alphaInput.value, 10) || COLORING_PAGE_REGION_DEFAULTS.alphaThreshold,
        darkThreshold: parseInt(deps.darkInput.value, 10) || COLORING_PAGE_REGION_DEFAULTS.darkThreshold,
        connectivity: COLORING_PAGE_REGION_DEFAULTS.connectivity,
        signal: abort.signal,
        onProgress: (p) => {
          // Drop progress updates for superseded jobs so the status
          // line never reflects a load the user has already replaced.
          if (seq !== loadSeq) return
          setStatus(formatPreprocessProgress(p))
        },
      })
    } catch (error) {
      if (seq !== loadSeq) return
      preprocessAbort = null
      setControlsBusy(false)
      const isAbort = (error as { name?: string } | null)?.name === 'AbortError'
        || abort.signal.aborted
      if (isAbort) {
        setStatus('Preprocessing cancelled')
        return
      }
      const message = error instanceof Error ? error.message : String(error)
      setStatus(`Preprocessing failed: ${message}`)
      console.warn('[coloring-page] preprocess failed', error)
      return
    }
    const preprocessTimeMs = performance.now() - t0

    // A fresher request superseded us between the await and now —
    // discard the result rather than racing it with the live job.
    if (seq !== loadSeq || abort.signal.aborted) {
      return
    }

    if (loaded) tearDownEngine()
    cache.clear()
    expandedMaskAssetId = null
    lastAppliedRegionId = 0
    lastAppliedDilation = -1
    selectedRegionId = 0

    sizeOverlaysToImage(w, h)
    const engineState = buildEngineForSize(w, h)
    const reg = engineState.engine.registerRegionMap({
      source: {
        kind: 'uint16-region-map',
        width: w, height: h,
        data: regionData.regionMapData,
      },
      name: 'uploaded-coloring-page',
    })
    if (!reg.ok) {
      setStatus(`Region map registration failed: ${reg.error.message}`)
      try { engineState.engine.dispose() } catch { /* contained */ }
      preprocessAbort = null
      setControlsBusy(false)
      return
    }
    // Build the alpha-keyed line art view once at load time. Drawing
    // the raw image would also paint its white background opaque,
    // covering the engine canvas underneath.
    const lineArtAlpha = buildAlphaKeyedLineArtFromImage(image)
    loaded = {
      image,
      regionData,
      regionMapId: reg.value.regionMapId,
      engineState,
      preprocessTimeMs,
      lineArtAlpha,
    }
    setStatus(`Loaded ${w}×${h} · ${regionData.regionCount} regions · ${preprocessTimeMs.toFixed(1)} ms`)
    refresh()
    preprocessAbort = null
    setControlsBusy(false)
  }

  /**
   * Build (or reuse) the boundary-aware expanded mask for the given
   * region id and current dilation, then make sure the engine has a
   * binary-mask asset registered for it. Returns the asset id.
   */
  const ensureExpandedMaskAsset = (regionId: number): MaskAssetId | null => {
    if (!loaded) return null
    const dilation = Math.max(0, parseInt(deps.dilationInput.value, 10) || 0)
    if (regionId === lastAppliedRegionId && dilation === lastAppliedDilation
        && expandedMaskAssetId !== null) {
      return expandedMaskAssetId
    }
    const cacheKey = {
      version: loaded.regionData.version,
      regionId,
      dilationRadius: dilation,
      width: loaded.regionData.imageWidth,
      height: loaded.regionData.imageHeight,
    }
    let mask = cache.get(cacheKey)
    if (!mask) {
      mask = buildExpandedRegionMask({
        regionData: loaded.regionData, regionId, dilationRadius: dilation,
      })
      cache.set(cacheKey, mask)
    }
    // Release any previous expanded-mask asset and register the new
    // one. Engine ops in flight will already have copied the resolved
    // mask, so a release here is safe.
    if (expandedMaskAssetId) {
      loaded.engineState.engine.releaseRasterMask(expandedMaskAssetId)
      expandedMaskAssetId = null
    }
    const reg = loaded.engineState.engine.registerRasterMask({
      source: {
        kind: 'binary-mask',
        width: loaded.regionData.imageWidth,
        height: loaded.regionData.imageHeight,
        // Defensive copy: registry takes ownership; the cached buffer
        // must not be aliased through the engine.
        data: new Uint8Array(mask),
      },
      name: `expanded-region-${regionId}`,
    })
    if (!reg.ok) {
      console.warn('[coloring-page] registerRasterMask failed', reg.error.message)
      return null
    }
    expandedMaskAssetId = reg.value.maskId
    lastAppliedRegionId = regionId
    lastAppliedDilation = dilation
    return expandedMaskAssetId
  }

  const fillTappedPoint = (docX: number, docY: number): void => {
    if (!loaded) return
    const { regionData } = loaded
    const x = Math.floor(docX), y = Math.floor(docY)
    if (x < 0 || y < 0 || x >= regionData.imageWidth || y >= regionData.imageHeight) return
    let regionId = regionData.regionMapData[y * regionData.imageWidth + x]!
    if (regionId === 0) {
      regionId = findNearestRegion({
        regionData,
        point: { x, y },
        maxRadius: parseInt(deps.nearestInput.value, 10) || COLORING_PAGE_REGION_DEFAULTS.nearestRegionMaxRadius,
      })
    }
    if (regionId === 0) {
      setStatus('No colorable region under tap')
      return
    }
    selectedRegionId = regionId
    const fillMode = deps.fillModeSelect.value === 'strict' ? 'strict' : 'expanded'
    const paint = { kind: 'solid' as const, color: hexToRGBA(deps.colorPicker.value) }
    if (fillMode === 'strict') {
      // Deterministic engine primitive — fills exactly the pixels
      // where regionMapData[i] === regionId. Region 0 (line) and
      // other positive regions are never written, even if the user
      // has the dilation slider cranked up. This produces the
      // diagnostic "halo" you'd expect against anti-aliased line
      // art and is the clearest demonstration of the strict-region
      // contract.
      const r = loaded.engineState.engine.fillRegion({
        regionMapId: loaded.regionMapId,
        regionId,
        paint,
      })
      if (!r.ok) {
        setStatus(`fillRegion failed: ${r.error.code} — ${r.error.message}`)
        return
      }
      const skipped = r.value.skippedReason ? ` (${r.value.skippedReason})` : ''
      setStatus(`fillRegion ${regionId}: ${r.value.changedPixelCount} px${skipped}`)
      refresh()
      return
    }
    // Expanded-mask path: build the boundary-aware dilated mask, hand
    // it to fillAtPoint so paint tucks under the line. The seed is
    // pinned to a representative pixel inside the strict region; the
    // user's tap might have landed on a black line, in which case the
    // mask still allows fill there but the flood needs a known
    // interior anchor.
    const maskId = ensureExpandedMaskAsset(regionId)
    if (!maskId) {
      setStatus('Failed to register expanded mask for region')
      return
    }
    const seed = findRepresentativePixelInRegion(regionData, regionId) ?? { x, y }
    const r = loaded.engineState.engine.fillAtPoint({
      point: { x: seed.x, y: seed.y },
      paint,
      constraint: { kind: 'mask-ref', maskId },
      tolerance: 32,
      connectivity: 'four-way',
    })
    if (!r.ok) {
      setStatus(`Fill failed: ${r.error.message}`)
      return
    }
    setStatus(`Expanded fill region ${regionId} (${r.value.changedPixelCount} px)`)
    refresh()
  }

  // Brush mode pointer streaming. We don't go through the
  // @drawtopia/engine-web input adapter — the test panel only needs
  // simple pointer→engine event translation, not the adapter's
  // multi-touch palm rejection / two-finger gesture / smoothing
  // pipeline. PointerEvents are translated 1:1 into NormalizedInput
  // events at native pressure.
  type ActiveStroke = {
    strokeId: StrokeId
    pointerId: number
  }
  let activeStroke: ActiveStroke | null = null

  const eventToDocPoint = (ev: PointerEvent): { x: number; y: number } => {
    const rect = deps.stage.getBoundingClientRect()
    const sx = (ev.clientX - rect.left) / Math.max(1, rect.width)
    const sy = (ev.clientY - rect.top) / Math.max(1, rect.height)
    if (!loaded) return { x: 0, y: 0 }
    return {
      x: sx * loaded.regionData.imageWidth,
      y: sy * loaded.regionData.imageHeight,
    }
  }

  const samplePointerType = (ev: PointerEvent): 'mouse' | 'pen' | 'touch' | 'unknown' => {
    if (ev.pointerType === 'mouse' || ev.pointerType === 'pen' || ev.pointerType === 'touch') {
      return ev.pointerType
    }
    return 'unknown'
  }

  const buildSample = (
    ev: PointerEvent,
    phase: NormalizedInputSample['phase'],
  ): NormalizedInputSample => {
    const point = eventToDocPoint(ev)
    return {
      pointerId: ev.pointerId,
      pointerType: samplePointerType(ev),
      phase,
      x: point.x,
      y: point.y,
      timestamp: ev.timeStamp,
      // Pen pressure when available; mouse/touch report 0 by default,
      // so substitute a sensible 0.5 to keep brush dynamics happy.
      pressure: ev.pointerType === 'pen' && ev.pressure > 0 ? ev.pressure : 0.5,
      tiltX: ev.tiltX ?? 0,
      tiltY: ev.tiltY ?? 0,
      isPrimary: ev.isPrimary,
    }
  }

  const beginBrushStroke = (ev: PointerEvent, regionId: number, maskId: MaskAssetId): void => {
    if (!loaded) return
    const r = loaded.engineState.engine.beginStroke(
      {
        brushId: PENCIL_BRUSH_ID,
        color: hexToRGBA(deps.colorPicker.value),
        toolMode: 'draw',
        layerId: loaded.engineState.layerId,
        constraint: { kind: 'mask-ref', maskId },
      },
      { kind: 'begin', sample: buildSample(ev, 'begin') },
    )
    if (!r.ok) {
      // Most common cause of `blocked` here: the user pressed in a
      // pixel that the resolved expanded mask doesn't include (e.g.
      // very edge of an isolated region). Surface it visibly so the
      // user can pick a different start point.
      setStatus(`Brush blocked: ${r.error.code} — ${r.error.message}`)
      console.warn('[coloring-page] beginStroke failed', r.error)
      return
    }
    activeStroke = { strokeId: r.value.strokeId, pointerId: ev.pointerId }
    try { deps.stage.setPointerCapture(ev.pointerId) } catch {
      // Some browsers refuse capture for synthesized events; not fatal.
    }
    // Pump the render scheduler so the active-stroke FBO is presented
    // immediately. Subsequent appendInput calls also schedule renders
    // internally, but the first stamp doesn't render until rAF — and
    // a missed first frame on slow machines can look like "nothing
    // happened" to the user.
    loaded.engineState.engine.requestRender()
    setStatus(`Brushing region ${regionId}`)
  }

  const onStagePointerDown = (ev: PointerEvent): void => {
    if (!loaded) return
    const mode = deps.modeSelect.value
    const { x: docX, y: docY } = eventToDocPoint(ev)
    if (mode === 'tap-fill') {
      ev.preventDefault()
      fillTappedPoint(docX, docY)
      return
    }
    if (mode !== 'brush') return
    ev.preventDefault()
    if (activeStroke) return // ignore secondary pointers while a stroke is in flight
    // Resolve which region the brush should be confined to. If the
    // user pressed inside a region, use it; if on a black line, fall
    // back to nearest-region search; otherwise no stroke.
    const { regionData } = loaded
    const xi = Math.floor(docX), yi = Math.floor(docY)
    let regionId = (xi >= 0 && yi >= 0
        && xi < regionData.imageWidth && yi < regionData.imageHeight)
      ? regionData.regionMapData[yi * regionData.imageWidth + xi]!
      : 0
    if (regionId === 0) {
      regionId = findNearestRegion({
        regionData,
        point: { x: docX, y: docY },
        maxRadius: parseInt(deps.nearestInput.value, 10) || COLORING_PAGE_REGION_DEFAULTS.nearestRegionMaxRadius,
      })
    }
    if (regionId === 0) {
      setStatus('No colorable region under brush start')
      return
    }
    selectedRegionId = regionId
    const maskId = ensureExpandedMaskAsset(regionId)
    if (!maskId) {
      setStatus('Failed to register expanded mask for region')
      return
    }
    refreshStats()
    beginBrushStroke(ev, regionId, maskId)
  }

  const onStagePointerMove = (ev: PointerEvent): void => {
    if (!loaded || !activeStroke) return
    if (ev.pointerId !== activeStroke.pointerId) return
    ev.preventDefault()
    // PointerEvent.getCoalescedEvents replays sub-frame samples on
    // browsers that batch input. Falls back to the single event when
    // the API isn't available.
    const events: PointerEvent[] = typeof ev.getCoalescedEvents === 'function'
      ? ev.getCoalescedEvents() as unknown as PointerEvent[]
      : []
    const samples = (events.length > 0 ? events : [ev])
      .map(e => buildSample(e, 'move'))
    const r = loaded.engineState.engine.appendInput(
      activeStroke.strokeId,
      { kind: 'move', samples },
    )
    if (!r.ok) {
      // appendInput failure cancels the stroke — clean up the active
      // session and release pointer capture.
      console.warn('[coloring-page] appendInput failed', r.error.message)
      endBrushStroke(ev, /*cancel*/ true)
      return
    }
    // Belt-and-braces render pump. appendInput already schedules a
    // render when stamps are emitted, but pumping unconditionally
    // makes sure no in-flight pointermove gets lost while the panel
    // is fighting other rAF traffic.
    loaded.engineState.engine.requestRender()
  }

  const endBrushStroke = (ev: PointerEvent, cancel: boolean): void => {
    if (!loaded || !activeStroke) return
    if (ev.pointerId !== activeStroke.pointerId) return
    const id = activeStroke.strokeId
    activeStroke = null
    try { deps.stage.releasePointerCapture(ev.pointerId) } catch { /* contained */ }
    if (cancel) {
      loaded.engineState.engine.cancelStroke(id)
      return
    }
    const r = loaded.engineState.engine.finalizeStroke(
      id,
      { kind: 'end', sample: buildSample(ev, 'end') },
    )
    if (!r.ok) {
      console.warn('[coloring-page] finalizeStroke failed', r.error.message)
      loaded.engineState.engine.cancelStroke(id)
      return
    }
    loaded.engineState.engine.requestRender()
  }

  const onStagePointerUp = (ev: PointerEvent): void => {
    if (!activeStroke) return
    ev.preventDefault()
    endBrushStroke(ev, false)
  }

  const onStagePointerCancel = (ev: PointerEvent): void => {
    if (!activeStroke) return
    endBrushStroke(ev, true)
  }

  const onSampleClick = (): void => {
    if (preprocessBusy) return
    void loadFromImage(buildSampleColoringPageCanvas())
  }

  const onFileChange = (): void => {
    const file = deps.fileInput.files?.[0]
    if (!file) return
    if (preprocessBusy) return
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      void loadFromImage(img).finally(() => URL.revokeObjectURL(url))
    }
    img.onerror = () => {
      setStatus('Failed to decode image.')
      URL.revokeObjectURL(url)
    }
    img.src = url
  }

  const onGenerateClick = (): void => {
    if (!loaded) return
    if (preprocessBusy) return
    void loadFromImage(loaded.image)
  }

  const onClearClick = (): void => {
    unloadPage()
  }

  const unloadPage = (): void => {
    // Cancel any in-flight preprocessing first so its result doesn't
    // re-populate `loaded` immediately after we tear it down.
    if (preprocessAbort) {
      preprocessAbort.abort()
      preprocessAbort = null
    }
    loadSeq++
    setControlsBusy(false)
    if (!loaded) {
      setStatus('No image loaded.')
      const ctx0 = deps.lineArtOverlay.getContext('2d')
      if (ctx0) ctx0.clearRect(0, 0, deps.lineArtOverlay.width, deps.lineArtOverlay.height)
      const dctx0 = deps.debugOverlay.getContext('2d')
      if (dctx0) dctx0.clearRect(0, 0, deps.debugOverlay.width, deps.debugOverlay.height)
      refreshStats()
      return
    }
    cache.clear()
    expandedMaskAssetId = null
    lastAppliedRegionId = 0
    lastAppliedDilation = -1
    tearDownEngine()
    loaded = null
    selectedRegionId = 0
    setStatus('No image loaded.')
    const ctx = deps.lineArtOverlay.getContext('2d')
    if (ctx) ctx.clearRect(0, 0, deps.lineArtOverlay.width, deps.lineArtOverlay.height)
    const dctx = deps.debugOverlay.getContext('2d')
    if (dctx) dctx.clearRect(0, 0, deps.debugOverlay.width, deps.debugOverlay.height)
    refreshStats()
  }

  // Wiring + cleanup tracking ------------------------------------------------
  deps.fileInput.addEventListener('change', onFileChange)
  cleanups.push(() => deps.fileInput.removeEventListener('change', onFileChange))
  deps.sampleButton.addEventListener('click', onSampleClick)
  cleanups.push(() => deps.sampleButton.removeEventListener('click', onSampleClick))
  deps.generateButton.addEventListener('click', onGenerateClick)
  cleanups.push(() => deps.generateButton.removeEventListener('click', onGenerateClick))
  deps.clearButton.addEventListener('click', onClearClick)
  cleanups.push(() => deps.clearButton.removeEventListener('click', onClearClick))
  deps.stage.addEventListener('pointerdown', onStagePointerDown)
  cleanups.push(() => deps.stage.removeEventListener('pointerdown', onStagePointerDown))
  deps.stage.addEventListener('pointermove', onStagePointerMove)
  cleanups.push(() => deps.stage.removeEventListener('pointermove', onStagePointerMove))
  deps.stage.addEventListener('pointerup', onStagePointerUp)
  cleanups.push(() => deps.stage.removeEventListener('pointerup', onStagePointerUp))
  deps.stage.addEventListener('pointercancel', onStagePointerCancel)
  cleanups.push(() => deps.stage.removeEventListener('pointercancel', onStagePointerCancel))

  for (const t of [
    deps.debugRegionMapToggle, deps.debugSelectedMaskToggle,
    deps.debugExpandedMaskToggle, deps.debugLineArtToggle,
  ]) {
    const fn = (): void => refresh()
    t.addEventListener('change', fn)
    cleanups.push(() => t.removeEventListener('change', fn))
  }
  for (const t of [deps.dilationInput, deps.nearestInput]) {
    const fn = (): void => { /* takes effect on next fill */ refresh() }
    t.addEventListener('input', fn)
    cleanups.push(() => t.removeEventListener('input', fn))
  }

  setStatus('No image loaded.')
  refreshStats()

  return {
    refresh,
    dispose: () => {
      for (const off of cleanups) {
        try { off() } catch { /* contained */ }
      }
      cleanups.length = 0
      unloadPage()
    },
  }
}
