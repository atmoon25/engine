/**
 * Group 7: Brush asset coverage (textured / custom-tip strokes).
 *
 * Verifies that PaintSource strokes accept supported brush features
 * and the CPU rasterizer folds shape/texture alpha into per-pixel
 * coverage:
 *
 *   - `textured-rainbow-stroke` — procedural grain texture punches
 *     transparent holes through a rainbow PaintSource stroke.
 *   - `custom-tip-solid-stroke` — a left-half-opaque custom tip mask
 *     leaves only the masked half painted with a solid red source;
 *     no fringe in the masked half.
 *   - `custom-tip-image-texture-stroke` — same custom tip combined
 *     with an image-pattern PaintSource. Preview matches final commit.
 *   - `textured-region-brush` — procedural grain texture inside a
 *     selected-region constraint. No paint outside the region.
 */

import type {
  BrushDefinition, BrushTextureSource, PaintSource,
} from '@drawtopia/engine-core'
import {
  comparePreviewToFinal, countPixelsOutsideMask,
  countPremultiplicationViolations, measureRedFringe,
} from '../paint-source-assertions.js'
import { createAssertionBuilder } from '../paint-source-qa-assertion-builder.js'
import {
  beginEvent, createQAHarness, endEvent, horizontalMoves, moveEvent,
} from '../paint-source-qa-harness.js'
import {
  buildCheckerTextureRGBA8, buildTwoRegionFixture,
} from '../paint-source-qa-fixtures.js'
import { buildLayerThumbnail } from '../paint-source-qa-thumbnail.js'
import {
  firstPreviewTile, forEachLayerTile, readMatchingLayerTile,
  snapshotAllTiles, tileMapsEqual, totalNonTransparentPixels,
} from '../paint-source-qa-tile-utils.js'
import type {
  PaintSourceQAScenarioMeta, PaintSourceQAScenarioResult,
} from '../paint-source-qa-types.js'

// ---------------------------------------------------------------------------
// Test brush presets — local to the QA harness so we don't pollute the
// demo's user-visible brush list with QA-only entries.
// ---------------------------------------------------------------------------

const CUSTOM_TIP_BRUSH_ID = 'qa-custom-tip-brush'
const GRAIN_BRUSH_ID = 'qa-grain-brush'
const CUSTOM_TEX_BRUSH_ID = 'qa-custom-tex-brush'
const TIP_ASSET_REF = 'qa-left-half-tip'
const TEX_ASSET_REF = 'qa-checker-tex'

const customTipBrush: BrushDefinition = {
  id: CUSTOM_TIP_BRUSH_ID, name: 'QA Custom Tip',
  stamp: { size: 12, opacity: 1 },
  path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'custom', hardness: 0.6, assetRef: TIP_ASSET_REF },
}

const grainBrush: BrushDefinition = {
  id: GRAIN_BRUSH_ID, name: 'QA Chalk',
  stamp: { size: 12, opacity: 1 },
  path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle', hardness: 0.6 },
  texture: { kind: 'grain', mapping: 'per-stamp' },
}

const customTexBrush: BrushDefinition = {
  id: CUSTOM_TEX_BRUSH_ID, name: 'QA Sponge',
  stamp: { size: 12, opacity: 1 },
  path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle', hardness: 0.6 },
  texture: { kind: 'custom', mapping: 'per-stamp', assetRef: TEX_ASSET_REF },
}

/** 16×16 RGBA8 with alpha=255 for x<8 and 0 otherwise. RGB is white. */
const buildLeftHalfTip = (size = 16): BrushTextureSource => {
  const pixels = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255
      pixels[i + 3] = x < size / 2 ? 255 : 0
    }
  }
  return { kind: 'rgba', width: size, height: size, pixels }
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

/**
 * Register the brush-asset bundle (custom tip + custom texture +
 * three brushes) on a QA harness. Returns true on success; assertions
 * push errors via the supplied builder so the calling scenario can
 * short-circuit cleanly.
 */
