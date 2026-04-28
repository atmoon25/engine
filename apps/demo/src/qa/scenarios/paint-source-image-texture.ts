/**
 * Group 3: Image-texture strokes.
 *
 * Verifies the image-pattern PaintSource path against a deterministic
 * 16×16 RGBA8 checker fixture (no host upload). Three sampling spaces
 * run separately so each can produce its own pass/fail.
 */

import type { PaintSource, PaintSourceStrokeSamplingSpace } from '@drawtopia/engine-core'
import { comparePreviewToFinal } from '../paint-source-assertions.js'
import { createAssertionBuilder } from '../paint-source-qa-assertion-builder.js'
import {
  beginEvent, createQAHarness, endEvent, horizontalMoves, moveEvent, QA_BRUSH_ID,
} from '../paint-source-qa-harness.js'
import { buildCheckerTextureRGBA8 } from '../paint-source-qa-fixtures.js'
import { buildLayerThumbnail } from '../paint-source-qa-thumbnail.js'
import {
  firstPreviewTile, readMatchingLayerTile, totalNonTransparentPixels,
} from '../paint-source-qa-tile-utils.js'
import type {
  PaintSourceQAScenarioMeta, PaintSourceQAScenarioResult,
} from '../paint-source-qa-types.js'

const runImageTextureScenario = (
  meta: PaintSourceQAScenarioMeta,
  samplingSpace: PaintSourceStrokeSamplingSpace,
): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const harness = createQAHarness()
  try {
    const fixture = buildCheckerTextureRGBA8(16, 4)
    const reg = harness.engine.registerPaintImage({
      source: { kind: 'rgba8', width: fixture.width, height: fixture.height, data: fixture.data },
      name: 'qa-checker',
    })
    ab.expect('image registers successfully', reg.ok, reg.ok ? undefined : reg.error.message)
    if (!reg.ok) {
      return {
        ...meta, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }

    const paint: PaintSource = {
      kind: 'image-pattern',
      imageId: reg.value.imageId,
      opacity: 1,
      repeat: 'repeat',
      transform: { scaleX: 1, scaleY: 1, rotation: 0 },
    }
    const begin = harness.engine.beginStroke(
      {
        brushId: QA_BRUSH_ID, toolMode: 'draw', layerId: harness.layerId,
        paint, paintSamplingSpace: samplingSpace,
      },
      beginEvent(80, 80, 0),
    )
    if (!begin.ok) {
      ab.expect('beginStroke ok', false, begin.error.message)
      return {
        ...meta, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const strokeId = begin.value.strokeId
    harness.engine.appendInput(strokeId, moveEvent(horizontalMoves(80, 220, 80, 12)))
    const previewTile = firstPreviewTile(harness.renderer, strokeId)
    ab.expect('preview tile written', previewTile != null)
    const fin = harness.engine.finalizeStroke(strokeId, endEvent(220, 80, 80))
    ab.expect('finalizeStroke ok', fin.ok, fin.ok ? undefined : fin.error.message)

    const changed = totalNonTransparentPixels(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect('stroke samples image visibly', changed > 0)

    let mismatch = 0
    if (previewTile) {
      const finalTile = readMatchingLayerTile(harness.renderer, harness.layerId, previewTile)
      const parity = comparePreviewToFinal(previewTile.pixels, finalTile)
      mismatch = parity.mismatchPixelCount
      ab.expect(
        'preview/final parity (image)',
        parity.mismatchPixelCount === 0,
        parity.mismatchPixelCount > 0
          ? `${parity.mismatchPixelCount}/${parity.comparedPixelCount} mismatched`
          : undefined,
      )
    }

    return {
      ...meta,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: { changedPixelCount: changed, previewFinalMismatchPixels: mismatch },
      thumbnail: buildLayerThumbnail(
        harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      ),
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...meta, passed: false,
      assertions: [{ name: 'scenario completed', passed: false, message: (e as Error).message }],
      durationMs: performance.now() - startedAt,
      errorMessage: (e as Error).message,
    }
  } finally {
    harness.dispose()
  }
}

export const scenario_imageTextureDocument = (): PaintSourceQAScenarioResult =>
  runImageTextureScenario(
    {
      id: 'image-texture-document',
      name: 'Image texture (document)',
      category: 'image-texture',
      description: '16×16 RGBA8 checker, document sampling space.',
    },
    'document',
  )

export const scenario_imageTextureStroke = (): PaintSourceQAScenarioResult =>
  runImageTextureScenario(
    {
      id: 'image-texture-stroke',
      name: 'Image texture (stroke)',
      category: 'image-texture',
      description: '16×16 RGBA8 checker, stroke-local sampling space.',
    },
    'stroke',
  )

export const scenario_imageTextureStamp = (): PaintSourceQAScenarioResult =>
  runImageTextureScenario(
    {
      id: 'image-texture-stamp',
      name: 'Image texture (stamp)',
      category: 'image-texture',
      description: '16×16 RGBA8 checker, stamp-local sampling space.',
    },
    'stamp',
  )
