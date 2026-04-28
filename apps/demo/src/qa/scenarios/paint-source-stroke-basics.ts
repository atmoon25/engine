/**
 * Group 1: PaintSource stroke basics.
 *
 * Verifies the BrushCoverageMask × PaintSource pivot for the four
 * everyday paint sources: solid color, document-space rainbow
 * gradient, document-space stripes pattern, document-space image
 * texture. Each scenario asserts:
 *
 *   - the stroke writes visible pixels
 *   - solid red has no green/blue fringe (regression for the
 *     pen-up "yellow fringe" bug fixed in PR #50)
 *   - a preview tile snapshot taken before finalize matches the
 *     committed layer bytes byte-for-byte (mock renderer; no GPU
 *     rounding)
 *   - undo restores baseline; redo restores the post-finalize bytes
 */

import type { PaintSource } from '@drawtopia/engine-core'
import {
  measureRedFringe,
  comparePreviewToFinal,
  countPremultiplicationViolations,
} from '../paint-source-assertions.js'
import { createAssertionBuilder } from '../paint-source-qa-assertion-builder.js'
import {
  beginEvent, createQAHarness, endEvent, horizontalMoves, moveEvent,
  QA_BRUSH_ID,
} from '../paint-source-qa-harness.js'
import { buildCheckerTextureRGBA8 } from '../paint-source-qa-fixtures.js'
import { buildLayerThumbnail } from '../paint-source-qa-thumbnail.js'
import {
  firstPreviewTile, readMatchingLayerTile, snapshotAllTiles, tileMapsEqual,
  totalNonTransparentPixels,
} from '../paint-source-qa-tile-utils.js'
import type {
  PaintSourceQAScenarioMeta, PaintSourceQAScenarioResult,
} from '../paint-source-qa-types.js'

type StrokeBasicsConfig = {
  readonly id: string
  readonly name: string
  readonly description: string
  /** When true, run the no-green/blue-fringe assertion. */
  readonly checkSolidRedFringe: boolean
  buildPaint(harness: ReturnType<typeof createQAHarness>): PaintSource | null
}