const registerBrushAssets = (
  harness: ReturnType<typeof createQAHarness>,
  ab: ReturnType<typeof createAssertionBuilder>,
): boolean => {
  const tip = harness.engine.registerBrushAsset({
    ref: TIP_ASSET_REF, kind: 'shape', source: buildLeftHalfTip(),
  })
  ab.expect('register tip asset', tip.ok, tip.ok ? undefined : tip.error.message)
  if (!tip.ok) return false
  const tex = harness.engine.registerBrushAsset({
    ref: TEX_ASSET_REF, kind: 'texture', source: buildCheckerTextureAlpha(),
  })
  ab.expect('register texture asset', tex.ok, tex.ok ? undefined : tex.error.message)
  if (!tex.ok) return false
  for (const def of [customTipBrush, grainBrush, customTexBrush]) {
    const r = harness.engine.registerBrush(def)
    ab.expect(`register ${def.id}`, r.ok, r.ok ? undefined : r.error.message)
    if (!r.ok) return false
  }
  return true
}

// ---------------------------------------------------------------------------
// Scenario: textured rainbow stroke (procedural grain)
// ---------------------------------------------------------------------------

const META_TEXTURED_RAINBOW: PaintSourceQAScenarioMeta = {
  id: 'textured-rainbow-stroke',
  name: 'Textured rainbow stroke (grain)',
  category: 'brush-assets',
  description: 'Procedural grain texture punches transparent holes through a rainbow PaintSource stroke.',
}

