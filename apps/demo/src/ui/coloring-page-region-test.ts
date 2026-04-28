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
  COLORING_PAGE_REGION_CLEANUP_DEFAULTS,
  analyzeRegionMap,
  cleanupRegionMap,
  createDrawingEngine,
  documentId,
  type DrawingEngine,
  type LayerId,
  type RegionMapId,
  type MaskAssetId,
  type PaintImageAssetId,
  type RegionMapStats,
  type StrokeId,
  type NormalizedInputSample,
  type PaintSource,
  type ColorRGBA,
  type Rect,
  type ProceduralPatternKind,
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
  /**
   * Secondary color picker for two-color gradients (linear, radial).
   * Ignored when the fill style is `solid` or `rainbow`.
   */
  readonly colorBPicker: HTMLInputElement
  /**
   * Fill style selector — `solid`, `linear`, `radial`, `rainbow`. Drives
   * which `PaintSource` shape we hand to the engine on tap-fill.
   */
  readonly fillStyleSelect: HTMLSelectElement
  /**
   * Direction for linear and rainbow gradients — `vertical`,
   * `horizontal`, `diagonal`. Ignored for radial / solid.
   */
  readonly gradientDirectionSelect: HTMLSelectElement
  /**
   * `region` (default) — gradient endpoints derived from the tapped
   * region's bounding box for a region-local look. `document` —
   * endpoints span the entire document so adjacent regions share one
   * continuous gradient.
   */
  readonly gradientScopeSelect: HTMLSelectElement
  /** Pattern feature size (procedural). */
  readonly patternSizeInput: HTMLInputElement
  /** Pattern tile period (procedural). */
  readonly patternSpacingInput: HTMLInputElement
  /** Pattern rotation in degrees (demo converts to radians). */
  readonly patternAngleInput: HTMLInputElement
  /** Pattern alpha multiplier in [0, 1]. */
  readonly patternOpacityInput: HTMLInputElement
  /** File input for the image-texture fill style. */
  readonly patternImageInput: HTMLInputElement
  /** Status element that reports the registered texture's dimensions. */
  readonly patternImageStatusEl: HTMLElement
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
  // --- Region cleanup controls ---
  /**
   * "Merge tiny regions" toggle. When checked, Apply Cleanup runs the
   * tiny-region merger; when unchecked, Apply Cleanup only renumbers.
   * Either way, cleanup runs only on click.
   */
  readonly cleanupMergeToggle: HTMLInputElement
  readonly cleanupMinPixelsInput: HTMLInputElement
  readonly cleanupMergeRadiusInput: HTMLInputElement
  readonly cleanupMaxAutoMergeInput: HTMLInputElement
  readonly cleanupApplyButton: HTMLButtonElement
  readonly cleanupResetButton: HTMLButtonElement
  readonly cleanupHighlightTinyToggle: HTMLInputElement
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
  /**
   * Pristine region data straight out of preprocessing. Region cleanup
   * never mutates this — clicking "Reset to Original Regions"
   * re-registers it with the engine. Tap-fill / brush use the
   * `activeRegionData` field instead.
   */
  readonly originalRegionData: ColoringPageRegionData
  /**
   * Currently-active region data, possibly the result of a cleanup
   * pass. This is what gets registered with the engine and what
   * tap-fill / brush-inside-region resolve against. `originalRegionData`
   * is preserved so the user can compare before/after and reset.
   */
  activeRegionData: ColoringPageRegionData
  /**
   * Stats for the original region map. Re-analyzed when the user
   * tweaks the "Min region size" knob so the tiny-region count and
   * the highlight overlay reflect the threshold *before* the user
   * commits to a cleanup pass. The region map itself is never
   * mutated; only the threshold-derived flags are recomputed.
   */
  originalStats: RegionMapStats
  /** Stats for `activeRegionData` — refreshed on every cleanup apply. */
  activeStats: RegionMapStats
  /**
   * `true` once a cleanup pass has been applied since the last load.
   * Drives the Reset button's enabled state and the "merged" stat.
   */
  cleanupApplied: boolean
  /** Tiny regions merged by the most recent cleanup run; 0 otherwise. */
  lastMergedCount: number
  regionMapId: RegionMapId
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

