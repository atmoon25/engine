/**
 * Substrate Scenario Renderer — draws predefined strokes through the real
 * engine using a CPU-side mock renderer, then composites tile data into
 * a 2D canvas for live preview.
 *
 * Each scenario gets a fresh isolated engine so renders are deterministic
 * and independent. No WebGL required — substrate modulation happens via
 * the CPU-side SurfaceSampler + crayonDeposit() path.
 *
 * Stroke geometries are predefined — no manual drawing required.
 */

import {
  createDrawingEngine,
  documentId,
  type NormalizedInputEvent,
  type NormalizedInputSample,
  BUILT_IN_SURFACE_PROFILES,
  createBuiltInSurfaceSource,
  crayonSubstrateReviewPreset,
  crayonPreset,
  type LayerId,
} from '@drawtopia/engine-core'
import { PaintSourceQAMockRenderer } from '../paint-source-mock-renderer.js'
import type { SubstrateQAScenario } from './substrate-qa-types.js'

// =============================================================================
// Constants
// =============================================================================

const DOC_W = 256
const DOC_H = 192
const TILE = 128
const CRAYON_TEXTURE_REF = 'substrate-qa-noise'

// =============================================================================
// Stroke geometry definitions
// =============================================================================

export type StrokeGeometry = {
  readonly kind: 'horizontal-line' | 'diagonal-line' | 'curved-line' | 'layered-pass'
  readonly x0: number
  readonly y0: number
  readonly x1: number
  readonly y1: number
  readonly passes: number
  readonly pressure: number
}

/** Pick the right stroke geometry for a scenario. */
export function pickStrokeGeometry(scenario: SubstrateQAScenario): StrokeGeometry {
  const cx = DOC_W / 2
  const cy = DOC_H / 2

  if (scenario.id.includes('canvas-horizontal')) {
    return { kind: 'horizontal-line', x0: 20, y0: cy, x1: DOC_W - 20, y1: cy, passes: scenario.passCount ?? 1, pressure: scenario.pressure ?? 0.5 }
  }
  if (scenario.id.includes('canvas-vertical')) {
    return { kind: 'horizontal-line', x0: cx, y0: 20, x1: cx, y1: DOC_H - 20, passes: scenario.passCount ?? 1, pressure: scenario.pressure ?? 0.5 }
  }
  if (scenario.id.includes('canvas-diagonal')) {
    return { kind: 'diagonal-line', x0: 20, y0: 20, x1: DOC_W - 20, y1: DOC_H - 20, passes: scenario.passCount ?? 1, pressure: scenario.pressure ?? 0.5 }
  }
  if (scenario.id.includes('multi-pass') || scenario.id.includes('burnish')) {
    return { kind: 'layered-pass', x0: cx - 40, y0: cy, x1: cx + 40, y1: cy, passes: scenario.passCount ?? 4, pressure: scenario.pressure ?? 0.5 }
  }
  // Default: horizontal line
  return { kind: 'horizontal-line', x0: 20, y0: cy, x1: DOC_W - 20, y1: cy, passes: scenario.passCount ?? 1, pressure: scenario.pressure ?? 0.5 }
}

// =============================================================================
// Input helpers
// =============================================================================

const buildSample = (overrides: Partial<NormalizedInputSample> = {}): NormalizedInputSample => ({
  pointerId: 1, pointerType: 'mouse', phase: 'move',
  x: 0, y: 0, timestamp: 0, pressure: 0.5,
  tiltX: 0, tiltY: 0, isPrimary: true,
  ...overrides,
})

const beginEvent = (x: number, y: number, p: number, t = 0): NormalizedInputEvent =>
  ({ kind: 'begin', sample: buildSample({ phase: 'begin', x, y, timestamp: t, pressure: p }) })

const endEvent = (x: number, y: number, t = 0): NormalizedInputEvent =>
  ({ kind: 'end', sample: buildSample({ phase: 'end', x, y, timestamp: t }) })

