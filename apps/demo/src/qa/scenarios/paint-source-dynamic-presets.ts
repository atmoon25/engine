/**
 * Group: Dynamic PaintSource presets.
 *
 * Each scenario picks a built-in dynamic preset, drives a single
 * stroke through the QA harness, and asserts the canonical
 * properties of a PaintSource stroke:
 *
 *   - visible pixels are written,
 *   - the chosen sampling space produces actual color variation in
 *     the right axis,
 *   - preview tiles match the committed final tiles byte-for-byte
 *     (preview/final parity),
 *   - undo / redo round-trip the bytes cleanly.
 *
 * No new PaintSource kinds are introduced — every preset is built
 * from the canonical `linear-gradient` / `radial-gradient` /
 * `rainbow-gradient` primitives, with `paintSamplingSpace` selecting
 * how the resolved paint reads back per pixel.
 */

import type {
  ColorRGBA, PaintSource, PaintSourceStrokeSamplingSpace,
} from '@drawtopia/engine-core'
import {
  createCandyStripePaint,
  createDirectionalTwoTonePaint,
  createEdgeHighlightPaint,
  createFireTrailPaint,
  createOceanTrailPaint,
  createRainbowTrailPaint,
  createSunsetTrailPaint,
  createTriColorCrayonPaint,
  createTwoToneMarkerPaint,
} from '@drawtopia/engine-core'
import { comparePreviewToFinal } from '../paint-source-assertions.js'
import { createAssertionBuilder } from '../paint-source-qa-assertion-builder.js'
import {
  beginEvent, createQAHarness, endEvent, horizontalMoves, moveEvent,
  QA_BRUSH_ID,
} from '../paint-source-qa-harness.js'
import { buildLayerThumbnail } from '../paint-source-qa-thumbnail.js'
import {
  firstPreviewTile, readMatchingLayerTile, snapshotAllTiles, tileMapsEqual,
  totalNonTransparentPixels,
} from '../paint-source-qa-tile-utils.js'
import type {
  PaintSourceQAScenarioMeta, PaintSourceQAScenarioResult,
} from '../paint-source-qa-types.js'

type DominantChannel = 'r' | 'g' | 'b'

const dominantChannelOf = (
  pixels: Uint8Array,
  startPx: number,
  countPx: number,
): DominantChannel | null => {
  let r = 0, g = 0, b = 0, n = 0
  for (let i = 0; i < countPx; i++) {
    const idx = (startPx + i) * 4
    const a = pixels[idx + 3] ?? 0
    if (a === 0) continue
    r += pixels[idx] ?? 0
    g += pixels[idx + 1] ?? 0
    b += pixels[idx + 2] ?? 0
    n++
  }
  if (n === 0) return null
  if (r >= g && r >= b) return 'r'
  if (g >= b) return 'g'
  return 'b'
}

/**
 * Count distinct dominant channels seen across N evenly-spaced
 * windows of the layer's painted strip. Used as a quick "color
 * variation actually happens along the stroke" check.
 */
const distinctDominantWindows = (
  pixels: Uint8Array,
  windowCount: number,
): number => {
  const totalPx = pixels.length / 4
  const winLen = Math.max(1, Math.floor(totalPx / Math.max(1, windowCount)))
  const seen = new Set<DominantChannel>()
  for (let w = 0; w < windowCount; w++) {
    const start = w * winLen
    const dom = dominantChannelOf(pixels, start, winLen)
    if (dom) seen.add(dom)
  }
  return seen.size
}

type DynamicPresetScenarioConfig = {
  readonly meta: PaintSourceQAScenarioMeta
  /** Construct the paint for this scenario. */
  buildPaint(): PaintSource
  readonly samplingSpace: PaintSourceStrokeSamplingSpace
  /**
   * Minimum number of distinct dominant channels we should see
   * across the painted strip. Trail-style presets (rainbow, candy
   * stripe) produce more variation than two-tone presets. `1` is
   * the conservative default that just asserts something painted.
   */
  readonly minDistinctDominantChannels?: number
}

