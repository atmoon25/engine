import type {
  BrushDefinition,
  DrawingEngine, PaintSource, PaintSourceStrokeSamplingSpace, ColorRGBA,
  PaintImageAssetId,
} from '@drawtopia/engine-core'
import {
  createCandyStripePaint, createDirectionalTwoTonePaint,
  createEdgeHighlightPaint, createFireTrailPaint,
  createOceanTrailPaint, createRainbowTrailPaint, createSunsetTrailPaint,
  createTriColorCrayonPaint, createTwoToneMarkerPaint,
} from '@drawtopia/engine-core'

export type PaintSourceStrokeStyle =
  | 'solid'
  | 'linear-gradient'
  | 'radial-gradient'
  | 'rainbow-gradient'
  | 'dots'
  | 'stripes'
  | 'checker'
  | 'stars'
  | 'paper-grain'
  | 'image'
  // Dynamic PaintSource presets (visible color/content behavior only;
  // brush shape/texture stays the host's choice). All presets resolve
  // to canonical PaintSource primitives — no new kinds.
  | 'dynamic-rainbow-trail'
  | 'dynamic-fire-trail'
  | 'dynamic-ocean-trail'
  | 'dynamic-sunset-trail'
  | 'dynamic-two-tone-marker'
  | 'dynamic-directional-two-tone'
  | 'dynamic-tricolor-crayon'
  | 'dynamic-candy-stripe'
  | 'dynamic-edge-highlight'

/**
 * Sampling space each dynamic preset assumes. Picking a Trail-style
 * preset while the sampling dropdown is on `document` is the same
 * footgun the engine docs warn about — the gradient lives in
 * canvas-fixed coords instead of stroke-local U, so the brush reads
 * a static field instead of a flowing trail. We snap the dropdown to
 * the recommended space whenever the user picks a dynamic preset.
 * Users can still override afterwards.
 */
const DYNAMIC_RECOMMENDED_SAMPLING: Readonly<Record<string, PaintSourceStrokeSamplingSpace>> = {
  'dynamic-rainbow-trail': 'stroke',
  'dynamic-fire-trail': 'stroke',
  'dynamic-ocean-trail': 'stroke',
  'dynamic-sunset-trail': 'stroke',
  'dynamic-candy-stripe': 'stroke',
  'dynamic-directional-two-tone': 'stroke',
  'dynamic-two-tone-marker': 'stamp',
  'dynamic-tricolor-crayon': 'stamp',
  'dynamic-edge-highlight': 'stamp',
}

/**
 * Plain-language hint surfaced next to the style dropdown. Stamp-
 * sampled presets read cleanest on smooth, low-jitter brushes
 * (Marker) — high-jitter brushes (Pencil, Crayon) put adjacent
 * stamps at slightly different jittered centers, and the engine's
 * "highest coverage wins per-pixel ownership" parity rule turns
 * that into a visible mosaic rather than a clean A/B split.
 */
const DYNAMIC_STYLE_HINT: Readonly<Record<string, string>> = {
  'dynamic-rainbow-trail': 'Trail follows stroke distance.',
  'dynamic-fire-trail': 'Trail follows stroke distance.',
  'dynamic-ocean-trail': 'Trail follows stroke distance.',
  'dynamic-sunset-trail': 'Trail follows stroke distance.',
  'dynamic-candy-stripe': 'Stripes follow stroke distance.',
  'dynamic-directional-two-tone': 'Color A stays left of stroke direction; B stays right. Works on any brush.',
  'dynamic-two-tone-marker': 'Best with smooth low-jitter brushes (Marker).',
  'dynamic-tricolor-crayon': 'Best with smooth low-jitter brushes (Marker).',
  'dynamic-edge-highlight': 'Best with smooth low-jitter brushes (Marker).',
}