export const scenario_texturedRainbowStroke = (): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const harness = createQAHarness()
  try {
    if (!registerBrushAssets(harness, ab)) {
      return {
        ...META_TEXTURED_RAINBOW, passed: false, assertions: ab.build(),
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
        brushId: GRAIN_BRUSH_ID, toolMode: 'draw', layerId: harness.layerId,
        paint, paintSamplingSpace: 'document',
      },
      beginEvent(60, 80, 0),
    )
    if (!begin.ok) {
      ab.expect('beginStroke ok', false, begin.error.message)
      return {
        ...META_TEXTURED_RAINBOW, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const strokeId = begin.value.strokeId
    harness.engine.appendInput(
      strokeId, moveEvent(horizontalMoves(60, 200, 80, 12)),
    )
    const previewTile = firstPreviewTile(harness.renderer, strokeId)
    ab.expect('preview tile written', previewTile != null)
    const fin = harness.engine.finalizeStroke(strokeId, endEvent(200, 80, 80))
    ab.expect('finalizeStroke ok', fin.ok, fin.ok ? undefined : fin.error.message)

    // Some pixels written.
    const changed = totalNonTransparentPixels(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect('stroke writes visible pixels', changed > 0)

    // Texture must punch holes — count zero alpha samples inside the
    // brush footprint (sweep band y=70..90) AND non-zero samples there.
    let zeroInBand = 0
    let posInBand = 0
    forEachLayerTile(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      (tx, _ty, tile) => {
        if (tx > 1) return
        for (let r = 0; r < harness.tileSize; r++) {
          // Convert buffer row r → doc y (y-up tile bytes).
          const docY = (tile.length === harness.tileSize * harness.tileSize * 4)
            ? (harness.tileSize - 1 - r)
            : 0
          if (docY < 70 || docY > 90) continue
          for (let lx = 0; lx < harness.tileSize; lx++) {
            const docX = tx * harness.tileSize + lx
            if (docX < 70 || docX > 190) continue
            const idx = (r * harness.tileSize + lx) * 4
            const a = tile[idx + 3] ?? 0
            if (a > 0) posInBand++
            else zeroInBand++
          }
        }
      },
    )
    ab.expect('texture leaves non-empty pixels along the stroke', posInBand > 0,
      posInBand === 0 ? 'no painted pixels in stroke band' : undefined)
    ab.expect('texture punches transparent holes', zeroInBand > 0,
      zeroInBand === 0 ? 'no transparent holes in stroke band — texture not effective' : undefined)

    return {
      ...META_TEXTURED_RAINBOW,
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
      ...META_TEXTURED_RAINBOW, passed: false,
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
// Scenario: custom-tip solid red stroke
// ---------------------------------------------------------------------------

const META_CUSTOM_TIP_SOLID: PaintSourceQAScenarioMeta = {
  id: 'custom-tip-solid-stroke',
  name: 'Custom tip + solid red stroke',
  category: 'brush-assets',
  description: 'Custom tip alpha (left-half mask) leaves only the masked half painted; no fringe on the masked half.',
}

export const scenario_customTipSolidStroke = (): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const harness = createQAHarness()
  try {
    if (!registerBrushAssets(harness, ab)) {
      return {
        ...META_CUSTOM_TIP_SOLID, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const paint: PaintSource = { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }
    const begin = harness.engine.beginStroke(
      {
        brushId: CUSTOM_TIP_BRUSH_ID, toolMode: 'draw', layerId: harness.layerId,
        paint, paintSamplingSpace: 'document',
      },
      beginEvent(80, 80, 0),
    )
    if (!begin.ok) {
      ab.expect('beginStroke ok', false, begin.error.message)
      return {
        ...META_CUSTOM_TIP_SOLID, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const strokeId = begin.value.strokeId
    harness.engine.appendInput(
      strokeId, moveEvent(horizontalMoves(80, 80, 80, 1)),
    )
    const previewTile = firstPreviewTile(harness.renderer, strokeId)
    ab.expect('preview tile written', previewTile != null)
    if (previewTile) {
      const fringe = measureRedFringe(previewTile.pixels)
      ab.expect(
        'no green/blue fringe on solid red',
        fringe.fringePixelCount === 0,
        fringe.fringePixelCount > 0
          ? `${fringe.fringePixelCount}/${fringe.sampleCount} fringe pixels`
          : undefined,
      )
      const violations = countPremultiplicationViolations(previewTile.pixels)
      ab.expect('preview pixels are premultiplied', violations === 0,
        violations > 0 ? `${violations} violators` : undefined)
    }
    const fin = harness.engine.finalizeStroke(strokeId, endEvent(80, 80, 5))
    ab.expect('finalizeStroke ok', fin.ok, fin.ok ? undefined : fin.error.message)

    // Custom tip mask is left-half opaque. Verify pixels left of the
    // stamp center are painted and pixels right of center are not.
    const tile = harness.renderer.readLayerTile(harness.layerId, 0, 0, harness.tileSize)
    const ts = harness.tileSize
    // y-up: doc y → buffer row r = ts - 1 - y
    const at = (x: number, y: number) => ((ts - 1 - y) * ts + x) * 4
    let leftPainted = 0
    let rightPainted = 0
    for (let docY = 75; docY <= 85; docY++) {
      for (let dx = 1; dx <= 5; dx++) {
        const aL = tile[at(80 - dx, docY) + 3] ?? 0
        const aR = tile[at(80 + dx, docY) + 3] ?? 0
        if (aL > 0) leftPainted++
        if (aR > 0) rightPainted++
      }
    }
    ab.expect('left half painted (tip mask alpha=1)',
      leftPainted > 0,
      leftPainted === 0 ? 'no painted pixels in masked half' : undefined,
    )
    ab.expect('right half empty (tip mask alpha=0)',
      rightPainted === 0,
      rightPainted > 0 ? `${rightPainted} pixels painted in masked-out half` : undefined,
    )

    return {
      ...META_CUSTOM_TIP_SOLID,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: { changedPixelCount: leftPainted },
      thumbnail: buildLayerThumbnail(
        harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      ),
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...META_CUSTOM_TIP_SOLID, passed: false,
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
// Scenario: custom-tip image-pattern stroke (preview/final parity)
// ---------------------------------------------------------------------------

const META_CUSTOM_TIP_IMAGE: PaintSourceQAScenarioMeta = {
  id: 'custom-tip-image-texture-stroke',
  name: 'Custom tip + image texture stroke',
  category: 'brush-assets',
  description: 'Custom tip combined with an image-pattern PaintSource. Preview matches final commit byte-for-byte.',
}

export const scenario_customTipImageTextureStroke = (): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const harness = createQAHarness()
  try {
    if (!registerBrushAssets(harness, ab)) {
      return {
        ...META_CUSTOM_TIP_IMAGE, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const fixture = buildCheckerTextureRGBA8(16, 4)
    const reg = harness.engine.registerPaintImage({
      source: { kind: 'rgba8', width: fixture.width, height: fixture.height, data: fixture.data },
      name: 'qa-tip-checker',
    })
    ab.expect('register paint image', reg.ok, reg.ok ? undefined : reg.error.message)
    if (!reg.ok) {
      return {
        ...META_CUSTOM_TIP_IMAGE, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const paint: PaintSource = {
      kind: 'image-pattern', imageId: reg.value.imageId, opacity: 1,
      repeat: 'repeat', transform: { scaleX: 1, scaleY: 1, rotation: 0 },
    }
    const begin = harness.engine.beginStroke(
      {
        brushId: CUSTOM_TIP_BRUSH_ID, toolMode: 'draw', layerId: harness.layerId,
        paint, paintSamplingSpace: 'document',
      },
      beginEvent(80, 80, 0),
    )
    if (!begin.ok) {
      ab.expect('beginStroke ok', false, begin.error.message)
      return {
        ...META_CUSTOM_TIP_IMAGE, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const strokeId = begin.value.strokeId
    harness.engine.appendInput(strokeId, moveEvent(horizontalMoves(80, 200, 80, 10)))
    const previewTile = firstPreviewTile(harness.renderer, strokeId)
    ab.expect('preview tile written', previewTile != null)
    const fin = harness.engine.finalizeStroke(strokeId, endEvent(200, 80, 60))
    ab.expect('finalizeStroke ok', fin.ok, fin.ok ? undefined : fin.error.message)

    const changed = totalNonTransparentPixels(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect('image-pattern stroke writes visible pixels', changed > 0)

    let mismatchPixelCount = 0
    if (previewTile) {
      const finalTile = readMatchingLayerTile(harness.renderer, harness.layerId, previewTile)
      const parity = comparePreviewToFinal(previewTile.pixels, finalTile)
      mismatchPixelCount = parity.mismatchPixelCount
      ab.expect(
        'preview pixels match final commit',
        parity.mismatchPixelCount === 0,
        parity.mismatchPixelCount > 0
          ? `${parity.mismatchPixelCount}/${parity.comparedPixelCount} pixels diverged`
          : undefined,
      )
    }

    return {
      ...META_CUSTOM_TIP_IMAGE,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: {
        changedPixelCount: changed,
        previewFinalMismatchPixels: mismatchPixelCount,
      },
      thumbnail: buildLayerThumbnail(
        harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      ),
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...META_CUSTOM_TIP_IMAGE, passed: false,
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
// Scenario: textured stroke inside a selected region
// ---------------------------------------------------------------------------

const META_TEXTURED_REGION: PaintSourceQAScenarioMeta = {
  id: 'textured-region-brush',
  name: 'Textured region brush',
  category: 'brush-assets',
  description: 'Procedural grain texture inside a selected-region constraint. No paint outside the region; undo/redo stable.',
}

export const scenario_texturedRegionBrush = (): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const fixture = buildTwoRegionFixture(64, 32, 32)
  const harness = createQAHarness({ width: fixture.width, height: fixture.height })
  try {
    if (!registerBrushAssets(harness, ab)) {
      return {
        ...META_TEXTURED_REGION, passed: false, assertions: ab.build(),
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
        brushId: GRAIN_BRUSH_ID, toolMode: 'draw', layerId: harness.layerId,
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
        ...META_TEXTURED_REGION, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const strokeId = begin.value.strokeId
    const moves = horizontalMoves(
      fixture.leftSample.x, fixture.rightSample.x,
      fixture.leftSample.y, 14,
    )
    harness.engine.appendInput(strokeId, moveEvent(moves))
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

    // Undo/redo stability (region-clipped textured stroke).
    const finalSnap = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    const undo = harness.engine.undo()
    ab.expect('undo ok', undo.ok, undo.ok ? undefined : undo.error.message)
    const afterUndo = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect('undo restores baseline', tileMapsEqual(baseline, afterUndo))
    const redo = harness.engine.redo()
    ab.expect('redo ok', redo.ok, redo.ok ? undefined : redo.error.message)
    const afterRedo = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect('redo restores final', tileMapsEqual(finalSnap, afterRedo))

    return {
      ...META_TEXTURED_REGION,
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
      ...META_TEXTURED_REGION, passed: false,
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
