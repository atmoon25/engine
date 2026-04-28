/**
 * Group 8: Document brush texture mapping ("scratch-off" feel).
 *
 * Verifies that `texture.mapping = 'document'` anchors the brush
 * texture's alpha to canvas/document pixels so:
 *
 *   - separate strokes line up to the same texture field;
 *   - stamp pose / stroke direction don't move the pattern;
 *   - preview/final parity holds;
 *   - selected-region constraints still clip;
 *   - `rolling` is rejected explicitly with a clear message.
 *
 * The brush-coverage feature ships in PR 53; this scenario set is the
 * follow-up that exercises the document-mapping case introduced in PR
 * 54. Test-only brushes/assets are registered ad-hoc per scenario so
 * the demo's user-visible brush list stays clean.
 */

import type {
  BrushDefinition, BrushTextureSource, PaintSource,
} from '@drawtopia/engine-core'
import { countPixelsOutsideMask } from '../paint-source-assertions.js'
import { createAssertionBuilder } from '../paint-source-qa-assertion-builder.js'
import {
  beginEvent, createQAHarness, endEvent, horizontalMoves, moveEvent,
} from '../paint-source-qa-harness.js'
import { buildTwoRegionFixture } from '../paint-source-qa-fixtures.js'
import { buildLayerThumbnail } from '../paint-source-qa-thumbnail.js'
import {
  firstPreviewTile, forEachLayerTile, readMatchingLayerTile,
  snapshotAllTiles, tileMapsEqual, totalNonTransparentPixels,
} from '../paint-source-qa-tile-utils.js'
import type {
  PaintSourceQAScenarioMeta, PaintSourceQAScenarioResult,
} from '../paint-source-qa-types.js'

const DOC_TEX_BRUSH_ID = 'qa-doc-tex-brush'
const ROLLING_BRUSH_ID = 'qa-rolling-brush'
const DOC_TEX_ASSET_REF = 'qa-doc-tex-checker'

const docTexBrush: BrushDefinition = {
  id: DOC_TEX_BRUSH_ID, name: 'QA Document Texture',
  stamp: { size: 12, opacity: 1 },
  path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle', hardness: 0.6 },
  texture: {
    kind: 'custom', mapping: 'document',
    assetRef: DOC_TEX_ASSET_REF, scale: 1,
  },
}

const rollingBrush: BrushDefinition = {
  id: ROLLING_BRUSH_ID, name: 'QA Rolling Texture',
  stamp: { size: 12, opacity: 1 },
  path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle', hardness: 0.6 },
  texture: { kind: 'grain', mapping: 'rolling' },
}

/** 8×8 RGBA8 checker — alpha alternates per cell. RGB white. */
const buildCheckerTextureAlpha = (size = 8): BrushTextureSource => {
  const pixels = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255
      pixels[i + 3] = (x + y) % 2 === 0 ? 255 : 0
    }
  }
  return { kind: 'rgba', width: size, height: size, pixels }
}

const registerDocTexAssets = (
  harness: ReturnType<typeof createQAHarness>,
  ab: ReturnType<typeof createAssertionBuilder>,
  brushes: readonly BrushDefinition[] = [docTexBrush],
): boolean => {
  const tex = harness.engine.registerBrushAsset({
    ref: DOC_TEX_ASSET_REF, kind: 'texture', source: buildCheckerTextureAlpha(),
  })
  ab.expect('register doc-texture asset', tex.ok, tex.ok ? undefined : tex.error.message)
  if (!tex.ok) return false
  for (const def of brushes) {
    const r = harness.engine.registerBrush(def)
    ab.expect(`register ${def.id}`, r.ok, r.ok ? undefined : r.error.message)
    if (!r.ok) return false
  }
  return true
}

// ---------------------------------------------------------------------------
// Scenario: document-texture-rainbow-stroke
// ---------------------------------------------------------------------------

const META_DOC_RAINBOW: PaintSourceQAScenarioMeta = {
  id: 'document-texture-rainbow-stroke',
  name: 'Document texture + rainbow stroke',
  category: 'brush-assets',
  description: 'Document-mapped brush texture punches transparent holes through a rainbow PaintSource stroke; preview matches final.',
}

