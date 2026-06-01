/**
 * Substrate Scenario Renderer — draws predefined strokes through the real
 * engine using a CPU-side mock renderer, then composites layer tiles into
 * a 2D canvas for live preview.
 *
 * No WebGL readback needed — the mock renderer stores tiles in memory
 * and compositeLayerTiles() builds the full canvas pixel buffer.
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
} from '@drawtopia/engine-core'
import { PaintSourceQAMockRenderer } from '../paint-source-mock-renderer.js'
import type { SubstrateQAScenario } from './substrate-qa-types.js'

const DOC_W = 256
const DOC_H = 192
const CRAYON_TEXTURE_REF = 'substrate-qa-noise'

export type StrokeGeometry = {
  readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number
  readonly passes: number; readonly pressure: number
}

export function pickStrokeGeometry(scenario: SubstrateQAScenario): StrokeGeometry {
  const cx = DOC_W / 2; const cy = DOC_H / 2
  if (scenario.id.includes('canvas-horizontal')) return { x0: 20, y0: cy, x1: DOC_W - 20, y1: cy, passes: scenario.passCount ?? 1, pressure: scenario.pressure ?? 0.5 }
  if (scenario.id.includes('canvas-vertical')) return { x0: cx, y0: 20, x1: cx, y1: DOC_H - 20, passes: scenario.passCount ?? 1, pressure: scenario.pressure ?? 0.5 }
  if (scenario.id.includes('canvas-diagonal')) return { x0: 20, y0: 20, x1: DOC_W - 20, y1: DOC_H - 20, passes: scenario.passCount ?? 1, pressure: scenario.pressure ?? 0.5 }
  if (scenario.id.includes('multi-pass') || scenario.id.includes('burnish')) return { x0: cx - 40, y0: cy, x1: cx + 40, y1: cy, passes: scenario.passCount ?? 4, pressure: scenario.pressure ?? 0.5 }
  return { x0: 20, y0: cy, x1: DOC_W - 20, y1: cy, passes: scenario.passCount ?? 1, pressure: scenario.pressure ?? 0.5 }
}

const buildSample = (o: Partial<NormalizedInputSample> = {}): NormalizedInputSample => ({
  pointerId: 1, pointerType: 'mouse', phase: 'move',
  x: 0, y: 0, timestamp: 0, pressure: 0.5, tiltX: 0, tiltY: 0, isPrimary: true, ...o,
})
const beginEv = (x: number, y: number, p: number, t = 0): NormalizedInputEvent =>
  ({ kind: 'begin', sample: buildSample({ phase: 'begin', x, y, timestamp: t, pressure: p }) })
const endEv = (x: number, y: number, t = 0): NormalizedInputEvent =>
  ({ kind: 'end', sample: buildSample({ phase: 'end', x, y, timestamp: t }) })

function lineSamples(x0: number, y0: number, x1: number, y1: number, c: number, p: number): { x: number; y: number; t: number }[] {
  const out: { x: number; y: number; t: number }[] = []
  for (let i = 0; i < c; i++) {
    const u = c <= 1 ? 1 : i / (c - 1)
    out.push({ x: x0 + (x1 - x0) * u, y: y0 + (y1 - y0) * u, t: 5 + i * 5 })
  }
  return out
}

function makeTex(): { kind: 'rgba'; width: number; height: number; pixels: Uint8Array } {
  const s = 16; const p = new Uint8Array(s * s * 4)
  for (let i = 0; i < p.length; i++) p[i] = Math.random() > 0.4 ? 255 : 0
  return { kind: 'rgba', width: s, height: s, pixels: p }
}

export type ScenarioRenderResult = {
  readonly pixels: Uint8Array
  readonly width: number
  readonly height: number
  readonly ok: boolean
  readonly error?: string
  readonly diagnostics: {
    readonly stage: string
    readonly nonWhitePixels: number
    readonly tileCount: number
  }
}

export async function renderSubstrateScenario(
  previewCanvas: HTMLCanvasElement,
  scenario: SubstrateQAScenario,
): Promise<ScenarioRenderResult> {
  const diag = { stage: 'init', nonWhitePixels: 0, tileCount: 0 }
  try {
    const renderer = new PaintSourceQAMockRenderer()
    const engine = createDrawingEngine({ renderer })

    diag.stage = 'engine-created'

    const docRes = engine.createDocument({
      id: documentId('substrate-qa'),
      name: 'Substrate QA',
      size: { width: DOC_W, height: DOC_H },
      background: { r: 1, g: 1, b: 1, a: 1 },
    })
    if (!docRes.ok) { engine.dispose(); return fail(`createDocument: ${docRes.error.message}`, diag) }

    engine.registerBrush(crayonSubstrateReviewPreset)
    engine.registerBrush(crayonPreset)
    engine.registerBrushTexture(CRAYON_TEXTURE_REF, makeTex())

    for (const profile of BUILT_IN_SURFACE_PROFILES) {
      const source = createBuiltInSurfaceSource(profile.id, 256, 256)
      engine.registerSurface(profile.id, source)
    }
    diag.stage = 'surfaces-registered'

    const layerParams: Record<string, unknown> = { paperId: 'none', paperScale: 1, absorbency: 0.5 }
    if (scenario.surface !== 'none') {
      layerParams.surfaceId = scenario.surface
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
    if (!layerRes.ok) { engine.dispose(); return fail(`addLayer: ${layerRes.error.message}`, diag) }
    const layerId = layerRes.value.layerId
    engine.setActiveLayer(layerId)
    diag.stage = 'layer-added'

    if (!scenario.brushId) {
      // Blank surface — just show white canvas
      const pixels = new Uint8Array(DOC_W * DOC_H * 4)
      pixels.fill(245) // off-white
      engine.dispose()
      return { pixels, width: DOC_W, height: DOC_H, ok: true, diagnostics: { ...diag, stage: 'blank', nonWhitePixels: 0, tileCount: 0 } }
    }

    // Draw strokes
    const g = pickStrokeGeometry(scenario)
    for (let p = 0; p < g.passes; p++) {
      diag.stage = `pass-${p + 1}`
      const inv: Parameters<typeof engine.beginStroke>[0] = {
        brushId: scenario.brushId!,
        paint: { kind: 'solid', color: { r: 0.3, g: 0.2, b: 0.1, a: 1 } },
        toolMode: 'draw',
        layerId,
        paintSamplingSpace: 'document',
      }
      const startRes = engine.beginStroke(inv, beginEv(g.x0, g.y0, g.pressure))
      if (!startRes.ok) { engine.dispose(); return fail(`beginStroke[${p}]: ${startRes.error.message}`, diag) }
      const strokeId = startRes.value.strokeId

      const moves = lineSamples(g.x0, g.y0, g.x1, g.y1, 12, g.pressure)
      const appendRes = engine.appendInput(strokeId, {
        kind: 'move',
        samples: moves.map(s => buildSample({ phase: 'move', x: s.x, y: s.y, timestamp: s.t, pressure: s.pressure })),
      })
      if (!appendRes.ok) { engine.dispose(); return fail(`appendInput[${p}]: ${appendRes.error.message}`, diag) }

      const endRes = engine.finalizeStroke(strokeId, endEv(g.x1, g.y1))
      if (!endRes.ok) { engine.dispose(); return fail(`finalizeStroke[${p}]: ${endRes.error.message}`, diag) }
    }

    diag.stage = 'compositing'

    // Read layer tiles and composite onto a white canvas
    const pixels = compositeLayer(renderer, layerId, DOC_W, DOC_H)
    const tileCount = renderer.snapshotLayer(layerId).size

    let nonWhite = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i]! < 250 || pixels[i + 1]! < 250 || pixels[i + 2]! < 250) nonWhite++
    }

    diag.stage = 'done'
    diag.nonWhitePixels = nonWhite
    diag.tileCount = tileCount

    engine.dispose()

    const hasContent = nonWhite > 50
    return { pixels, width: DOC_W, height: DOC_H, ok: hasContent, diagnostics: diag }
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err), diag)
  }
}

function fail(error: string, diag: { stage: string }): ScenarioRenderResult {
  return { pixels: new Uint8Array(0), width: DOC_W, height: DOC_H, ok: false, error, diagnostics: { ...diag, nonWhitePixels: 0, tileCount: 0 } }
}

/**
 * Composite all painted layer tiles into a flat RGBA buffer over white.
 */
