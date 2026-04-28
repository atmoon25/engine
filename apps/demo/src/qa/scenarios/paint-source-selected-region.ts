/**
 * Group 4: Selected-region coloring-page brush.
 *
 * Verifies the brush-lock pathway shipped in PR #51: when the
 * stroke's `constraint` is the expanded mask of one region, the
 * committed pixels never leak outside the mask, even when the user
 * sweeps the brush from inside the region across the dividing line
 * into the adjacent region.
 *
 * The fixture is a synthetic two-region coloring page (left + right,
 * separated by a 2-pixel-wide black bar). We register the LEFT
 * region's mask, run the stroke, and assert nothing painted into the
 * RIGHT region's mask.
 */

import type { PaintSource } from '@drawtopia/engine-core'
import { countPixelsOutsideMask } from '../paint-source-assertions.js'
import { createAssertionBuilder } from '../paint-source-qa-assertion-builder.js'
import {
  beginEvent, createQAHarness, endEvent, horizontalMoves, moveEvent, QA_BRUSH_ID,
} from '../paint-source-qa-harness.js'
import {
  buildCheckerTextureRGBA8, buildTwoRegionFixture,
} from '../paint-source-qa-fixtures.js'
import { buildLayerThumbnail } from '../paint-source-qa-thumbnail.js'
import {
  forEachLayerTile, snapshotAllTiles, tileMapsEqual, totalNonTransparentPixels,
} from '../paint-source-qa-tile-utils.js'
import type {
  PaintSourceQAScenarioMeta, PaintSourceQAScenarioResult,
} from '../paint-source-qa-types.js'

type RegionScenarioConfig = {
  readonly id: string
  readonly name: string
  readonly description: string
  /**
   * Build the PaintSource. Receives the harness so image-pattern
   * variants can register a paint image. Returning `null` fails the
   * scenario with a clear assertion message.
   */
  buildPaint(harness: ReturnType<typeof createQAHarness>): PaintSource | null
}