function lineSamples(
  x0: number, y0: number, x1: number, y1: number,
  count: number, pressure: number,
): { x: number; y: number; t: number }[] {
  const out: { x: number; y: number; t: number }[] = []
  for (let i = 0; i < count; i++) {
    const t = 5 + i * 5
    const u = count <= 1 ? 1 : i / (count - 1)
    out.push({ x: x0 + (x1 - x0) * u, y: y0 + (y1 - y0) * u, t })
  }
  return out
}

// =============================================================================
// Texture generator
// =============================================================================

function makeCrayonTexture(): { kind: 'rgba'; width: number; height: number; pixels: Uint8Array } {
  const size = 16
  const pixels = new Uint8Array(size * size * 4)
  for (let i = 0; i < pixels.length; i++) {
    pixels[i] = Math.random() > 0.4 ? 255 : 0
  }
  return { kind: 'rgba', width: size, height: size, pixels }
}

// =============================================================================
// Tile compositing — copy painted tiles into a full-canvas ImageData
// =============================================================================

function compositeLayerTiles(
  renderer: PaintSourceQAMockRenderer,
  layerId: string,
  width: number,
  height: number,
): Uint8Array {
  const out = new Uint8Array(width * height * 4)
  // Fill with white background
  out.fill(255)

  const snapshot = renderer.snapshotLayer(layerId)
  for (const [key, tilePixels] of snapshot) {
    // Key format: "layerId:tileX:tileY"
    const parts = key.split(':')
    const tileX = parseInt(parts[1]!, 10)
    const tileY = parseInt(parts[2]!, 10)
    const tSize = Math.round(Math.sqrt(tilePixels.length / 4))
    if (Number.isNaN(tileX) || Number.isNaN(tileY) || tSize === 0) continue

    const originX = tileX * tSize
    const originY = tileY * tSize

    for (let ty = 0; ty < tSize; ty++) {
      for (let tx = 0; tx < tSize; tx++) {
        const docX = originX + tx
        const docY = originY + (tSize - 1 - ty) // row flip from engine convention
        if (docX < 0 || docX >= width || docY < 0 || docY >= height) continue

        const srcIdx = (ty * tSize + tx) * 4
        const dstIdx = (docY * width + docX) * 4

        const sa = tilePixels[srcIdx + 3] ?? 0
        if (sa === 0) continue

        // Source-over composite onto white
        const sr = tilePixels[srcIdx] ?? 0
        const sg = tilePixels[srcIdx + 1] ?? 0
        const sb = tilePixels[srcIdx + 2] ?? 0
        const da = out[dstIdx + 3] ?? 255
        const dr = out[dstIdx] ?? 255
        const dg = out[dstIdx + 1] ?? 255
        const db = out[dstIdx + 2] ?? 255
        const inv = (255 - sa) / 255
        out[dstIdx] = Math.round(sr + dr * inv)
        out[dstIdx + 1] = Math.round(sg + dg * inv)
        out[dstIdx + 2] = Math.round(sb + db * inv)
        out[dstIdx + 3] = Math.round(sa + da * inv)
      }
    }
  }
  return out
}

// =============================================================================
// Result type
// =============================================================================

export type ScenarioRenderResult = {
  readonly pixels: Uint8Array
  readonly width: number
  readonly height: number
  readonly ok: boolean
  readonly error?: string
}

// =============================================================================
// Main render function
// =============================================================================