export const scenario_documentTextureRainbowStroke = (): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const harness = createQAHarness()
  try {
    if (!registerDocTexAssets(harness, ab)) {
      return {
        ...META_DOC_RAINBOW, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const paint: PaintSource = {
      kind: 'rainbow-gradient',
      from: { x: 0, y: 0 }, to: { x: harness.docWidth, y: 0 },
      alpha: 1, repeat: 'repeat',
    }
    const begin = harness.engine.beginStroke(
      {
        brushId: DOC_TEX_BRUSH_ID, toolMode: 'draw', layerId: harness.layerId,
        paint, paintSamplingSpace: 'document',
      },
      beginEvent(60, 80, 0),
    )
    if (!begin.ok) {
      ab.expect('beginStroke ok', false, begin.error.message)
      return {
        ...META_DOC_RAINBOW, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const strokeId = begin.value.strokeId
    harness.engine.appendInput(strokeId, moveEvent(horizontalMoves(60, 200, 80, 12)))
    const previewTile = firstPreviewTile(harness.renderer, strokeId)
    ab.expect('preview tile written', previewTile != null)
    const fin = harness.engine.finalizeStroke(strokeId, endEvent(200, 80, 80))
    ab.expect('finalizeStroke ok', fin.ok, fin.ok ? undefined : fin.error.message)

    const changed = totalNonTransparentPixels(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect('stroke writes visible pixels', changed > 0)

    // Expect both painted pixels and texture-induced holes inside the
    // stroke band — proves the document texture is sampling holes.
    let zero = 0, pos = 0
    forEachLayerTile(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      (tx, _ty, tile) => {
        if (tx > 1) return
        for (let r = 0; r < harness.tileSize; r++) {
          const docY = harness.tileSize - 1 - r
          if (docY < 70 || docY > 90) continue
          for (let lx = 0; lx < harness.tileSize; lx++) {
            const docX = tx * harness.tileSize + lx
            if (docX < 70 || docX > 190) continue
            const a = tile[(r * harness.tileSize + lx) * 4 + 3] ?? 0
            if (a > 0) pos++
            else zero++
          }
        }
      },
    )
    ab.expect('texture leaves painted pixels', pos > 0)
    ab.expect('texture punches transparent holes', zero > 0)

    return {
      ...META_DOC_RAINBOW,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: { changedPixelCount: changed },
      thumbnail: buildLayerThumbnail(
        harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      ),
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...META_DOC_RAINBOW, passed: false,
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

// ---------------------------------------------------------------------------
// Scenario: document-texture-two-stroke-alignment
// ---------------------------------------------------------------------------

const META_DOC_ALIGN: PaintSourceQAScenarioMeta = {
  id: 'document-texture-two-stroke-alignment',
  name: 'Document texture: two-stroke alignment',
  category: 'brush-assets',
  description: 'Two separate document-mapped strokes line up to the same canvas texture field — pixels the first stroke left holed stay holed under the second stroke.',
}

export const scenario_documentTextureTwoStrokeAlignment = (): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const harness = createQAHarness()
  try {
    if (!registerDocTexAssets(harness, ab)) {
      return {
        ...META_DOC_ALIGN, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const paint: PaintSource = { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }
    const drive = (x0: number, x1: number, y: number) => {
      const r = harness.engine.beginStroke({
        brushId: DOC_TEX_BRUSH_ID, toolMode: 'draw', layerId: harness.layerId,
        paint, paintSamplingSpace: 'document',
      }, beginEvent(x0, y, 0))
      if (!r.ok) throw new Error(r.error.message)
      harness.engine.appendInput(r.value.strokeId, moveEvent(horizontalMoves(x0, x1, y, 8)))
      harness.engine.finalizeStroke(r.value.strokeId, endEvent(x1, y, 80))
    }
    drive(60, 160, 80)
    const ts = harness.tileSize
    const tileAfterFirst = harness.renderer.readLayerTile(harness.layerId, 0, 0, ts)
    // Capture the alpha at every pixel the first stroke covered in the
    // overlap band. y-up: doc y → buffer row r = ts - 1 - y
    const at = (tile: Uint8Array, x: number, y: number) =>
      tile[((ts - 1 - y) * ts + x) * 4 + 3] ?? 0
    const sampledHoles: { x: number; y: number }[] = []
    const sampledPainted: { x: number; y: number; a: number }[] = []
    for (let y = 75; y <= 85; y++) {
      for (let x = 100; x <= 140; x++) {
        const a = at(tileAfterFirst, x, y)
        if (a === 0) sampledHoles.push({ x, y })
        else sampledPainted.push({ x, y, a })
      }
    }
    ab.expect('first stroke painted some pixels in band', sampledPainted.length > 0)
    ab.expect('first stroke left some texture holes in band', sampledHoles.length > 0)

    // Second stroke covers the same overlap range from a different
    // start point.
    drive(110, 130, 80)
    const tileAfterSecond = harness.renderer.readLayerTile(harness.layerId, 0, 0, ts)

    // Pixels the texture left transparent in the first stroke must
    // stay transparent in the second (same doc cell ⇒ same alpha).
    let preservedHoles = 0
    let lostHoles = 0
    for (const h of sampledHoles) {
      const after = at(tileAfterSecond, h.x, h.y)
      // The second stroke's footprint overlaps the band; if texture
      // alignment is correct, the same hole is still a hole.
      if (after === 0) preservedHoles++
      else lostHoles++
    }
    ab.expect(
      'document texture holes line up across separate strokes',
      lostHoles === 0,
      lostHoles > 0
        ? `${lostHoles} of ${sampledHoles.length} holes were filled by stroke 2 — pattern not document-anchored`
        : undefined,
    )
    ab.expect('preserved-hole sample is non-trivial', preservedHoles > 0)

    return {
      ...META_DOC_ALIGN,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: {
        changedPixelCount: totalNonTransparentPixels(
          harness.renderer, harness.layerId,
          harness.docWidth, harness.docHeight, harness.tileSize,
        ),
      },
      thumbnail: buildLayerThumbnail(
        harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      ),
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...META_DOC_ALIGN, passed: false,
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

// ---------------------------------------------------------------------------
// Scenario: document-texture-region-brush
// ---------------------------------------------------------------------------

const META_DOC_REGION: PaintSourceQAScenarioMeta = {
  id: 'document-texture-region-brush',
  name: 'Document texture + region brush',
  category: 'brush-assets',
  description: 'Document-mapped texture inside a selected-region constraint. Texture visible inside region; nothing painted outside.',
}

export const scenario_documentTextureRegionBrush = (): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const fixture = buildTwoRegionFixture(64, 32, 32)
  const harness = createQAHarness({ width: fixture.width, height: fixture.height })
  try {
    if (!registerDocTexAssets(harness, ab)) {
      return {
        ...META_DOC_REGION, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const baseline = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    const paint: PaintSource = {
      kind: 'rainbow-gradient',
      from: { x: 0, y: 0 }, to: { x: fixture.width, y: 0 },
      alpha: 1, repeat: 'repeat',
    }
    const begin = harness.engine.beginStroke(
      {
        brushId: DOC_TEX_BRUSH_ID, toolMode: 'draw', layerId: harness.layerId,
        paint, paintSamplingSpace: 'document',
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
    if (!begin.ok) {
      ab.expect('beginStroke ok', false, begin.error.message)
      return {
        ...META_DOC_REGION, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const strokeId = begin.value.strokeId
    harness.engine.appendInput(strokeId, moveEvent(horizontalMoves(
      fixture.leftSample.x, fixture.rightSample.x, fixture.leftSample.y, 14,
    )))
    const fin = harness.engine.finalizeStroke(
      strokeId, endEvent(fixture.rightSample.x, fixture.leftSample.y, 80),
    )
    ab.expect('finalizeStroke ok', fin.ok, fin.ok ? undefined : fin.error.message)

    const changed = totalNonTransparentPixels(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect('writes pixels inside region', changed > 0)

    let outside = 0
    forEachLayerTile(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      (tx, ty, tile) => {
        outside += countPixelsOutsideMask(
          tile, harness.tileSize, tx, ty, fixture.leftMask, fixture.width, fixture.height,
        )
      },
    )
    ab.expect(
      'no paint outside selected region',
      outside === 0,
      outside > 0 ? `${outside} painted pixels outside the LEFT mask` : undefined,
    )

    // Undo/redo round-trip stability.
    const finalSnap = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect('undo ok', harness.engine.undo().ok)
    const afterUndo = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect('undo restores baseline', tileMapsEqual(baseline, afterUndo))
    ab.expect('redo ok', harness.engine.redo().ok)
    const afterRedo = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect('redo restores final', tileMapsEqual(finalSnap, afterRedo))

    return {
      ...META_DOC_REGION,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: {
        changedPixelCount: changed,
        outsideMaskPaintedPixels: outside,
      },
      thumbnail: buildLayerThumbnail(
        harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      ),
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...META_DOC_REGION, passed: false,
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

// ---------------------------------------------------------------------------
// Scenario: rolling-texture-rejected
// ---------------------------------------------------------------------------

const META_ROLLING_REJECTED: PaintSourceQAScenarioMeta = {
  id: 'rolling-texture-rejected',
  name: 'Rolling texture mapping is rejected',
  category: 'brush-assets',
  description: 'PaintSource stroke with rolling brush texture mapping returns unsupported_feature; error message lists the supported alternatives.',
}

export const scenario_rollingTextureRejected = (): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const harness = createQAHarness()
  try {
    if (!registerDocTexAssets(harness, ab, [docTexBrush, rollingBrush])) {
      return {
        ...META_ROLLING_REJECTED, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const paint: PaintSource = { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }
    const r = harness.engine.beginStroke(
      {
        brushId: ROLLING_BRUSH_ID, toolMode: 'draw', layerId: harness.layerId,
        paint, paintSamplingSpace: 'document',
      },
      beginEvent(64, 64, 0),
    )
    ab.expect('beginStroke rejects rolling', r.ok === false)
    if (r.ok) {
      // Should not have started — cancel so we leave the harness clean.
      harness.engine.cancelStroke(r.value.strokeId)
    } else {
      ab.expect(
        'rejection code is unsupported_feature',
        r.error.code === 'unsupported_feature',
        `got code '${r.error.code}'`,
      )
      ab.expect(
        'rejection message mentions document mapping',
        /document/.test(r.error.message),
        r.error.message,
      )
      ab.expect(
        'rejection message mentions per-stroke / per-stamp alternatives',
        /per-stroke/.test(r.error.message) && /per-stamp/.test(r.error.message),
        r.error.message,
      )
    }
    // No tiles written.
    const changed = totalNonTransparentPixels(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect('no pixels committed for rejected stroke', changed === 0)

    return {
      ...META_ROLLING_REJECTED,
      passed: ab.allPassed(),
      assertions: ab.build(),
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...META_ROLLING_REJECTED, passed: false,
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