export type PaintSourceStrokePanelOptions = {
  readonly engine: DrawingEngine
  readonly toggle: HTMLInputElement
  readonly styleSelect: HTMLSelectElement
  readonly samplingSelect: HTMLSelectElement
  readonly colorA: HTMLInputElement
  readonly colorB: HTMLInputElement
  readonly patternSize: HTMLInputElement
  readonly patternSizeVal: HTMLElement
  readonly patternSpacing: HTMLInputElement
  readonly patternSpacingVal: HTMLElement
  readonly patternAngle: HTMLInputElement
  readonly patternAngleVal: HTMLElement
  readonly patternOpacity: HTMLInputElement
  readonly patternOpacityVal: HTMLElement
  readonly imageInput: HTMLInputElement
  readonly imageStatus: HTMLElement
  /** Optional inline hint text shown next to the style dropdown. */
  readonly styleHint?: HTMLElement
  /**
   * Optional getter for the currently selected brush. Lets stamp- /
   * stroke-sampled presets size their gradient extents to match the
   * brush footprint so the soft transition zone fits the brush
   * regardless of which one is selected. Falls back to the panel's
   * "Pattern size" slider when not provided.
   */
  readonly getActiveBrush?: () => BrushDefinition | null
}

export type PaintSourceStrokePanel = {
  isActive(): boolean
  getPaintSource(): PaintSource | null
  getSamplingSpace(): PaintSourceStrokeSamplingSpace
  dispose(): void
}

const hexToRgba = (hex: string, alpha = 1): ColorRGBA => {
  const v = hex.replace('#', '')
  const r = parseInt(v.slice(0, 2), 16) / 255
  const g = parseInt(v.slice(2, 4), 16) / 255
  const b = parseInt(v.slice(4, 6), 16) / 255
  return { r, g, b, a: alpha }
}

const decodeImageToRgba8 = async (file: File): Promise<{
  width: number; height: number; data: Uint8Array
}> => {
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const cx = canvas.getContext('2d')
  if (!cx) throw new Error('canvas 2d unavailable')
  cx.drawImage(bitmap, 0, 0)
  const img = cx.getImageData(0, 0, canvas.width, canvas.height)
  bitmap.close?.()
  return { width: canvas.width, height: canvas.height, data: new Uint8Array(img.data) }
}