type FillStyle =
  | 'solid' | 'linear' | 'radial' | 'rainbow'
  | 'dots' | 'stripes' | 'checker' | 'stars' | 'paper-grain'
  | 'image'
type GradientDirection = 'vertical' | 'horizontal' | 'diagonal'
type GradientScope = 'region' | 'document'

const parseFillStyle = (v: string): FillStyle => {
  switch (v) {
    case 'linear':
    case 'radial':
    case 'rainbow':
    case 'dots':
    case 'stripes':
    case 'checker':
    case 'stars':
    case 'paper-grain':
    case 'image':
      return v
    default:
      return 'solid'
  }
}

const parseGradientDirection = (v: string): GradientDirection =>
  (v === 'horizontal' || v === 'diagonal') ? v : 'vertical'

const parseGradientScope = (v: string): GradientScope =>
  v === 'document' ? 'document' : 'region'

type ProceduralFillStyle = 'dots' | 'stripes' | 'checker' | 'stars' | 'paper-grain'

const PROCEDURAL_PATTERN_STYLES: Readonly<Record<ProceduralFillStyle, ProceduralPatternKind>> = {
  dots: 'dots',
  stripes: 'stripes',
  checker: 'checker',
  stars: 'stars',
  'paper-grain': 'paper-grain',
}

const isProceduralStyle = (v: FillStyle): v is ProceduralFillStyle => (
  v === 'dots' || v === 'stripes' || v === 'checker'
    || v === 'stars' || v === 'paper-grain'
)

type PatternControls = {
  readonly size: number
  readonly spacing: number
  /** Angle in **degrees** as entered by the user. Converted to radians. */
  readonly angleDeg: number
  readonly opacity: number
  /** When `style === 'image'`, the registered paint image id. */
  readonly imageId: PaintImageAssetId | null
}

/**
 * Demo-only helper. Build a `PaintSource` for the tapped region with
 * the chosen style, colors, direction, scope, and pattern controls.
 * Lives in the demo (not in core) per the spec — region-local
 * convenience must not leak into engine fill semantics.
 *
 * For `region` scope, gradient endpoints are derived from the region
 * bounding box so the gradient looks contained inside the region. For
 * `document` scope, endpoints span the whole document — multiple
 * regions filled with the same source share one continuous paint.
 *
 * Pattern / image fills also honor `scope`: in `region` scope the
 * `transform.translate` is set to the region origin so the tile
 * grid restarts inside each region; in `document` scope the
 * transform is identity and adjacent regions share one continuous
 * tile grid.
 *
 * Returns `null` for image-pattern when no texture has been
 * uploaded yet — the caller surfaces a status message rather than
 * filing a useless engine call.
 */
