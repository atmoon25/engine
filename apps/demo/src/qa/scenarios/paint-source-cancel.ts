/**
 * Group 6: Cancel behavior.
 *
 * After cancelling a stroke, the engine must:
 *   - clear every preview tile recorded for the stroke
 *   - leave the layer pixels exactly as they were before begin
 *   - not record a history entry (so undo doesn't pop a no-op)
 */

import { createAssertionBuilder } from '../paint-source-qa-assertion-builder.js'
import {
  beginEvent, createQAHarness, horizontalMoves, moveEvent, QA_BRUSH_ID,
} from '../paint-source-qa-harness.js'
import { buildTwoRegionFixture } from '../paint-source-qa-fixtures.js'
import { buildLayerThumbnail } from '../paint-source-qa-thumbnail.js'
import {
  snapshotAllTiles, tileMapsEqual,
} from '../paint-source-qa-tile-utils.js'
import type {
  PaintSourceQAScenarioMeta, PaintSourceQAScenarioResult,
} from '../paint-source-qa-types.js'

export const scenario_paintSourceStrokeCancel = (): PaintSourceQAScenarioResult => {
  const meta: PaintSourceQAScenarioMeta = {
    id: 'paint-source-stroke-cancel',
    name: 'PaintSource stroke: cancel',
    category: 'cancel',
    description: 'Begin a PaintSource stroke, append moves, cancel — no preview tiles, no committed pixels, no history.',
  }
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const harness = createQAHarness()
  try {
    const baseline = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    const r = harness.engine.beginStroke(
      {
        brushId: QA_BRUSH_ID, toolMode: 'draw', layerId: harness.layerId,
        paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
        paintSamplingSpace: 'document',
      },
      beginEvent(80, 80, 0),
    )
    if (!r.ok) {
      ab.expect('beginStroke ok', false, r.error.message)
      return { ...meta, passed: false, assertions: ab.build(), durationMs: performance.now() - startedAt }
    }
    const strokeId = r.value.strokeId
    harness.engine.appendInput(strokeId, moveEvent(horizontalMoves(80, 200, 80, 10)))

    ab.expect(
      'preview tiles present mid-stroke',
      harness.renderer.countPreviewTiles(strokeId) > 0,
    )

    const cancel = harness.engine.cancelStroke(strokeId)
    ab.expect('cancelStroke ok', cancel.ok, cancel.ok ? undefined : cancel.error.message)
    ab.expect(
      'no preview tiles after cancel',
      harness.renderer.countPreviewTiles(strokeId) === 0,
    )

    const afterCancel = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect(
      'layer matches baseline after cancel',
      tileMapsEqual(baseline, afterCancel),
      tileMapsEqual(baseline, afterCancel) ? undefined : 'layer pixels diverged from baseline',
    )

    // No history entry: the addLayer call before the stroke was the
    // last thing recorded. Two undos pop addLayer + (possibly) the
    // initial document add; a third must fail.
    const u1 = harness.engine.undo()
    ab.expect('first undo (addLayer) ok', u1.ok)
    const u2 = harness.engine.undo()
    ab.expect('second undo fails (no stroke entry)', !u2.ok)

    return {
      ...meta,
      passed: ab.allPassed(),
      assertions: ab.build(),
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

export const scenario_regionBrushCancel = (): PaintSourceQAScenarioResult => {
  const meta: PaintSourceQAScenarioMeta = {
    id: 'region-brush-cancel',
    name: 'Region brush: cancel',
    category: 'cancel',
    description: 'Begin a constrained PaintSource stroke (left-region mask), cancel — no preview tiles remain.',
  }
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const fixture = buildTwoRegionFixture(64, 32, 32)
  const harness = createQAHarness({ width: fixture.width, height: fixture.height })
  try {
    const baseline = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    const r = harness.engine.beginStroke(
      {
        brushId: QA_BRUSH_ID, toolMode: 'draw', layerId: harness.layerId,
        paint: { kind: 'solid', color: { r: 0.2, g: 0.5, b: 0.9, a: 1 } },
        paintSamplingSpace: 'document',
        constraint: {
          kind: 'mask-inline',
          source: {
            kind: 'binary-mask',
            width: fixture.width, height: fixture.height,
            data: new Uint8Array(fixture.leftMask),
          },
          mode: 'inside',
        },
      },
      beginEvent(fixture.leftSample.x, fixture.leftSample.y, 0),
    )
    if (!r.ok) {
      ab.expect('beginStroke ok', false, r.error.message)
      return { ...meta, passed: false, assertions: ab.build(), durationMs: performance.now() - startedAt }
    }
    const strokeId = r.value.strokeId
    harness.engine.appendInput(strokeId, moveEvent(horizontalMoves(
      fixture.leftSample.x, fixture.rightSample.x, fixture.leftSample.y, 8,
    )))
    ab.expect('preview tiles present', harness.renderer.countPreviewTiles(strokeId) > 0)

    const cancel = harness.engine.cancelStroke(strokeId)
    ab.expect('cancelStroke ok', cancel.ok, cancel.ok ? undefined : cancel.error.message)
    ab.expect('no preview tiles after cancel', harness.renderer.countPreviewTiles(strokeId) === 0)

    const afterCancel = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect('layer matches baseline after cancel', tileMapsEqual(baseline, afterCancel))
    return {
      ...meta,
      passed: ab.allPassed(),
      assertions: ab.build(),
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
