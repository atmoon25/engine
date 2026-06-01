/**
 * Substrate Scenario Renderer — draws predefined strokes through the real
 * engine + WebGL renderer and returns composited tile data for preview.
 *
 * Each scenario gets a fresh small engine + canvas so scenarios are
 * isolated and can be re-rendered independently.
 *
 * Stroke geometries are predefined — no manual drawing required.
 */

import {
  createDrawingEngine,
  documentId,
  type DrawingEngine,
  type LayerId,
  type StrokeId,
  type NormalizedInputEvent,
  type NormalizedInputSample,
  BUILT_IN_SURFACE_PROFILES,
  createBuiltInSurfaceSource,
  crayonSubstrateReviewPreset,
  crayonPreset,
} from '@drawtopia/engine-core'
import type { SubstrateQAScenario } from './substrate-qa-types.js'

// =============================================================================
// Constants
// =============================================================================

/** Small doc for quick renders. */
const DOC_W = 256
const DOC_H = 192
const TILE_SIZE = 128

const CRAYON_TEXTURE_REF = 'substrate-qa-noise'

// =============================================================================
// Stroke geometry definitions
// =============================================================================

export type StrokeGeometry = {
  readonly kind: 'horizontal-line' | 'diagonal-line' | 'curved-line' | 'layered-pass'
  readonly x0: number
  readonly y0: number
  readonly x1?: number
  readonly y1?: number
  readonly passes: number
  readonly pressure: number
}

/** Pick the right stroke geometry for a scenario. */
export function pickStrokeGeometry(scenario: SubstrateQAScenario): StrokeGeometry {
  const cx = DOC_W / 2
  const cy = DOC_H / 2

  // Canvas direction scenarios
  if (scenario.id.includes('canvas-horizontal')) {
    return { kind: 'horizontal-line', x0: 20, y0: cy, x1: DOC_W - 20, y1: cy, passes: scenario.passCount ?? 1, pressure: scenario.pressure ?? 0.5 }
  }
  if (scenario.id.includes('canvas-vertical')) {
    return { kind: 'horizontal-line', x0: cx, y0: 20, x1: cx, y1: DOC_H - 20, passes: scenario.passCount ?? 1, pressure: scenario.pressure ?? 0.5 }
  }
  if (scenario.id.includes('canvas-diagonal')) {
    return { kind: 'diagonal-line', x0: 20, y0: 20, x1: DOC_W - 20, y1: DOC_H - 20, passes: scenario.passCount ?? 1, pressure: scenario.pressure ?? 0.5 }
  }
  // Multi-pass / burnish
  if (scenario.id.includes('multi-pass') || scenario.id.includes('burnish')) {
    return { kind: 'layered-pass', x0: cx - 40, y0: cy, x1: cx + 40, y1: cy, passes: scenario.passCount ?? 4, pressure: scenario.pressure ?? 0.5 }
  }
  // Default: horizontal line at center
  return { kind: 'horizontal-line', x0: 20, y0: cy, x1: DOC_W - 20, y1: cx, passes: scenario.passCount ?? 1, pressure: scenario.pressure ?? 0.5 }
}

// =============================================================================
// Input event helpers
// =============================================================================

const buildSample = (overrides: Partial<NormalizedInputSample> = {}): NormalizedInputSample => ({
  pointerId: 1,
  pointerType: 'mouse',
  phase: 'move',
  x: 0, y: 0,
  timestamp: 0,
  pressure: 0.5,
  tiltX: 0, tiltY: 0,
  isPrimary: true,
  ...overrides,
})

const beginEvent = (x: number, y: number, pressure: number, t = 0): NormalizedInputEvent =>
  ({ kind: 'begin', sample: buildSample({ phase: 'begin', x, y, timestamp: t, pressure }) })

const endEvent = (x: number, y: number, t = 0): NormalizedInputEvent =>
  ({ kind: 'end', sample: buildSample({ phase: 'end', x, y, timestamp: t }) })

/** Build move samples along a straight line. */
function lineSamples(
  x0: number, y0: number, x1: number, y1: number,
  count: number, pressure: number, startMs = 5, stepMs = 5,
): { x: number; y: number; t: number }[] {
  const out: { x: number; y: number; t: number }[] = []
  for (let i = 0; i < count; i++) {
    const t = startMs + i * stepMs
    const u = count <= 1 ? 1 : i / (count - 1)
    out.push({ x: x0 + (x1 - x0) * u, y: y0 + (y1 - y0) * u, t })
  }
  return out
}

// =============================================================================
// Texture registration
// =============================================================================

/** Build a simple noise-like texture for crayon brush coverage. */
function makeCrayonTexture(): { kind: 'rgba'; width: number; height: number; pixels: Uint8Array } {
  const size = 16
  const pixels = new Uint8Array(size * size * 4)
  for (let i = 0; i < pixels.length; i++) {
    pixels[i] = Math.random() > 0.4 ? 255 : 0
  }
  return { kind: 'rgba', width: size, height: size, pixels }
}

// =============================================================================
// Engine setup
// =============================================================================

export type ScenarioRenderResult = {
  /** RGBA pixels of the composited layer, ready for ImageData. */
  readonly pixels: Uint8Array
  readonly width: number
  readonly height: number
  readonly ok: boolean
  readonly error?: string
}

/**
 * Render one Substrate QA scenario into the given canvas element.
 * Returns the rendered pixel data for display.
 */