function compositeLayer(
  renderer: PaintSourceQAMockRenderer,
  layerId: string,
  w: number,
  h: number,
): Uint8Array {
  const out = new Uint8Array(w * h * 4)
  out.fill(255) // white background

  const snapshot = renderer.snapshotLayer(layerId)
  if (snapshot.size === 0) return out // no tiles painted

  for (const [key, src] of snapshot) {
    const parts = key.split(':')
    const tileX = parseInt(parts[1]!, 10)
    const tileY = parseInt(parts[2]!, 10)
    if (Number.isNaN(tileX) || Number.isNaN(tileY)) continue

    const tSize = Math.round(Math.sqrt(src.length / 4))
    if (tSize === 0) continue

    const ox = tileX * tSize
    const oy = tileY * tSize

    for (let ty = 0; ty < tSize; ty++) {
      for (let tx = 0; tx < tSize; tx++) {
        const dx = ox + tx
        const dy = oy + (tSize - 1 - ty) // row flip
        if (dx < 0 || dx >= w || dy < 0 || dy >= h) continue

        const si = (ty * tSize + tx) * 4
        const di = (dy * w + dx) * 4

        const sa = src[si + 3]!
        if (sa === 0) continue

        const sr = src[si]!
        const sg = src[si + 1]!
        const sb = src[si + 2]!
        const da = out[di + 3]!
        const dr = out[di]!
        const dg = out[di + 1]!
        const db = out[di + 2]!
        const inv = (255 - sa) / 255
        out[di] = Math.round(sr + dr * inv)
        out[di + 1] = Math.round(sg + dg * inv)
        out[di + 2] = Math.round(sb + db * inv)
        out[di + 3] = Math.round(sa + da * inv)
      }
    }
  }
  return out
}