const runStrokeBasicsScenario = (
  meta: PaintSourceQAScenarioMeta,
  config: StrokeBasicsConfig,
): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const harness = createQAHarness()
  try {
    const paint = config.buildPaint(harness)
    if (!paint) {
      ab.expect('paint source built', false, 'fixture builder returned null')
      return {
        ...meta, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }

    // Baseline: layer is empty before the stroke.
    const baseline = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )

    // Begin + append. We DO NOT finalize yet — we want to capture a
    // preview tile snapshot first.
    const begin = harness.engine.beginStroke(
      {
        brushId: QA_BRUSH_ID, toolMode: 'draw', layerId: harness.layerId,
        paint, paintSamplingSpace: 'document',
      },
      beginEvent(60, 80, 0),
    )
    if (!begin.ok) {
      ab.expect('beginStroke ok', false, begin.error.message)
      return {
        ...meta, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const strokeId = begin.value.strokeId
    harness.engine.appendInput(
      strokeId,
      moveEvent(horizontalMoves(60, 200, 80, 12)),
    )

    const previewTile = firstPreviewTile(harness.renderer, strokeId)
    ab.expect(
      'preview tile written during stroke',
      previewTile != null,
      previewTile == null ? 'no preview tiles recorded' : undefined,
    )
    if (previewTile != null) {
      const violations = countPremultiplicationViolations(previewTile.pixels)
      ab.expect(
        'preview tile is premultiplied (R/G/B ≤ A)',
        violations === 0,
        violations > 0 ? `${violations} pixel(s) violate premul invariant` : undefined,
      )
    }

    const fin = harness.engine.finalizeStroke(strokeId, endEvent(200, 80, 80))
    ab.expect('finalizeStroke ok', fin.ok, fin.ok ? undefined : fin.error.message)

    // No active preview after finalize.
    ab.expect(
      'no active preview after finalize',
      harness.renderer.countPreviewTiles(strokeId) === 0,
    )

    // Visible pixels written.
    const changed = totalNonTransparentPixels(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect(
      'stroke writes visible pixels',
      changed > 0,
      changed === 0 ? 'no non-transparent pixels in layer after finalize' : undefined,
    )

    // Preview/final parity — only when we captured a preview.
    let previewFinalMismatchPixels = 0
    if (previewTile != null) {
      const finalTile = readMatchingLayerTile(harness.renderer, harness.layerId, previewTile)
      const parity = comparePreviewToFinal(previewTile.pixels, finalTile)
      previewFinalMismatchPixels = parity.mismatchPixelCount
      ab.expect(
        'preview pixels match committed final pixels',
        parity.mismatchPixelCount === 0,
        parity.mismatchPixelCount > 0
          ? `${parity.mismatchPixelCount}/${parity.comparedPixelCount} pixel(s) diverged`
          : undefined,
      )
    }

    // Solid-red fringe check.
    let maxFringeScore = 0
    if (config.checkSolidRedFringe && previewTile != null) {
      const fringe = measureRedFringe(previewTile.pixels)
      maxFringeScore = fringe.maxFringeScore
      ab.expect(
        'no green/blue fringe on solid red',
        fringe.fringePixelCount === 0,
        fringe.fringePixelCount > 0
          ? `${fringe.fringePixelCount}/${fringe.sampleCount} fringe pixel(s); maxScore=${fringe.maxFringeScore}`
          : undefined,
      )
    }

    // Capture finalized tile state for redo comparison.
    const afterFinalize = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )

    // Undo → tiles equal baseline.
    const undo1 = harness.engine.undo()
    ab.expect('undo (stroke) ok', undo1.ok, undo1.ok ? undefined : undo1.error.message)
    const afterUndo = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect(
      'undo restores baseline tiles',
      tileMapsEqual(baseline, afterUndo),
      tileMapsEqual(baseline, afterUndo) ? undefined : 'undo did not restore baseline bytes',
    )

    // Redo → tiles equal post-finalize.
    const redo1 = harness.engine.redo()
    ab.expect('redo ok', redo1.ok, redo1.ok ? undefined : redo1.error.message)
    const afterRedo = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect(
      'redo restores post-finalize tiles',
      tileMapsEqual(afterFinalize, afterRedo),
      tileMapsEqual(afterFinalize, afterRedo) ? undefined : 'redo did not restore post-finalize bytes',
    )

    return {
      ...meta,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: {
        changedPixelCount: changed,
        maxFringeScore,
        previewFinalMismatchPixels,
      },
      thumbnail: buildLayerThumbnail(
        harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      ),
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...meta, passed: false,
      assertions: [
        { name: 'scenario completed without throwing', passed: false, message: (e as Error).message },
      ],
      durationMs: performance.now() - startedAt,
      errorMessage: (e as Error).message,
    }
  } finally {
    harness.dispose()
  }
}

export const scenario_solidRedStroke = (): PaintSourceQAScenarioResult =>
  runStrokeBasicsScenario(
    {
      id: 'solid-red-stroke',
      name: 'Solid red stroke',
      category: 'stroke-basics',
      description: 'Solid red PaintSource stroke. No fringe, preview/final parity, undo/redo stable.',
    },
    {
      id: 'solid-red-stroke',
      name: 'Solid red stroke',
      description: 'Solid red',
      checkSolidRedFringe: true,
      buildPaint: () => ({ kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }),
    },
  )

export const scenario_rainbowDocumentStroke = (): PaintSourceQAScenarioResult =>
  runStrokeBasicsScenario(
    {
      id: 'rainbow-document-stroke',
      name: 'Rainbow gradient (document)',
      category: 'stroke-basics',
      description: 'Document-space rainbow gradient stroke. Preview matches final commit; no pen-up pop.',
    },
    {
      id: 'rainbow-document-stroke',
      name: 'Rainbow gradient (document)',
      description: 'Rainbow gradient',
      checkSolidRedFringe: false,
      buildPaint: harness => ({
        kind: 'rainbow-gradient',
        from: { x: 0, y: 0 },
        to: { x: harness.docWidth, y: 0 },
        alpha: 1,
        repeat: 'repeat',
      }),
    },
  )

export const scenario_stripesDocumentStroke = (): PaintSourceQAScenarioResult =>
  runStrokeBasicsScenario(
    {
      id: 'stripes-document-stroke',
      name: 'Stripes pattern (document)',
      category: 'stroke-basics',
      description: 'Document-space stripes pattern. Preview matches final commit; tiles are premultiplied.',
    },
    {
      id: 'stripes-document-stroke',
      name: 'Stripes pattern (document)',
      description: 'Stripes pattern',
      checkSolidRedFringe: false,
      buildPaint: () => ({
        kind: 'procedural-pattern',
        pattern: 'stripes',
        foreground: { r: 1, g: 0.4, b: 0.2, a: 1 },
        background: { r: 1, g: 1, b: 1, a: 1 },
        size: 8,
        spacing: 16,
        angle: 0,
        opacity: 1,
      }),
    },
  )

export const scenario_imageTextureDocumentStroke = (): PaintSourceQAScenarioResult => {
  const meta: PaintSourceQAScenarioMeta = {
    id: 'image-texture-document-stroke',
    name: 'Image texture (document)',
    category: 'stroke-basics',
    description: 'Document-space image-pattern stroke using a deterministic 16×16 checker texture.',
  }
  return runStrokeBasicsScenario(meta, {
    id: meta.id,
    name: meta.name,
    description: meta.description,
    checkSolidRedFringe: false,
    buildPaint: harness => {
      const fixture = buildCheckerTextureRGBA8(16, 4)
      const reg = harness.engine.registerPaintImage({
        source: { kind: 'rgba8', width: fixture.width, height: fixture.height, data: fixture.data },
        name: 'qa-checker-16',
      })
      if (!reg.ok) return null
      return {
        kind: 'image-pattern',
        imageId: reg.value.imageId,
        opacity: 1,
        repeat: 'repeat',
        transform: { scaleX: 1, scaleY: 1, rotation: 0 },
      }
    },
  })
}