const buildPaintSourceForRegion = (params: {
  readonly style: FillStyle
  readonly direction: GradientDirection
  readonly scope: GradientScope
  readonly colorA: ColorRGBA
  readonly colorB: ColorRGBA
  readonly bounds: Rect
  readonly documentSize: { readonly width: number; readonly height: number }
  readonly pattern: PatternControls
}): PaintSource | null => {
  const { style, direction, scope, colorA, colorB, bounds, documentSize, pattern } = params
  if (style === 'solid') return { kind: 'solid', color: colorA }

  // Pattern transform: place the tile origin at the region's top-
  // left for `region` scope so the pattern is anchored inside the
  // region, identity for `document` scope so adjacent regions share
  // one tiling.
  const patternTransform = scope === 'region'
    ? {
        translateX: bounds.x,
        translateY: bounds.y,
        rotation: (pattern.angleDeg * Math.PI) / 180,
      }
    : {
        rotation: (pattern.angleDeg * Math.PI) / 180,
      }

  if (isProceduralStyle(style)) {
    return {
      kind: 'procedural-pattern',
      pattern: PROCEDURAL_PATTERN_STYLES[style],
      foreground: colorA,
      background: colorB,
      size: pattern.size,
      spacing: pattern.spacing,
      opacity: pattern.opacity,
      transform: patternTransform,
      // `repeat` defaults to 'repeat' — leave it implicit so the
      // demo doesn't have to hold a separate UI knob for it.
    }
  }
  if (style === 'image') {
    if (!pattern.imageId) return null
    return {
      kind: 'image-pattern',
      imageId: pattern.imageId,
      opacity: pattern.opacity,
      transform: patternTransform,
    }
  }

  // Pick the rectangle the gradient spans.
  const rect = scope === 'document'
    ? { x: 0, y: 0, width: documentSize.width, height: documentSize.height }
    : bounds

  // For radial we collapse direction → centered glow regardless. For
  // linear / rainbow we map direction onto two corner points of `rect`.
  const cx = rect.x + rect.width / 2
  const cy = rect.y + rect.height / 2

  if (style === 'radial') {
    return {
      kind: 'radial-gradient',
      center: { x: cx, y: cy },
      radius: Math.max(1, Math.max(rect.width, rect.height) / 2),
      stops: [
        { offset: 0, color: colorA },
        { offset: 1, color: colorB },
      ],
    }
  }

  // Linear / rainbow share the from/to derivation.
  const from = direction === 'horizontal'
    ? { x: rect.x, y: cy }
    : direction === 'diagonal'
      ? { x: rect.x, y: rect.y }
      : { x: cx, y: rect.y } // vertical
  const to = direction === 'horizontal'
    ? { x: rect.x + rect.width, y: cy }
    : direction === 'diagonal'
      ? { x: rect.x + rect.width, y: rect.y + rect.height }
      : { x: cx, y: rect.y + rect.height }

  if (style === 'rainbow') {
    return {
      kind: 'rainbow-gradient',
      from, to,
      alpha: colorA.a,
    }
  }
  return {
    kind: 'linear-gradient',
    from, to,
    stops: [
      { offset: 0, color: colorA },
      { offset: 1, color: colorB },
    ],
  }
}

/**
 * Compute the bounding box for `regionId` in the active region map.
 * Falls back to a 1x1 square at the seed point if the id can't be
 * found (shouldn't happen — caller has already resolved a positive
 * region id from the tap).
 */