export const wirePaintSourceStrokePanel = (
  opts: PaintSourceStrokePanelOptions,
): PaintSourceStrokePanel => {
  let imageId: PaintImageAssetId | null = null

  const updateLabel = (input: HTMLInputElement, label: HTMLElement, suffix = ''): void => {
    label.textContent = `${input.value}${suffix}`
  }
  updateLabel(opts.patternSize, opts.patternSizeVal)
  updateLabel(opts.patternSpacing, opts.patternSpacingVal)
  updateLabel(opts.patternAngle, opts.patternAngleVal, '°')
  updateLabel(opts.patternOpacity, opts.patternOpacityVal, '%')
  opts.patternSize.addEventListener('input', () => updateLabel(opts.patternSize, opts.patternSizeVal))
  opts.patternSpacing.addEventListener('input', () => updateLabel(opts.patternSpacing, opts.patternSpacingVal))
  opts.patternAngle.addEventListener('input', () => updateLabel(opts.patternAngle, opts.patternAngleVal, '°'))
  opts.patternOpacity.addEventListener('input', () => updateLabel(opts.patternOpacity, opts.patternOpacityVal, '%'))

  // Snap the sampling dropdown to a dynamic preset's recommended
  // space when the user picks one. Without this, picking "Two-Tone
  // Marker (stamp)" while sampling stays on "document" reads the
  // tiny stamp-local gradient as a canvas-fixed field — the brush
  // clamps to one half across most of the canvas, so the user sees
  // an "all-blue" stroke. Same root cause makes Trail presets read
  // as a scratch-off of a static gradient instead of a trail that
  // follows the path. We dispatch a 'change' event so any listeners
  // (status bar, etc.) re-read the new value the same way they do
  // when the user toggles it manually.
  const snapSamplingForDynamicStyle = (): void => {
    const recommended = DYNAMIC_RECOMMENDED_SAMPLING[opts.styleSelect.value]
    if (!recommended) return
    if (opts.samplingSelect.value === recommended) return
    opts.samplingSelect.value = recommended
    opts.samplingSelect.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const updateStyleHint = (): void => {
    if (!opts.styleHint) return
    opts.styleHint.textContent = DYNAMIC_STYLE_HINT[opts.styleSelect.value] ?? ''
  }
  opts.styleSelect.addEventListener('change', () => {
    snapSamplingForDynamicStyle()
    updateStyleHint()
  })
  // Cover the initial-load case where a dynamic preset is the
  // persisted default — without this, the first stroke after
  // booting would still sample in document space.
  snapSamplingForDynamicStyle()
  updateStyleHint()

  const onImageChange = async (): Promise<void> => {
    const file = opts.imageInput.files?.[0]
    if (!file) return
    try {
      const decoded = await decodeImageToRgba8(file)
      // Release previous image first to keep the registry tight.
      if (imageId) opts.engine.releasePaintImage(imageId)
      const reg = opts.engine.registerPaintImage({
        source: { kind: 'rgba8', ...decoded },
        name: file.name,
      })
      if (!reg.ok) {
        opts.imageStatus.textContent = `register failed: ${reg.error.message}`
        return
      }
      imageId = reg.value.imageId
      opts.imageStatus.textContent = `${decoded.width}×${decoded.height}`
    } catch (e) {
      opts.imageStatus.textContent = `decode failed: ${(e as Error).message}`
    }
  }
  opts.imageInput.addEventListener('change', () => { void onImageChange() })

  const isActive = (): boolean => opts.toggle.checked

  const buildPaintSource = (): PaintSource | null => {
    if (!isActive()) return null
    const style = opts.styleSelect.value as PaintSourceStrokeStyle
    const colorA = hexToRgba(opts.colorA.value)
    const colorB = hexToRgba(opts.colorB.value)
    const opacityScalar = Math.max(0, Math.min(1, Number(opts.patternOpacity.value) / 100))
    const sizePx = Math.max(1, Number(opts.patternSize.value))
    const spacingPx = Math.max(2, Number(opts.patternSpacing.value))
    const angleRad = (Number(opts.patternAngle.value) * Math.PI) / 180
    // Stamp- / stroke-sampled presets read cleanest when their
    // gradient half-extent matches the active brush radius — the
    // gradient then spans exactly the brush footprint and the
    // transitionFraction (default 50%) governs the AA midline width
    // as a fraction of THAT footprint. Without this, the slider's
    // "Pattern size" was decoupled from the brush size and a tiny
    // pattern-size value left almost nothing but transition zone in
    // the brush footprint (the user-reported soft-blob look).
    const brush = opts.getActiveBrush?.() ?? null
    const brushRadius = brush ? Math.max(2, brush.stamp.size * 0.5) : sizePx
    switch (style) {
      case 'solid':
        return { kind: 'solid', color: { ...colorA, a: colorA.a * opacityScalar } }
      case 'linear-gradient':
        return {
          kind: 'linear-gradient',
          from: { x: 0, y: 0 },
          to: { x: 400, y: 0 },
          stops: [
            { offset: 0, color: colorA },
            { offset: 1, color: colorB },
          ],
        }
      case 'radial-gradient':
        return {
          kind: 'radial-gradient',
          center: { x: 400, y: 300 },
          radius: 400,
          stops: [
            { offset: 0, color: colorA },
            { offset: 1, color: colorB },
          ],
        }
      case 'rainbow-gradient':
        return {
          kind: 'rainbow-gradient',
          from: { x: 0, y: 0 },
          to: { x: 600, y: 0 },
          alpha: opacityScalar,
          repeat: 'repeat',
        }
      case 'dots':
        return {
          kind: 'procedural-pattern',
          pattern: 'dots',
          foreground: colorA,
          background: colorB,
          size: sizePx,
          spacing: spacingPx,
          angle: angleRad,
          opacity: opacityScalar,
        }
      case 'stripes':
        return {
          kind: 'procedural-pattern',
          pattern: 'stripes',
          foreground: colorA,
          background: colorB,
          size: sizePx,
          spacing: spacingPx,
          angle: angleRad,
          opacity: opacityScalar,
        }
      case 'checker':
        return {
          kind: 'procedural-pattern',
          pattern: 'checker',
          foreground: colorA,
          background: colorB,
          size: sizePx,
          angle: angleRad,
          opacity: opacityScalar,
        }
      case 'stars':
        return {
          kind: 'procedural-pattern',
          pattern: 'stars',
          foreground: colorA,
          background: colorB,
          size: sizePx,
          spacing: spacingPx,
          angle: angleRad,
          opacity: opacityScalar,
        }
      case 'paper-grain':
        return {
          kind: 'procedural-pattern',
          pattern: 'paper-grain',
          foreground: colorA,
          background: colorB,
          opacity: opacityScalar,
        }
      case 'image':
        if (!imageId) return null
        return {
          kind: 'image-pattern',
          imageId,
          opacity: opacityScalar,
          repeat: 'repeat',
          transform: { scaleX: 1, scaleY: 1, rotation: angleRad },
        }
      case 'dynamic-rainbow-trail':
        return createRainbowTrailPaint({
          period: Math.max(32, spacingPx * 16),
          alpha: opacityScalar,
        })
      case 'dynamic-fire-trail':
        return createFireTrailPaint({ period: Math.max(32, spacingPx * 12) })
      case 'dynamic-ocean-trail':
        return createOceanTrailPaint({ period: Math.max(32, spacingPx * 12) })
      case 'dynamic-sunset-trail':
        return createSunsetTrailPaint({ period: Math.max(32, spacingPx * 12) })
      case 'dynamic-two-tone-marker':
        return createTwoToneMarkerPaint(
          { ...colorA, a: colorA.a * opacityScalar },
          { ...colorB, a: colorB.a * opacityScalar },
          { halfExtent: brushRadius },
        )
      case 'dynamic-directional-two-tone':
        return createDirectionalTwoTonePaint(
          { ...colorA, a: colorA.a * opacityScalar },
          { ...colorB, a: colorB.a * opacityScalar },
          { halfWidth: brushRadius },
        )
      case 'dynamic-tricolor-crayon': {
        // Three colors derived from colorA, colorB, and a midpoint
        // average. Hosts that want explicit three-color control
        // should call `createTriColorCrayonPaint` directly.
        const mid: ColorRGBA = {
          r: (colorA.r + colorB.r) / 2,
          g: (colorA.g + colorB.g) / 2,
          b: (colorA.b + colorB.b) / 2,
          a: 1,
        }
        return createTriColorCrayonPaint(
          { ...colorA, a: colorA.a * opacityScalar },
          { ...mid, a: opacityScalar },
          { ...colorB, a: colorB.a * opacityScalar },
          { halfExtent: brushRadius },
        )
      }
      case 'dynamic-candy-stripe':
        return createCandyStripePaint(
          [
            { ...colorA, a: colorA.a * opacityScalar },
            { ...colorB, a: colorB.a * opacityScalar },
          ],
          { period: Math.max(4, spacingPx) },
        )
      case 'dynamic-edge-highlight':
        return createEdgeHighlightPaint(
          { ...colorA, a: colorA.a * opacityScalar },
          { ...colorB, a: colorB.a * opacityScalar },
          { radius: brushRadius, centerStop: 0.55 },
        )
    }
  }

  const getSamplingSpace = (): PaintSourceStrokeSamplingSpace =>
    (opts.samplingSelect.value as PaintSourceStrokeSamplingSpace) ?? 'document'

  return {
    isActive,
    getPaintSource: () => buildPaintSource(),
    getSamplingSpace,
    dispose: (): void => {
      if (imageId) opts.engine.releasePaintImage(imageId)
      imageId = null
    },
  }
}