export async function renderSubstrateScenario(
  _canvas: HTMLCanvasElement,
  scenario: SubstrateQAScenario,
): Promise<ScenarioRenderResult> {
  try {
    const renderer = new PaintSourceQAMockRenderer()
    const engine = createDrawingEngine({ renderer })

    const docRes = engine.createDocument({
      id: documentId('substrate-qa'),
      name: 'Substrate QA',
      size: { width: DOC_W, height: DOC_H },
      background: { r: 1, g: 1, b: 1, a: 1 },
    })
    if (!docRes.ok) {
      engine.dispose()
      return { pixels: new Uint8Array(0), width: DOC_W, height: DOC_H, ok: false, error: docRes.error.message }
    }

    // Register brushes and texture
    engine.registerBrush(crayonSubstrateReviewPreset)
    engine.registerBrush(crayonPreset)
    engine.registerBrushTexture(CRAYON_TEXTURE_REF, makeCrayonTexture())

    // Register built-in surfaces (needed for SurfaceSampler on engine)
    for (const profile of BUILT_IN_SURFACE_PROFILES) {
      const source = createBuiltInSurfaceSource(profile.id, 256, 256)
      engine.registerSurface(profile.id, source)
    }

    // Add layer with surface params
    const surfaceId = scenario.surface !== 'none' ? scenario.surface : undefined
    const layerParams: Record<string, unknown> = {
      paperId: 'none',
      paperScale: 1,
      absorbency: 0.5,
    }
    if (surfaceId) {
      layerParams.surfaceId = surfaceId
      layerParams.surfaceScale = 1
      layerParams.surfaceStrength = scenario.reviewStrength ?? 5
      layerParams.surfaceRotation = 0
    }

    const layerRes = engine.addLayer({
      kind: 'material_raster',
      name: 'sq-layer',
      materialFamily: 'watercolor',
      materialParams: layerParams,
    })
    if (!layerRes.ok) {
      engine.dispose()
      return { pixels: new Uint8Array(0), width: DOC_W, height: DOC_H, ok: false, error: layerRes.error.message }
    }
    const layerId = layerRes.value.layerId
    engine.setActiveLayer(layerId)

    // For blank-surface scenarios: no stroke, return empty canvas
    if (!scenario.brushId) {
      // Blank surfaces just show white — the substrate effect is in the stroke,
      // not the canvas background. Return a white canvas with a subtle indication.
      const pixels = new Uint8Array(DOC_W * DOC_H * 4)
      pixels.fill(255) // white
      engine.dispose()
      return { pixels, width: DOC_W, height: DOC_H, ok: true }
    }

    // For interaction scenarios: draw predefined strokes
    const geometry = pickStrokeGeometry(scenario)
    const brushId = scenario.brushId
    const pressure = geometry.pressure
    const passes = geometry.passes

    for (let p = 0; p < passes; p++) {
      const inv = {
        brushId,
        paint: { kind: 'solid' as const, color: { r: 0.3, g: 0.2, b: 0.1, a: 1 } },
        toolMode: 'draw' as const,
        layerId,
        paintSamplingSpace: 'document' as const,
      }

      const startRes = engine.beginStroke(inv, beginEvent(geometry.x0, geometry.y0, pressure))
      if (!startRes.ok) {
        engine.dispose()
        return { pixels: new Uint8Array(0), width: DOC_W, height: DOC_H, ok: false, error: `beginStroke: ${startRes.error.message}` }
      }
      const strokeId = startRes.value.strokeId

      const samples = lineSamples(geometry.x0, geometry.y0, geometry.x1, geometry.y1, 12, pressure)
      engine.appendInput(strokeId, {
        kind: 'move',
        samples: samples.map(s => buildSample({ phase: 'move', x: s.x, y: s.y, timestamp: s.t, pressure: s.pressure })),
      })

      const endRes = engine.finalizeStroke(strokeId, endEvent(geometry.x1, geometry.y1))
      if (!endRes.ok) {
        engine.dispose()
        return { pixels: new Uint8Array(0), width: DOC_W, height: DOC_H, ok: false, error: `finalizeStroke: ${endRes.error.message}` }
      }
    }

    // Composite layer tiles into a flat RGBA buffer
    const pixels = compositeLayerTiles(renderer, layerId, DOC_W, DOC_H)
    engine.dispose()
    return { pixels, width: DOC_W, height: DOC_H, ok: true }
  } catch (err) {
    return { pixels: new Uint8Array(0), width: DOC_W, height: DOC_H, ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}