const runSelectedRegionScenario = (
  config: RegionScenarioConfig,
): PaintSourceQAScenarioResult => {
  const meta: PaintSourceQAScenarioMeta = {
    id: config.id, name: config.name,
    category: 'selected-region', description: config.description,
  }
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const fixture = buildTwoRegionFixture(64, 32, 32)
  const harness = createQAHarness({ width: fixture.width, height: fixture.height })
  try {
    // Use the LEFT region's mask as an inline raster constraint.
    const baseline = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    const paint = config.buildPaint(harness)
    if (!paint) {
      ab.expect('PaintSource built', false, 'buildPaint returned null')
      return {
        ...meta, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    // Stroke starts safely inside the left region and sweeps across
    // the divider into the right region.
    const begin = harness.engine.beginStroke(
      {
        brushId: QA_BRUSH_ID, toolMode: 'draw', layerId: harness.layerId,
        paint, paintSamplingSpace: 'document',
        constraint: {
          kind: 'mask-inline',
          source: {
            kind: 'binary-mask',
            width: fixture.width, height: fixture.height,
            // Defensive copy: the engine treats the source as
            // caller-owned and may mutate after register.
            data: new Uint8Array(fixture.leftMask),
          },
          mode: 'inside',
        },
      },
      beginEvent(fixture.leftSample.x, fixture.leftSample.y, 0),
    )
    if (!begin.ok) {
      ab.expect('beginStroke ok', false, begin.error.message)
      return {
        ...meta, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const strokeId = begin.value.strokeId
    const moves = horizontalMoves(
      fixture.leftSample.x,
      // sweep clearly into the right region (past the divider)
      fixture.rightSample.x,
      fixture.leftSample.y,
      14,
    )
    harness.engine.appendInput(strokeId, moveEvent(moves))
    const fin = harness.engine.finalizeStroke(strokeId, endEvent(fixture.rightSample.x, fixture.leftSample.y, 80))
    ab.expect('finalizeStroke ok', fin.ok, fin.ok ? undefined : fin.error.message)

    const changed = totalNonTransparentPixels(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect(
      'stroke writes pixels inside left region',
      changed > 0,
      changed === 0 ? 'no pixels written; mask may be over-restrictive' : undefined,
    )

    // Stroke pixels must be inside the LEFT mask (counting outside as
    // any pixel where leftMask[idx] === 0). The divider line itself
    // counts as outside; the test fixture pretends line art is an
    // overlay rather than paint, matching how the demo splits paint
    // and line-art layers.
    let outsideLeft = 0
    forEachLayerTile(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      (tx, ty, tile) => {
        outsideLeft += countPixelsOutsideMask(
          tile, harness.tileSize, tx, ty, fixture.leftMask, fixture.width, fixture.height,
        )
      },
    )
    ab.expect(
      'no paint outside left region mask',
      outsideLeft === 0,
      outsideLeft > 0 ? `${outsideLeft} pixel(s) outside left mask` : undefined,
    )

    // And: zero overlap with the right region. This is the
    // "boundary-cross" assertion — it's what catches the regression
    // where the brush leaks across the dividing line.
    let inRight = 0
    forEachLayerTile(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      (tx, ty, tile) => {
        // "outside" of right-mask = inside left or on the line; we
        // want to count "inside right" instead.
        // countPixelsOutsideMask + subtract from total non-transparent
        // is the inverse, but there's a dedicated helper.
        const inside = countPixelsInsideRightMask(
          tile, harness.tileSize, tx, ty, fixture.rightMask, fixture.width, fixture.height,
        )
        inRight += inside
      },
    )
    ab.expect(
      'no paint bled into adjacent region',
      inRight === 0,
      inRight > 0 ? `${inRight} pixel(s) painted in right region` : undefined,
    )

    // Undo restores baseline.
    const undo1 = harness.engine.undo()
    ab.expect('undo ok', undo1.ok, undo1.ok ? undefined : undo1.error.message)
    const afterUndo = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect('undo restores baseline', tileMapsEqual(baseline, afterUndo))
    const redo1 = harness.engine.redo()
    ab.expect('redo ok', redo1.ok, redo1.ok ? undefined : redo1.error.message)

    return {
      ...meta,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: {
        changedPixelCount: changed,
        outsideMaskPaintedPixels: outsideLeft + inRight,
      },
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

/**
 * Local helper — counts non-transparent pixels of the tile that fall
 * INSIDE a binary mask. Mirror of {@link countPixelsOutsideMask} so
 * the boundary-cross assertion can read positively.
 */
const countPixelsInsideRightMask = (
  tile: Uint8Array,
  tileSize: number,
  tileX: number,
  tileY: number,
  mask: Uint8Array,
  maskWidth: number,
  maskHeight: number,
): number => {
  let count = 0
  for (let row = 0; row < tileSize; row++) {
    for (let col = 0; col < tileSize; col++) {
      const idx = (row * tileSize + col) * 4
      const a = tile[idx + 3] ?? 0
      if (a === 0) continue
      const docX = tileX * tileSize + col
      const docY = tileY * tileSize + (tileSize - 1 - row)
      if (docX < 0 || docY < 0 || docX >= maskWidth || docY >= maskHeight) continue
      if ((mask[docY * maskWidth + docX] ?? 0) !== 0) count++
    }
  }
  return count
}

export const scenario_coloringPageRainbowRegionBrush = (): PaintSourceQAScenarioResult =>
  runSelectedRegionScenario({
    id: 'coloring-page-rainbow-region-brush',
    name: 'Coloring page: rainbow region brush',
    description: 'Rainbow PaintSource stroke clipped to LEFT region; sweep crosses the divider.',
    buildPaint: () => ({
      kind: 'rainbow-gradient',
      from: { x: 0, y: 0 },
      to: { x: 100, y: 0 },
      alpha: 1,
      repeat: 'repeat',
    }),
  })

export const scenario_coloringPageImageRegionBrush = (): PaintSourceQAScenarioResult =>
  runSelectedRegionScenario({
    id: 'coloring-page-image-region-brush',
    name: 'Coloring page: image region brush',
    description:
      'Image-pattern PaintSource (16×16 RGBA8 checker) clipped to the LEFT region — covers the combined image-pattern × selected-region path.',
    buildPaint: harness => {
      const fixture = buildCheckerTextureRGBA8(16, 4)
      const reg = harness.engine.registerPaintImage({
        source: { kind: 'rgba8', width: fixture.width, height: fixture.height, data: fixture.data },
        name: 'qa-region-checker',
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

export const scenario_coloringPageRegionBoundaryCross = (): PaintSourceQAScenarioResult =>
  runSelectedRegionScenario({
    id: 'coloring-page-region-boundary-cross',
    name: 'Coloring page: boundary cross',
    description: 'Solid red stroke explicitly sweeps from left region into right region; bytes must remain in left.',
    buildPaint: () => ({ kind: 'solid', color: { r: 1, g: 0.1, b: 0.1, a: 1 } }),
  })