export async function renderSubstrateScenario(
  canvas: HTMLCanvasElement,
  scenario: SubstrateQAScenario,
): Promise<ScenarioRenderResult> {
  try {
    // Set up canvas
    canvas.width = DOC_W
    canvas.height = DOC_H

    // Create engine + WebGL renderer on this canvas
    const { createWebGLRenderer } = await import('@drawtopia/engine-renderer-webgl')
    const renderer = createWebGLRenderer({
      substrateVisuals: scenario.surface !== 'none',
    })
    renderer.initialize(canvas)

    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('substrate-qa'),
      name: 'Substrate QA render',
      size: { width: DOC_W, height: DOC_H },
      background: { r: 1, g: 1, b: 1, a: 1 },
    })

    // Register brush and texture
    engine.registerBrush(crayonSubstrateReviewPreset)
    engine.registerBrush(crayonPreset)
    engine.registerBrushTexture(CRAYON_TEXTURE_REF, makeCrayonTexture())

    // Register built-in surfaces
    for (const profile of BUILT_IN_SURFACE_PROFILES) {
      const source = createBuiltInSurfaceSource(profile.id, 256, 256)
      engine.registerSurface(profile.id, source)
    }

    // Add layer with surface params
    const layerResult = engine.addLayer({
      kind: 'material_raster',
      name: 'Substrate QA Layer',
      materialFamily: 'watercolor',
      materialParams: scenario.surface !== 'none'
        ? {
            paperId: 'none' as const,
            paperScale: 1,
            absorbency: 0.5,
            surfaceId: scenario.surface,
            surfaceScale: 1,
            surfaceStrength: scenario.reviewStrength ?? 5,
            surfaceRotation: 0,
          }
        : { paperId: 'none' as const, paperScale: 1, absorbency: 0.5 },
    })
    if (!layerResult.ok) {
      engine.dispose()
      return { pixels: new Uint8Array(DOC_W * DOC_H * 4), width: DOC_W, height: DOC_H, ok: false, error: layerResult.error.message }
    }
    const layerId = layerResult.value.layerId
    engine.setActiveLayer(layerId)

    // Setup viewport
    engine.setViewportSize({ width: DOC_W, height: DOC_H }, 1)
    engine.applyCameraIntent({ kind: 'zoom_to_fit' })

    // For blank-surface scenarios, just render the substrate underlay
    if (!scenario.brushId) {
      engine.requestRender()
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      engine.requestRender()
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

      // Read back the canvas
      const ctx = canvas.getContext('2d')
      const imageData = ctx?.getImageData(0, 0, DOC_W, DOC_H)
      engine.dispose()
      if (!imageData) {
        return { pixels: new Uint8Array(DOC_W * DOC_H * 4), width: DOC_W, height: DOC_H, ok: false, error: 'no 2d context' }
      }
      return { pixels: new Uint8Array(imageData.data.buffer), width: DOC_W, height: DOC_H, ok: true }
    }

    // For interaction scenarios: set surface tint on renderer
    const SURFACE_TINTS: Record<string, { r: number; g: number; b: number; a: number }> = {
      'smooth-paper': { r: 0.97, g: 0.96, b: 0.92, a: 1 },
      'cold-press-paper': { r: 0.94, g: 0.90, b: 0.83, a: 1 },
      'fine-canvas': { r: 0.91, g: 0.88, b: 0.82, a: 1 },
    }
    if (scenario.surface !== 'none' && SURFACE_TINTS[scenario.surface]) {
      renderer.setActiveSubstrate?.(scenario.surface, SURFACE_TINTS[scenario.surface]!)
    }

    // Draw predefined stroke(s)
    const geometry = pickStrokeGeometry(scenario)
    const brushId = scenario.brushId
    const pressure = geometry.pressure
    const passes = geometry.passes

    for (let p = 0; p < passes; p++) {
      // Each pass is a stroke at the same pressure
      // (the contact model uses passCount internally via crayonDeposit)
      const inv = {
        brushId,
        paint: { kind: 'solid' as const, color: { r: 0.3, g: 0.2, b: 0.1, a: 1 } },
        toolMode: 'draw' as const,
        layerId,
        paintSamplingSpace: 'document' as const,
      }

      const startResult = engine.beginStroke(inv, beginEvent(geometry.x0, geometry.y0, pressure))
      if (!startResult.ok) {
        engine.dispose()
        return { pixels: new Uint8Array(DOC_W * DOC_H * 4), width: DOC_W, height: DOC_H, ok: false, error: startResult.error.message }
      }
      const strokeId = startResult.value.strokeId

      // Move samples along the line
      const samples = lineSamples(geometry.x0, geometry.y0, geometry.x1 ?? geometry.x0, geometry.y1 ?? geometry.y0, 12, pressure)
      engine.appendInput(strokeId, {
        kind: 'move',
        samples: samples.map(s => buildSample({ phase: 'move', x: s.x, y: s.y, timestamp: s.t, pressure: s.pressure })),
      })

      const endRes = engine.finalizeStroke(strokeId, endEvent(geometry.x1 ?? geometry.x0, geometry.y1 ?? geometry.y0))
      if (!endRes.ok) {
        engine.dispose()
        return { pixels: new Uint8Array(DOC_W * DOC_H * 4), width: DOC_W, height: DOC_H, ok: false, error: endRes.error.message }
      }
    }

    // Request render and wait for frames
    engine.requestRender()
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    engine.requestRender()
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

    // Read back canvas pixels
    const ctx = canvas.getContext('2d')
    const imageData = ctx?.getImageData(0, 0, DOC_W, DOC_H)
    engine.dispose()
    if (!imageData) {
      return { pixels: new Uint8Array(DOC_W * DOC_H * 4), width: DOC_W, height: DOC_H, ok: false, error: 'no 2d context' }
    }
    return { pixels: new Uint8Array(imageData.data.buffer), width: DOC_W, height: DOC_H, ok: true }
  } catch (err) {
    return { pixels: new Uint8Array(DOC_W * DOC_H * 4), width: DOC_W, height: DOC_H, ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}