import type {
  DrawingEngine, PaintSource, PaintSourceStrokeSamplingSpace, ColorRGBA,
  PaintImageAssetId,
} from '@drawtopia/engine-core'
import {
  createCandyStripePaint, createEdgeHighlightPaint, createFireTrailPaint,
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
  | 'dynamic-tricolor-crayon'
  | 'dynamic-candy-stripe'
  | 'dynamic-edge-highlight'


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
          { halfExtent: Math.max(2, sizePx) },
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
          { halfExtent: Math.max(3, sizePx) },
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
          { radius: Math.max(2, sizePx), centerStop: 0.55 },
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
