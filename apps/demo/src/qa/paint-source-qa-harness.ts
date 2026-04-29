/**
 * Shared scaffolding used by every PaintSource QA scenario.
 *
 * Each scenario gets a freshly created engine + mock renderer + paint
 * raster layer. We deliberately do NOT register a wet-sim module: the
 * harness exercises the BrushCoverageMask × PaintSource path on a
 * `paint_raster` layer, which is the codepath PR #50 / #51 pivoted.
 *
 * Brush, document size, and helper constants are deterministic so
 * scenarios produce the same byte output across runs and across
 * machines.
 */

import {
  createDrawingEngine,
  documentId,
  type BrushDefinition,
  type DrawingEngine,
  type LayerId,
  type NormalizedInputEvent,
  type NormalizedInputSample,
  type StrokeId,
} from '@drawtopia/engine-core'

import {
  PaintSourceQAMockRenderer,
  QA_TILE_SIZE,
} from './paint-source-mock-renderer.js'

export const QA_DOC_WIDTH = 512
export const QA_DOC_HEIGHT = 256
export const QA_BRUSH_ID = 'paint-source-qa-brush'

/**
 * Deterministic round brush: fixed size, fixed opacity, dense
 * spacing so a short stroke produces enough stamps to cover a
 * non-trivial coverage region. Smoothing is off to keep input →
 * output mapping predictable.
 *
 * The procedural grain texture is a coverage-affecting alpha
 * source — the canonical PaintSource model treats it as part of
 * the stroke's coverage shape. Keeping it on the QA brush guarantees
 * every scenario takes the masked-source CPU coverage path so
 * preview-tile / finalize / mask-clip semantics are exercised
 * uniformly.
 */
export const QA_BRUSH: BrushDefinition = {
  id: QA_BRUSH_ID,
  name: 'PaintSource QA Brush',
  stamp: { size: 12, opacity: 1 },
  path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle', hardness: 0.6 },
  texture: { kind: 'grain', mapping: 'per-stamp', scale: 1 },
}

/** Convenience: layer id type alias for the harness. */
export type QALayerId = LayerId

export type QAHarness = {
  readonly engine: DrawingEngine
  readonly renderer: PaintSourceQAMockRenderer
  readonly layerId: LayerId
  /** Document size used by every scenario. */
  readonly docWidth: number
  readonly docHeight: number
  /** Tile size of the engine's history grid. */
  readonly tileSize: number
  dispose(): void
}

/**
 * Spin up a freshly initialised engine + mock renderer + single
 * paint_raster layer. The caller owns disposal; scenarios call it via
 * the result's `dispose()`.
 */
export const createQAHarness = (
  options: { width?: number; height?: number; docName?: string } = {},
): QAHarness => {
  const renderer = new PaintSourceQAMockRenderer()
  const engine = createDrawingEngine({ renderer })
  const width = options.width ?? QA_DOC_WIDTH
  const height = options.height ?? QA_DOC_HEIGHT
  const created = engine.createDocument({
    id: documentId(options.docName ?? 'paint-source-qa'),
    name: 'PaintSource QA',
    size: { width, height },
    background: { r: 1, g: 1, b: 1, a: 1 },
  })
  if (!created.ok) throw new Error(`createDocument: ${created.error.message}`)
  const reg = engine.registerBrush(QA_BRUSH)
  if (!reg.ok) throw new Error(`registerBrush: ${reg.error.message}`)
  const layer = engine.addLayer({ kind: 'paint_raster', name: 'qa-paint' })
  if (!layer.ok) throw new Error(`addLayer: ${layer.error.message}`)
  engine.setActiveLayer(layer.value.layerId)
  return {
    engine,
    renderer,
    layerId: layer.value.layerId,
    docWidth: width,
    docHeight: height,
    tileSize: QA_TILE_SIZE,
    dispose: () => engine.dispose(),
  }
}

/**
 * Build a `NormalizedInputSample`. Defaults match every other input
 * fixture in the codebase: pointerId 1, mouse, isPrimary, fixed
 * pressure of 0.6 (above the engine's drop threshold).
 */
export const sample = (
  overrides: Partial<NormalizedInputSample> = {},
): NormalizedInputSample => ({
  pointerId: 1,
  pointerType: 'mouse',
  phase: 'move',
  x: 0,
  y: 0,
  timestamp: 0,
  pressure: 0.6,
  tiltX: 0,
  tiltY: 0,
  isPrimary: true,
  ...overrides,
})

export const beginEvent = (x: number, y: number, t = 0): NormalizedInputEvent =>
  ({ kind: 'begin', sample: sample({ phase: 'begin', x, y, timestamp: t }) })

export const moveEvent = (
  pts: readonly { x: number; y: number; t: number }[],
): NormalizedInputEvent => ({
  kind: 'move',
  samples: pts.map(p => sample({ phase: 'move', x: p.x, y: p.y, timestamp: p.t })),
})

export const endEvent = (x: number, y: number, t = 0): NormalizedInputEvent =>
  ({ kind: 'end', sample: sample({ phase: 'end', x, y, timestamp: t }) })

/**
 * Helper: build a straight horizontal sweep of `count` move samples
 * from `(x0, y0)` to `(x1, y0)`. Timestamps are 5 ms apart by default
 * — well under any engine rate-limit so every stamp emits.
 */
export const horizontalMoves = (
  x0: number,
  x1: number,
  y: number,
  count = 8,
  startMs = 5,
  stepMs = 5,
): readonly { x: number; y: number; t: number }[] => {
  const out: { x: number; y: number; t: number }[] = []
  for (let i = 0; i < count; i++) {
    const t = startMs + i * stepMs
    const u = count <= 1 ? 1 : i / (count - 1)
    out.push({ x: x0 + (x1 - x0) * u, y, t })
  }
  return out
}

/** Build a vertical sweep, mirror of {@link horizontalMoves}. */
export const verticalMoves = (
  x: number,
  y0: number,
  y1: number,
  count = 8,
  startMs = 5,
  stepMs = 5,
): readonly { x: number; y: number; t: number }[] => {
  const out: { x: number; y: number; t: number }[] = []
  for (let i = 0; i < count; i++) {
    const t = startMs + i * stepMs
    const u = count <= 1 ? 1 : i / (count - 1)
    out.push({ x, y: y0 + (y1 - y0) * u, t })
  }
  return out
}

/**
 * Drive a complete stroke from begin → moves → finalize. Returns the
 * stroke id so the caller can read preview tiles between appendInput
 * and finalize via `harness.renderer.getPreviewTile(...)`.
 *
 * For scenarios that need a snapshot mid-stroke, use the lower-level
 * begin/append/finalize helpers below.
 */
export type DriveStrokeResult =
  | { ok: true; strokeId: StrokeId }
  | { ok: false; error: string }

export const driveStroke = (
  engine: DrawingEngine,
  invocation: Parameters<DrawingEngine['beginStroke']>[0],
  begin: NormalizedInputEvent,
  moves: NormalizedInputEvent | null,
  end: NormalizedInputEvent,
): DriveStrokeResult => {
  const r = engine.beginStroke(invocation, begin)
  if (!r.ok) return { ok: false, error: r.error.message }
  if (moves) {
    const mv = engine.appendInput(r.value.strokeId, moves)
    if (!mv.ok) return { ok: false, error: mv.error.message }
  }
  const fin = engine.finalizeStroke(r.value.strokeId, end)
  if (!fin.ok) return { ok: false, error: fin.error.message }
  return { ok: true, strokeId: r.value.strokeId }
}