const findRegionBounds = (
  regionData: ColoringPageRegionData, regionId: number,
  fallback: { x: number; y: number },
): Rect => {
  const b = regionData.regionBounds.find(b => b.regionId === regionId)
  if (!b) return { x: fallback.x, y: fallback.y, width: 1, height: 1 }
  return {
    x: b.minX, y: b.minY,
    width: b.maxX - b.minX + 1,
    height: b.maxY - b.minY + 1,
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
  // Active uploaded texture for the `image` fill style. Released
  // whenever the user uploads a replacement, the engine is torn down,
  // or the panel is disposed. Only the most recently uploaded texture
  // is kept registered — this is a single-slot demo, not an asset
  // browser.
  let patternImageId: PaintImageAssetId | null = null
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
    // Clear the registered texture id — `engine.dispose()` clears the
    // paint image registry below, so the id is stale either way, but
    // we want the local state to track that fact so the next upload
    // gets a fresh registration.
    patternImageId = null
    deps.patternImageStatusEl.textContent = 'No texture uploaded'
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
    const showTinyHighlight = deps.cleanupHighlightTinyToggle.checked
    // The tiny-highlight is independent of the other overlays — if
    // only the cleanup toggle is on, we still need to draw, otherwise
    // the user thinks the feature is broken.
    if (!showRegionMap && !showSelected && !showExpanded && !showTinyHighlight) return
    const regionData = loaded.activeRegionData
    const img = ctx.createImageData(w, h)
    const data = img.data
    const total = w * h
    const dilation = Math.max(0, parseInt(deps.dilationInput.value || '0', 10) || 0)
    const expandedForSelected = (showExpanded && selectedRegionId > 0)
      ? buildExpandedRegionMask({ regionData, regionId: selectedRegionId, dilationRadius: dilation })
      : null
    // Build a quick lookup of "is this region currently flagged tiny?"
    // so the highlight overlay can paint without per-pixel scans
    // through `loaded.activeStats.regions`.
    const tinyIds = showTinyHighlight
      ? new Set(loaded.activeStats.regions.filter(r => r.isTiny).map(r => r.regionId))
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
      // Tiny-region highlight wins over the generic region map but
      // not over the selected-region cue — selection state must stay
      // visible while you're inspecting which tinies are about to
      // get merged.
      if (tinyIds && id > 0 && tinyIds.has(id)
          && !(showSelected && id === selectedRegionId)) {
        r = 255; g = 80; b = 60; a = 170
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
      deps.cleanupResetButton.disabled = true
      return
    }
    const sel = selectedRegionId > 0 ? `${selectedRegionId}` : '—'
    const orig = loaded.originalStats
    const cur = loaded.activeStats
    const largest = cur.largestRegionId !== null
      ? `${cur.largestRegionId} (${cur.largestRegionPixels}px)`
      : '—'
    deps.statsEl.innerHTML = [
      `<span class="cp-stat">Image <b>${loaded.activeRegionData.imageWidth}×${loaded.activeRegionData.imageHeight}</b></span>`,
      `<span class="cp-stat">Original regions <b>${orig.regionCount}</b></span>`,
      `<span class="cp-stat">Current regions <b>${cur.regionCount}</b></span>`,
      `<span class="cp-stat">Tiny regions <b>${cur.tinyRegionCount}</b></span>`,
      `<span class="cp-stat">Merged <b>${loaded.lastMergedCount}</b></span>`,
      `<span class="cp-stat">Largest region <b>${largest}</b></span>`,
      `<span class="cp-stat">Preprocess <b>${loaded.preprocessTimeMs.toFixed(1)} ms</b></span>`,
      `<span class="cp-stat">Selected <b>${sel}</b></span>`,
      `<span class="cp-stat">Cache <b>${cache.size}/${cache.capacity}</b></span>`,
    ].join('')
    deps.cleanupResetButton.disabled = !loaded.cleanupApplied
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
    const minRegionPixels = parseCleanupMinPixels()
    const initialStats = analyzeRegionMap({
      regionMapData: regionData.regionMapData,
      width: regionData.imageWidth,
      height: regionData.imageHeight,
      minRegionPixels,
    })
    loaded = {
      image,
      originalRegionData: regionData,
      activeRegionData: regionData,
      originalStats: initialStats,
      activeStats: initialStats,
      cleanupApplied: false,
      lastMergedCount: 0,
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
   * Read the cleanup "Min region size" input, falling back to the
   * canonical default. Used by the initial-stats analyzer and the
   * cleanup pipeline so the suspicious-region count and the actual
   * merger agree on what counts as "tiny".
   */
  const parseCleanupMinPixels = (): number => {
    const v = parseInt(deps.cleanupMinPixelsInput.value, 10)
    return Number.isFinite(v) && v >= 0
      ? v
      : COLORING_PAGE_REGION_CLEANUP_DEFAULTS.minRegionPixels
  }
  const parseCleanupMergeRadius = (): number => {
    const v = parseInt(deps.cleanupMergeRadiusInput.value, 10)
    return Number.isFinite(v) && v >= 0
      ? v
      : COLORING_PAGE_REGION_CLEANUP_DEFAULTS.tinyRegionMergeRadius
  }
  const parseCleanupMaxAutoMerge = (): number => {
    const v = parseInt(deps.cleanupMaxAutoMergeInput.value, 10)
    return Number.isFinite(v) && v >= 0
      ? v
      : COLORING_PAGE_REGION_CLEANUP_DEFAULTS.maxAutoMergeRegionPixels
  }

  /**
   * Re-register the given region data as the active region map for
   * the engine. Releases the previous region map and clears the
   * expanded-mask cache + selected mask asset so nothing stale
   * survives across cleanup / reset.
   *
   * Updates `loaded.regionMapId` and `loaded.activeRegionData` on
   * success. Does NOT touch `originalRegionData`.
   */
  const reregisterActiveRegionMap = (
    nextRegionData: ColoringPageRegionData,
    name: string,
  ): boolean => {
    if (!loaded) return false
    const engine = loaded.engineState.engine
    // Drop any in-flight stroke before swapping the constraint mask
    // — its pixel coordinates are about to be reinterpreted under a
    // different region id space.
    if (activeStroke) {
      try { engine.cancelStroke(activeStroke.strokeId) } catch { /* contained */ }
      activeStroke = null
    }
    if (expandedMaskAssetId) {
      engine.releaseRasterMask(expandedMaskAssetId)
      expandedMaskAssetId = null
    }
    cache.clear()
    lastAppliedRegionId = 0
    lastAppliedDilation = -1
    selectedRegionId = 0

    // Release the previous region map only after the new one
    // registers successfully; if registration fails the engine still
    // has a usable region map to fall back on.
    const reg = engine.registerRegionMap({
      source: {
        kind: 'uint16-region-map',
        width: nextRegionData.imageWidth,
        height: nextRegionData.imageHeight,
        data: nextRegionData.regionMapData,
      },
      name,
    })
    if (!reg.ok) {
      setStatus(`Region map registration failed: ${reg.error.message}`)
      return false
    }
    if (loaded.regionMapId) {
      engine.releaseRegionMap(loaded.regionMapId)
    }
    loaded.regionMapId = reg.value.regionMapId
    loaded.activeRegionData = nextRegionData
    return true
  }

  const onCleanupApply = (): void => {
    if (!loaded) {
      setStatus('No image loaded.')
      return
    }
    if (preprocessBusy) return
    const minRegionPixels = parseCleanupMinPixels()
    const tinyRegionMergeRadius = parseCleanupMergeRadius()
    const maxAutoMergeRegionPixels = parseCleanupMaxAutoMerge()
    const shouldMerge = deps.cleanupMergeToggle.checked
    // Always start cleanup from the original — chained cleanups would
    // otherwise compound merges across runs in confusing ways. Reset
    // is implicit when you tweak the knobs and click Apply again.
    const original = loaded.originalRegionData
    const t0 = performance.now()
    const result = cleanupRegionMap({
      regionMapData: original.regionMapData,
      width: original.imageWidth,
      height: original.imageHeight,
      minRegionPixels,
      tinyRegionMergeRadius,
      maxAutoMergeRegionPixels,
      mergeTinyRegions: shouldMerge,
    })
    const cleanupTimeMs = performance.now() - t0
    // The cleanup helper returns just the data; rebuild a
    // ColoringPageRegionData wrapper so downstream code can keep its
    // existing shape. Bump the version stamp so the expanded-mask
    // cache treats this as a fresh region map.
    const cleanedData: ColoringPageRegionData = {
      imageWidth: original.imageWidth,
      imageHeight: original.imageHeight,
      regionMapData: result.regionMapData,
      regionCount: result.regionCount,
      regionBounds: result.regionBounds.map(b => ({
        regionId: b.regionId,
        minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY,
      })),
      lineMask: original.lineMask,
      version: original.version + 1,
    }
    if (!reregisterActiveRegionMap(cleanedData, 'cleaned-coloring-page')) return
    loaded.activeStats = result.stats
    loaded.cleanupApplied = true
    loaded.lastMergedCount = result.mergedTinyRegionCount
    setStatus(
      `Cleanup applied · ${original.regionCount} → ${result.regionCount} regions`
      + ` · ${result.mergedTinyRegionCount} merged · ${cleanupTimeMs.toFixed(1)} ms`,
    )
    refresh()
  }

  const onCleanupReset = (): void => {
    if (!loaded) return
    if (preprocessBusy) return
    if (!loaded.cleanupApplied) return
    if (!reregisterActiveRegionMap(loaded.originalRegionData, 'uploaded-coloring-page')) return
    loaded.activeStats = loaded.originalStats
    loaded.cleanupApplied = false
    loaded.lastMergedCount = 0
    setStatus(`Reset to original regions · ${loaded.originalRegionData.regionCount} regions`)
    refresh()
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
      version: loaded.activeRegionData.version,
      regionId,
      dilationRadius: dilation,
      width: loaded.activeRegionData.imageWidth,
      height: loaded.activeRegionData.imageHeight,
    }
    let mask = cache.get(cacheKey)
    if (!mask) {
      mask = buildExpandedRegionMask({
        regionData: loaded.activeRegionData, regionId, dilationRadius: dilation,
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
        width: loaded.activeRegionData.imageWidth,
        height: loaded.activeRegionData.imageHeight,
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

  const readPatternControls = (): PatternControls => {
    const sizeRaw = parseFloat(deps.patternSizeInput.value)
    const spacingRaw = parseFloat(deps.patternSpacingInput.value)
    const angleRaw = parseFloat(deps.patternAngleInput.value)
    const opacityRaw = parseFloat(deps.patternOpacityInput.value)
    return {
      size: Number.isFinite(sizeRaw) && sizeRaw > 0 ? sizeRaw : 6,
      spacing: Number.isFinite(spacingRaw) && spacingRaw > 0 ? spacingRaw : 18,
      angleDeg: Number.isFinite(angleRaw) ? angleRaw : 0,
      opacity: Number.isFinite(opacityRaw) ? Math.max(0, Math.min(1, opacityRaw)) : 1,
      imageId: patternImageId,
    }
  }

  const fillTappedPoint = (docX: number, docY: number): void => {
    if (!loaded) return
    const regionData = loaded.activeRegionData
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
    const colorA = hexToRGBA(deps.colorPicker.value)
    const colorB = hexToRGBA(deps.colorBPicker.value)
    const style = parseFillStyle(deps.fillStyleSelect.value)
    const direction = parseGradientDirection(deps.gradientDirectionSelect.value)
    const scope = parseGradientScope(deps.gradientScopeSelect.value)
    const pattern = readPatternControls()
    const bounds = findRegionBounds(regionData, regionId, { x, y })
    const paint = buildPaintSourceForRegion({
      style, direction, scope, colorA, colorB,
      bounds,
      documentSize: { width: regionData.imageWidth, height: regionData.imageHeight },
      pattern,
    })
    if (!paint) {
      // The only way `buildPaintSourceForRegion` returns null today is
      // image-pattern with no texture uploaded. Surface a status
      // message so the user knows what they're missing instead of
      // queueing a no-op into the engine.
      setStatus('Upload a texture image to use the Image fill style.')
      return
    }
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
      x: sx * loaded.activeRegionData.imageWidth,
      y: sy * loaded.activeRegionData.imageHeight,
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
        paint: { kind: 'solid', color: hexToRGBA(deps.colorPicker.value) },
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
    const regionData = loaded.activeRegionData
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

  /**
   * Decode the supplied file, rasterize to RGBA8, and register it as
   * a paint image with the engine. Releases any previously-registered
   * texture first so only one texture is held at a time. Updates the
   * status element with the texture's dimensions.
   *
   * Demo-side rasterization: a 2D canvas decodes the image and reads
   * pixels via getImageData. Engine receives the same RGBA8 view it
   * would for any host-supplied texture — no demo-specific path.
   */
  const onPatternImageChange = (): void => {
    const file = deps.patternImageInput.files?.[0]
    if (!file) return
    if (!loaded) {
      setStatus('Load a coloring page first, then upload a texture.')
      return
    }
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = (): void => {
      try {
        const w = img.naturalWidth || img.width
        const h = img.naturalHeight || img.height
        if (w <= 0 || h <= 0) {
          setStatus('Texture image has zero dimensions.')
          return
        }
        const off = document.createElement('canvas')
        off.width = w; off.height = h
        const ctx = off.getContext('2d')
        if (!ctx) {
          setStatus('Texture: 2D canvas unavailable.')
          return
        }
        ctx.drawImage(img, 0, 0)
        const data = ctx.getImageData(0, 0, w, h).data
        // `ImageData.data` is a Uint8ClampedArray; copy into a Uint8Array
        // because the engine validates the constructor identity.
        const rgba = new Uint8Array(data.length)
        rgba.set(data)
        // The engine could have been torn down between `img.onload`
        // arming and firing — bail out cleanly. (Captured via the
        // `loaded` ref check the typecheck flagged below.)
        if (!loaded) {
          setStatus('Coloring page unloaded before texture finished decoding.')
          return
        }
        const engine = loaded.engineState.engine
        // Release the previously-registered texture, if any.
        if (patternImageId) {
          engine.releasePaintImage(patternImageId)
          patternImageId = null
        }
        const reg = engine.registerPaintImage({
          source: { kind: 'rgba8', width: w, height: h, data: rgba },
          name: file.name,
        })
        if (!reg.ok) {
          setStatus(`Texture register failed: ${reg.error.message}`)
          return
        }
        patternImageId = reg.value.imageId
        deps.patternImageStatusEl.textContent =
          `Texture: ${file.name} (${w}×${h})`
        setStatus(`Texture registered as ${reg.value.imageId.slice(0, 12)}…`)
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    img.onerror = (): void => {
      setStatus('Failed to decode texture image.')
      URL.revokeObjectURL(url)
    }
    img.src = url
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
  deps.patternImageInput.addEventListener('change', onPatternImageChange)
  cleanups.push(() =>
    deps.patternImageInput.removeEventListener('change', onPatternImageChange))
  deps.cleanupApplyButton.addEventListener('click', onCleanupApply)
  cleanups.push(() => deps.cleanupApplyButton.removeEventListener('click', onCleanupApply))
  deps.cleanupResetButton.addEventListener('click', onCleanupReset)
  cleanups.push(() => deps.cleanupResetButton.removeEventListener('click', onCleanupReset))
  // Tweaking the "Min region size" knob changes which regions count
  // as tiny in stats and the highlight overlay even before the user
  // clicks Apply Cleanup. Re-analyze on the original data so the
  // before-cleanup view stays in sync with the threshold.
  const onCleanupMinPixelsChange = (): void => {
    if (!loaded) return
    const minRegionPixels = parseCleanupMinPixels()
    // Recompute originalStats so the "Original regions" tiny count
    // tracks the new threshold; we keep the original regionCount
    // since that's purely an artifact of preprocessing.
    if (!loaded.cleanupApplied) {
      // Replace activeStats too — it was a structural copy of
      // originalStats while no cleanup was applied.
      const fresh = analyzeRegionMap({
        regionMapData: loaded.originalRegionData.regionMapData,
        width: loaded.originalRegionData.imageWidth,
        height: loaded.originalRegionData.imageHeight,
        minRegionPixels,
      })
      loaded.originalStats = fresh
      loaded.activeStats = fresh
    } else {
      // Already cleaned: only re-tag tinies on the active map.
      loaded.activeStats = analyzeRegionMap({
        regionMapData: loaded.activeRegionData.regionMapData,
        width: loaded.activeRegionData.imageWidth,
        height: loaded.activeRegionData.imageHeight,
        minRegionPixels,
      })
    }
    refresh()
  }
  deps.cleanupMinPixelsInput.addEventListener('input', onCleanupMinPixelsChange)
  cleanups.push(() =>
    deps.cleanupMinPixelsInput.removeEventListener('input', onCleanupMinPixelsChange))
  // The radius / max-auto-merge / merge-toggle inputs only matter at
  // the moment Apply runs — but tip the user off if the highlight
  // overlay is on so they can see the effect of the new threshold
  // before clicking apply. Cheaper than a full refresh.
  const onCleanupTinyHighlightChange = (): void => refresh()
  deps.cleanupHighlightTinyToggle.addEventListener(
    'change', onCleanupTinyHighlightChange)
  cleanups.push(() => deps.cleanupHighlightTinyToggle.removeEventListener(
    'change', onCleanupTinyHighlightChange))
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