const runDynamicPresetScenario = (
  config: DynamicPresetScenarioConfig,
): PaintSourceQAScenarioResult => {
  const { meta, samplingSpace } = config
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const harness = createQAHarness()
  try {
    const paint = config.buildPaint()
    // Capture baseline for undo round-trip check.
    const baseline = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    const begin = harness.engine.beginStroke(
      {
        brushId: QA_BRUSH_ID, toolMode: 'draw', layerId: harness.layerId,
        paint, paintSamplingSpace: samplingSpace,
      },
      beginEvent(40, 80, 0),
    )
    if (!begin.ok) {
      ab.expect('beginStroke ok', false, begin.error.message)
      return {
        ...meta, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const strokeId = begin.value.strokeId
    // Long horizontal stroke so trail-style presets get enough U
    // distance to cycle through their palette.
    harness.engine.appendInput(
      strokeId, moveEvent(horizontalMoves(40, 460, 80, 18)),
    )

    const previewTile = firstPreviewTile(harness.renderer, strokeId)
    ab.expect(
      'preview tile written during stroke',
      previewTile != null,
      previewTile == null ? 'no preview tiles recorded' : undefined,
    )

    const fin = harness.engine.finalizeStroke(strokeId, endEvent(460, 80, 90))
    ab.expect('finalizeStroke ok', fin.ok, fin.ok ? undefined : fin.error.message)
    ab.expect(
      'no active preview after finalize',
      harness.renderer.countPreviewTiles(strokeId) === 0,
    )

    const changed = totalNonTransparentPixels(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect(
      'preset writes visible pixels',
      changed > 0,
      changed === 0 ? 'no non-transparent pixels' : undefined,
    )

    let previewFinalMismatch = 0
    if (previewTile != null) {
      const finalTile = readMatchingLayerTile(harness.renderer, harness.layerId, previewTile)
      const parity = comparePreviewToFinal(previewTile.pixels, finalTile)
      previewFinalMismatch = parity.mismatchPixelCount
      ab.expect(
        'preview pixels match committed final pixels',
        parity.mismatchPixelCount === 0,
        parity.mismatchPixelCount > 0
          ? `${parity.mismatchPixelCount}/${parity.comparedPixelCount} pixel(s) diverged`
          : undefined,
      )
    }

    // Color variation assertion. Only meaningful when we have at
    // least two windows of painted pixels.
    const minDistinct = config.minDistinctDominantChannels ?? 2
    if (previewTile) {
      const distinct = distinctDominantWindows(previewTile.pixels, 8)
      ab.expect(
        `preview shows color variation (≥${minDistinct} dominant channels)`,
        distinct >= minDistinct,
        distinct < minDistinct ? `only ${distinct} distinct dominant channel(s)` : undefined,
      )
    }

    // Capture finalized state for redo equality.
    const afterFinalize = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )

    const undo = harness.engine.undo()
    ab.expect('undo ok', undo.ok, undo.ok ? undefined : undo.error.message)
    const afterUndo = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect(
      'undo restores baseline',
      tileMapsEqual(baseline, afterUndo),
      tileMapsEqual(baseline, afterUndo) ? undefined : 'undo did not restore baseline',
    )
    const redo = harness.engine.redo()
    ab.expect('redo ok', redo.ok, redo.ok ? undefined : redo.error.message)
    const afterRedo = snapshotAllTiles(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect(
      'redo restores post-finalize',
      tileMapsEqual(afterFinalize, afterRedo),
      tileMapsEqual(afterFinalize, afterRedo) ? undefined : 'redo did not restore post-finalize',
    )

    return {
      ...meta,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: {
        changedPixelCount: changed,
        previewFinalMismatchPixels: previewFinalMismatch,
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

const COLOR_RED: ColorRGBA = { r: 0.95, g: 0.20, b: 0.25, a: 1 }
const COLOR_BLUE: ColorRGBA = { r: 0.10, g: 0.42, b: 0.85, a: 1 }
const COLOR_WHITE: ColorRGBA = { r: 1, g: 1, b: 1, a: 1 }
const COLOR_YELLOW: ColorRGBA = { r: 0.98, g: 0.85, b: 0.20, a: 1 }
const COLOR_DARK_RED: ColorRGBA = { r: 0.40, g: 0.05, b: 0.05, a: 1 }

export const scenario_dynamicPaintRainbowTrail = (): PaintSourceQAScenarioResult =>
  runDynamicPresetScenario({
    meta: {
      id: 'dynamic-paint-rainbow-trail',
      name: 'Rainbow Trail (stroke)',
      category: 'dynamic-paint',
      description:
        'Hue cycles through the rainbow along stroke distance. Stroke sampling drives U=cumulative distance. Preview/final parity exact; undo/redo stable.',
    },
    buildPaint: () => createRainbowTrailPaint({ period: 320 }),
    samplingSpace: 'stroke',
    minDistinctDominantChannels: 2,
  })

export const scenario_dynamicPaintFireTrail = (): PaintSourceQAScenarioResult =>
  runDynamicPresetScenario({
    meta: {
      id: 'dynamic-paint-fire-trail',
      name: 'Fire Trail (stroke)',
      category: 'dynamic-paint',
      description:
        'Yellow → orange → red → dark red along stroke distance. Mirror repeat keeps hot core re-igniting on long sweeps.',
    },
    buildPaint: () => createFireTrailPaint({ period: 220 }),
    samplingSpace: 'stroke',
    minDistinctDominantChannels: 1,
  })

export const scenario_dynamicPaintOceanTrail = (): PaintSourceQAScenarioResult =>
  runDynamicPresetScenario({
    meta: {
      id: 'dynamic-paint-ocean-trail',
      name: 'Ocean Trail (stroke)',
      category: 'dynamic-paint',
      description:
        'White foam → cyan → blue → deep navy along stroke distance.',
    },
    buildPaint: () => createOceanTrailPaint({ period: 220 }),
    samplingSpace: 'stroke',
    minDistinctDominantChannels: 1,
  })

export const scenario_dynamicPaintSunsetTrail = (): PaintSourceQAScenarioResult =>
  runDynamicPresetScenario({
    meta: {
      id: 'dynamic-paint-sunset-trail',
      name: 'Sunset Trail (stroke)',
      category: 'dynamic-paint',
      description:
        'Gold → coral → magenta → indigo along stroke distance. Mirrors so a back-and-forth stroke retraces the palette.',
    },
    buildPaint: () => createSunsetTrailPaint({ period: 220 }),
    samplingSpace: 'stroke',
    minDistinctDominantChannels: 2,
  })

export const scenario_dynamicPaintTwoToneMarker = (): PaintSourceQAScenarioResult =>
  runDynamicPresetScenario({
    meta: {
      id: 'dynamic-paint-two-tone-marker',
      name: 'Two-Tone Marker (stamp)',
      category: 'dynamic-paint',
      description:
        'Stamp-local left/right split between two colors. Stamp sampling so the split travels with each dab.',
    },
    buildPaint: () => createTwoToneMarkerPaint(COLOR_RED, COLOR_BLUE, { halfExtent: 8 }),
    samplingSpace: 'stamp',
    minDistinctDominantChannels: 2,
  })

export const scenario_dynamicPaintDirectionalTwoTone = (): PaintSourceQAScenarioResult =>
  runDynamicPresetScenario({
    meta: {
      id: 'dynamic-paint-directional-two-tone',
      name: 'Directional Two-Tone (stroke)',
      category: 'dynamic-paint',
      description:
        'Color A on the left of the stroke direction, Color B on the right. Built on linear-gradient running along V (perpendicular to stamp tangent) + stroke sampling. The split rotates with the path.',
    },
    buildPaint: () => createDirectionalTwoTonePaint(COLOR_RED, COLOR_BLUE, { halfWidth: 8 }),
    samplingSpace: 'stroke',
    minDistinctDominantChannels: 2,
  })

export const scenario_dynamicPaintTriColorCrayon = (): PaintSourceQAScenarioResult =>
  runDynamicPresetScenario({
    meta: {
      id: 'dynamic-paint-tricolor-crayon',
      name: 'Tri-Color Crayon (stamp)',
      category: 'dynamic-paint',
      description:
        'Three flat color bands across the stamp footprint. Stamp sampling — each dab carries the same three bands.',
    },
    buildPaint: () => createTriColorCrayonPaint(
      { r: 0.95, g: 0.30, b: 0.30, a: 1 },
      { r: 0.30, g: 0.85, b: 0.30, a: 1 },
      { r: 0.30, g: 0.55, b: 0.95, a: 1 },
      { halfExtent: 6 },
    ),
    samplingSpace: 'stamp',
    minDistinctDominantChannels: 2,
  })

export const scenario_dynamicPaintCandyStripe = (): PaintSourceQAScenarioResult =>
  runDynamicPresetScenario({
    meta: {
      id: 'dynamic-paint-candy-stripe',
      name: 'Candy Stripe (stroke)',
      category: 'dynamic-paint',
      description:
        'Repeating red/white candy-cane bands along stroke distance.',
    },
    buildPaint: () => createCandyStripePaint([COLOR_RED, COLOR_WHITE], { period: 24 }),
    samplingSpace: 'stroke',
    minDistinctDominantChannels: 1,
  })

export const scenario_dynamicPaintEdgeHighlight = (): PaintSourceQAScenarioResult =>
  runDynamicPresetScenario({
    meta: {
      id: 'dynamic-paint-edge-highlight',
      name: 'Edge Highlight (stamp)',
      category: 'dynamic-paint',
      description:
        'Center color in the middle of each dab, edge color around the rim. Built on radial-gradient + stamp sampling.',
    },
    buildPaint: () => createEdgeHighlightPaint(COLOR_YELLOW, COLOR_DARK_RED, {
      radius: 10, centerStop: 0.5,
    }),
    samplingSpace: 'stamp',
    minDistinctDominantChannels: 1,
  })

/**
 * Sampling-space comparison: same fire-trail PaintSource rendered
 * three ways. The committed bytes must differ across all three
 * sampling spaces — same regression class as the existing
 * `document-vs-stroke-gradient` scenarios but exercised through the
 * new preset surface.
 */
export const scenario_dynamicPaintSamplingSpaceComparison = (): PaintSourceQAScenarioResult => {
  const meta: PaintSourceQAScenarioMeta = {
    id: 'dynamic-paint-sampling-space-comparison',
    name: 'Dynamic preset: doc / stroke / stamp differ',
    category: 'dynamic-paint',
    description:
      'Fire-trail preset rendered with paintSamplingSpace=document, =stroke, and =stamp. Committed bytes must differ across all three.',
  }
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const paint = createFireTrailPaint({ period: 200 })
  const collect = (samplingSpace: PaintSourceStrokeSamplingSpace): Uint8Array => {
    const harness = createQAHarness()
    try {
      const begin = harness.engine.beginStroke(
        {
          brushId: QA_BRUSH_ID, toolMode: 'draw', layerId: harness.layerId,
          paint, paintSamplingSpace: samplingSpace,
        },
        beginEvent(40, 80, 0),
      )
      if (!begin.ok) throw new Error(`begin ${samplingSpace}: ${begin.error.message}`)
      harness.engine.appendInput(
        begin.value.strokeId,
        moveEvent(horizontalMoves(40, 460, 80, 18)),
      )
      harness.engine.finalizeStroke(begin.value.strokeId, endEvent(460, 80, 90))
      const tiles: Uint8Array[] = []
      const tilesX = Math.ceil(harness.docWidth / harness.tileSize)
      const tilesY = Math.ceil(harness.docHeight / harness.tileSize)
      for (let ty = 0; ty < tilesY; ty++) {
        for (let tx = 0; tx < tilesX; tx++) {
          tiles.push(new Uint8Array(harness.renderer.readLayerTile(harness.layerId, tx, ty, harness.tileSize)))
        }
      }
      const total = tiles.reduce((n, t) => n + t.length, 0)
      const out = new Uint8Array(total)
      let off = 0
      for (const t of tiles) { out.set(t, off); off += t.length }
      return out
    } finally {
      harness.dispose()
    }
  }
  const totalAbsByteDelta = (a: Uint8Array, b: Uint8Array): number => {
    if (a.length !== b.length) return Number.POSITIVE_INFINITY
    let s = 0
    for (let i = 0; i < a.length; i++) s += Math.abs((a[i] ?? 0) - (b[i] ?? 0))
    return s
  }
  try {
    const docBytes = collect('document')
    const strokeBytes = collect('stroke')
    const stampBytes = collect('stamp')
    const dDocStroke = totalAbsByteDelta(docBytes, strokeBytes)
    const dDocStamp = totalAbsByteDelta(docBytes, stampBytes)
    const dStrokeStamp = totalAbsByteDelta(strokeBytes, stampBytes)
    ab.expect('document vs stroke bytes differ', dDocStroke > 0,
      dDocStroke === 0 ? 'document and stroke produced identical bytes' : undefined)
    ab.expect('document vs stamp bytes differ', dDocStamp > 0,
      dDocStamp === 0 ? 'document and stamp produced identical bytes' : undefined)
    ab.expect('stroke vs stamp bytes differ', dStrokeStamp > 0,
      dStrokeStamp === 0 ? 'stroke and stamp produced identical bytes' : undefined)
    return {
      ...meta,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: { sampledByteDelta: dDocStroke + dDocStamp + dStrokeStamp },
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
  }
}
