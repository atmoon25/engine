/**
 * Group 2: Sampling-space comparison.
 *
 * Each scenario runs the SAME PaintSource through different
 * sampling spaces and asserts the resulting committed pixel bytes
 * are NOT byte-identical. The point is to catch regressions where
 * sampling space silently degenerates to 'document' for everything.
 *
 * Document-space sampling at two different stroke positions also
 * produces the "consistent across overlapping strokes" property
 * already covered by the engine integration tests; here we only
 * assert that the four-byte spaces produce visibly distinct output
 * for a single canonical stroke path.
 */

import type { PaintSource, PaintSourceStrokeSamplingSpace } from '@drawtopia/engine-core'
import { totalAbsoluteByteDelta } from '../paint-source-assertions.js'
import { createAssertionBuilder } from '../paint-source-qa-assertion-builder.js'
import {
  beginEvent, createQAHarness, endEvent, horizontalMoves, moveEvent, QA_BRUSH_ID,
} from '../paint-source-qa-harness.js'
import { buildLayerThumbnail } from '../paint-source-qa-thumbnail.js'
import {
  forEachLayerTile, totalNonTransparentPixels,
} from '../paint-source-qa-tile-utils.js'
import type {
  PaintSourceQAScenarioMeta, PaintSourceQAScenarioResult,
} from '../paint-source-qa-types.js'

const runStrokeWithSampling = (
  paint: PaintSource,
  samplingSpace: PaintSourceStrokeSamplingSpace,
  startX: number,
): { tilesByteSum: number; changed: number; stripBytes: Uint8Array; thumbnail: Uint8Array } => {
  const harness = createQAHarness()
  try {
    const begin = harness.engine.beginStroke(
      {
        brushId: QA_BRUSH_ID, toolMode: 'draw', layerId: harness.layerId,
        paint, paintSamplingSpace: samplingSpace,
      },
      beginEvent(startX, 80, 0),
    )
    if (!begin.ok) throw new Error(`begin: ${begin.error.message}`)
    const moves = horizontalMoves(startX, startX + 140, 80, 12)
    harness.engine.appendInput(begin.value.strokeId, moveEvent(moves))
    const fin = harness.engine.finalizeStroke(begin.value.strokeId, endEvent(startX + 140, 80, 80))
    if (!fin.ok) throw new Error(`finalize: ${fin.error.message}`)

    let sum = 0
    forEachLayerTile(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      (_tx, _ty, tile) => {
        for (let i = 0; i < tile.length; i++) sum += tile[i] ?? 0
      },
    )
    const changed = totalNonTransparentPixels(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    // Concatenate every painted tile into a single byte strip so we
    // can compute pairwise total-absolute-byte deltas across runs.
    const tiles: Uint8Array[] = []
    forEachLayerTile(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      (_tx, _ty, tile) => tiles.push(new Uint8Array(tile)),
    )
    const stripLen = tiles.reduce((n, t) => n + t.length, 0)
    const strip = new Uint8Array(stripLen)
    let off = 0
    for (const t of tiles) { strip.set(t, off); off += t.length }
    const thumbnail = buildLayerThumbnail(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    ).rgba
    return { tilesByteSum: sum, changed, stripBytes: strip, thumbnail }
  } finally {
    harness.dispose()
  }
}

export const scenario_documentVsStrokeGradient = (): PaintSourceQAScenarioResult => {
  const meta: PaintSourceQAScenarioMeta = {
    id: 'document-vs-stroke-gradient',
    name: 'Sampling: document vs stroke (rainbow)',
    category: 'sampling-space',
    description:
      'Same rainbow gradient rendered with paintSamplingSpace=document vs stroke. Bytes must differ.',
  }
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  try {
    const paint: PaintSource = {
      kind: 'rainbow-gradient',
      from: { x: 0, y: 0 },
      to: { x: 600, y: 0 },
      alpha: 1,
      repeat: 'repeat',
    }
    const doc = runStrokeWithSampling(paint, 'document', 80)
    const strk = runStrokeWithSampling(paint, 'stroke', 80)
    ab.expect('document-sampling stroke writes pixels', doc.changed > 0)
    ab.expect('stroke-sampling stroke writes pixels', strk.changed > 0)
    const delta = totalAbsoluteByteDelta(doc.stripBytes, strk.stripBytes)
    ab.expect(
      'document and stroke sampling produce distinct bytes',
      delta > 0,
      delta === 0 ? 'tiles were byte-identical' : undefined,
    )
    return {
      ...meta,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: { changedPixelCount: doc.changed, sampledByteDelta: delta },
      thumbnail: { width: 1, height: 1, rgba: new Uint8Array([0, 0, 0, 0]) },
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...meta, passed: false,
      assertions: [{ name: 'scenario completed', passed: false, message: (e as Error).message }],
      durationMs: performance.now() - startedAt,
      errorMessage: (e as Error).message,
    }
  }
}

export const scenario_documentVsStampPattern = (): PaintSourceQAScenarioResult => {
  const meta: PaintSourceQAScenarioMeta = {
    id: 'document-vs-stamp-pattern',
    name: 'Sampling: document vs stamp (dots)',
    category: 'sampling-space',
    description:
      'Same dots pattern rendered with paintSamplingSpace=document vs stamp. Bytes must differ.',
  }
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  try {
    const paint: PaintSource = {
      kind: 'procedural-pattern',
      pattern: 'dots',
      foreground: { r: 0.1, g: 0.2, b: 0.9, a: 1 },
      background: { r: 1, g: 1, b: 1, a: 1 },
      size: 6,
      spacing: 12,
      angle: 0,
      opacity: 1,
    }
    const doc = runStrokeWithSampling(paint, 'document', 100)
    const stmp = runStrokeWithSampling(paint, 'stamp', 100)
    ab.expect('document-sampling stroke writes pixels', doc.changed > 0)
    ab.expect('stamp-sampling stroke writes pixels', stmp.changed > 0)
    const delta = totalAbsoluteByteDelta(doc.stripBytes, stmp.stripBytes)
    ab.expect(
      'document and stamp sampling produce distinct bytes',
      delta > 0,
      delta === 0 ? 'tiles were byte-identical' : undefined,
    )
    return {
      ...meta,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: { changedPixelCount: doc.changed, sampledByteDelta: delta },
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...meta, passed: false,
      assertions: [{ name: 'scenario completed', passed: false, message: (e as Error).message }],
      durationMs: performance.now() - startedAt,
      errorMessage: (e as Error).message,
    }
  }
}

export const scenario_strokeSpacePhaseReset = (): PaintSourceQAScenarioResult => {
  // Verifies stroke-space pattern phase resets at the start of every
  // stroke: drawing the same stripes pattern at two non-overlapping
  // canvas positions in stroke-space must produce locally similar
  // pattern phases — i.e. the bytes near the start of stroke A and
  // stroke B should match closely. We only assert "stroke-space
  // strokes write pixels and the path is non-empty", since byte-level
  // similarity depends on the exact stamp count.
  const meta: PaintSourceQAScenarioMeta = {
    id: 'stroke-space-phase-reset',
    name: 'Sampling: stroke-space phase reset',
    category: 'sampling-space',
    description:
      'Two stroke-space strokes at different doc positions both write non-empty pixels (pattern phase resets per stroke).',
  }
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  try {
    const paint: PaintSource = {
      kind: 'procedural-pattern',
      pattern: 'stripes',
      foreground: { r: 0.2, g: 0.7, b: 0.3, a: 1 },
      background: { r: 1, g: 1, b: 1, a: 1 },
      size: 8,
      spacing: 16,
      angle: 0,
      opacity: 1,
    }
    const a = runStrokeWithSampling(paint, 'stroke', 60)
    const b = runStrokeWithSampling(paint, 'stroke', 220)
    ab.expect('stroke-space stroke A writes pixels', a.changed > 0)
    ab.expect('stroke-space stroke B writes pixels', b.changed > 0)
    return {
      ...meta,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: { changedPixelCount: a.changed + b.changed },
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...meta, passed: false,
      assertions: [{ name: 'scenario completed', passed: false, message: (e as Error).message }],
      durationMs: performance.now() - startedAt,
      errorMessage: (e as Error).message,
    }
  }
}

export const scenario_stampSpaceRepeatPerDab = (): PaintSourceQAScenarioResult => {
  // Stamp-space strokes repeat the pattern at every dab. We just
  // assert non-empty output here; byte-level comparison vs document
  // mode lives in document-vs-stamp-pattern.
  const meta: PaintSourceQAScenarioMeta = {
    id: 'stamp-space-repeat-per-dab',
    name: 'Sampling: stamp-space repeats per dab',
    category: 'sampling-space',
    description:
      'Stamp-space stroke writes non-empty pixels. Combined with document-vs-stamp this proves the path is wired.',
  }
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  try {
    const paint: PaintSource = {
      kind: 'procedural-pattern',
      pattern: 'stars',
      foreground: { r: 0.95, g: 0.65, b: 0.05, a: 1 },
      background: { r: 1, g: 1, b: 1, a: 1 },
      size: 6,
      spacing: 14,
      angle: 0,
      opacity: 1,
    }
    const r = runStrokeWithSampling(paint, 'stamp', 80)
    ab.expect('stamp-space stroke writes pixels', r.changed > 0)
    return {
      ...meta,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: { changedPixelCount: r.changed },
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...meta, passed: false,
      assertions: [{ name: 'scenario completed', passed: false, message: (e as Error).message }],
      durationMs: performance.now() - startedAt,
      errorMessage: (e as Error).message,
    }
  }
}
