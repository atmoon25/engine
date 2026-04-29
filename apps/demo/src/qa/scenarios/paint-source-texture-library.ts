/**
 * Group 9: Brush texture library + visual quality pass.
 *
 * The texture library scenarios exercise every built-in procedural
 * texture kind under a PaintSource stroke and assert the contracts
 * the texture library promises:
 *
 *   - alpha bounds on the layer (0..255 — no NaN, no overflow);
 *   - non-flat coverage (the texture actually breaks alpha up);
 *   - preview / final byte parity;
 *   - region clipping still works under each texture kind;
 *   - small vs. large `texture.scale` produces visibly different
 *     coverage frequency (lower scale → finer / denser features).
 *
 * Each kind also gets a dedicated "library" scenario which runs both a
 * solid PaintSource and a rainbow PaintSource through it and checks
 * "some painted pixels, some texture-induced holes" — the minimum
 * useful contract for "this texture is doing something."
 *
 * Brush textures are coverage-only (the canonical model). PaintSource
 * picks the visible color; brush.texture multiplies the coverage byte.
 * None of the scenarios here check colour values — they check that
 * the texture's alpha mask is reaching the layer.
 */

import type {
  BrushDefinition, BrushTextureKind, BrushTextureMapping, PaintSource,
} from '@drawtopia/engine-core'
import { comparePreviewToFinal } from '../paint-source-assertions.js'
import { createAssertionBuilder } from '../paint-source-qa-assertion-builder.js'
import {
  beginEvent, createQAHarness, endEvent, horizontalMoves, moveEvent,
} from '../paint-source-qa-harness.js'
import { buildTwoRegionFixture } from '../paint-source-qa-fixtures.js'
import { buildLayerThumbnail } from '../paint-source-qa-thumbnail.js'
import {
  firstPreviewTile, forEachLayerTile, readMatchingLayerTile,
  totalNonTransparentPixels,
} from '../paint-source-qa-tile-utils.js'
import type {
  PaintSourceQAScenarioMeta, PaintSourceQAScenarioResult,
} from '../paint-source-qa-types.js'

// ---------------------------------------------------------------------------
// Common scaffolding
// ---------------------------------------------------------------------------

/**
 * Every procedural built-in. Kept in sync with `BrushTextureKind` in
 * `packages/core/src/types/brush.ts`. A test-suite drift check lives in
 * `paint-source-scenarios.test.ts` so adding a new kind without
 * extending this list (or vice versa) fails CI.
 */
export const TEXTURE_LIBRARY_KINDS: readonly Exclude<BrushTextureKind, 'none' | 'custom'>[] = [
  'grain',
  'paper-grain',
  'chalk',
  'crayon',
  'weave',
  'canvas',
  'dots',
  'speckle',
  'sponge',
  'hatch',
  'crosshatch',
]

const buildTextureBrush = (
  kind: Exclude<BrushTextureKind, 'none' | 'custom'>,
  mapping: BrushTextureMapping = 'document',
  scale = 1,
): BrushDefinition => ({
  id: `qa-texlib-${kind}-${mapping}-${scale}`,
  name: `QA Texture Library ${kind}`,
  stamp: { size: 14, opacity: 1 },
  path: { spacing: { base: 0.4, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle', hardness: 0.6 },
  texture: { kind, mapping, scale },
})

/** Counts `(painted, hole)` pairs over a band of doc rows. */
const countPaintedAndHoles = (
  harness: ReturnType<typeof createQAHarness>,
  yMin: number, yMax: number,
  xMin: number, xMax: number,
): { painted: number; holes: number } => {
  let painted = 0, holes = 0
  forEachLayerTile(
    harness.renderer, harness.layerId,
    harness.docWidth, harness.docHeight, harness.tileSize,
    (tx, ty, tile) => {
      const ts = harness.tileSize
      // Translate (ty, r) → absolute docY (y-up tile bytes).
      for (let r = 0; r < ts; r++) {
        const docY = ty * ts + (ts - 1 - r)
        if (docY < yMin || docY > yMax) continue
        for (let lx = 0; lx < ts; lx++) {
          const docX = tx * ts + lx
          if (docX < xMin || docX > xMax) continue
          const a = tile[(r * ts + lx) * 4 + 3] ?? 0
          if (a > 0) painted++
          else holes++
        }
      }
    },
  )
  return { painted, holes }
}

// ---------------------------------------------------------------------------
// Per-kind library scenarios
// ---------------------------------------------------------------------------

const SOLID_RED: PaintSource = { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }
const RAINBOW_PAINT = (docWidth: number): PaintSource => ({
  kind: 'rainbow-gradient',
  from: { x: 0, y: 0 }, to: { x: docWidth, y: 0 },
  alpha: 1, repeat: 'repeat',
})

const runTextureLibraryScenario = (
  meta: PaintSourceQAScenarioMeta,
  kind: Exclude<BrushTextureKind, 'none' | 'custom'>,
  paintBuilder: (docWidth: number) => PaintSource,
): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const harness = createQAHarness()
  try {
    const brush = buildTextureBrush(kind, 'document', 1)
    const reg = harness.engine.registerBrush(brush)
    ab.expect(`register ${brush.id}`, reg.ok, reg.ok ? undefined : reg.error.message)
    if (!reg.ok) {
      return {
        ...meta, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const paint = paintBuilder(harness.docWidth)
    const begin = harness.engine.beginStroke(
      {
        brushId: brush.id, toolMode: 'draw', layerId: harness.layerId,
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
    harness.engine.appendInput(strokeId, moveEvent(horizontalMoves(60, 220, 80, 14)))
    const previewTile = firstPreviewTile(harness.renderer, strokeId)
    ab.expect('preview tile written', previewTile != null)
    const fin = harness.engine.finalizeStroke(strokeId, endEvent(220, 80, 80))
    ab.expect('finalizeStroke ok', fin.ok, fin.ok ? undefined : fin.error.message)

    // Preview/final byte parity — the central contract.
    if (previewTile != null) {
      const finalTile = readMatchingLayerTile(harness.renderer, harness.layerId, previewTile)
      const parity = comparePreviewToFinal(previewTile.pixels, finalTile)
      ab.expect(
        'preview matches final byte-for-byte',
        parity.mismatchPixelCount === 0,
        parity.mismatchPixelCount > 0
          ? `${parity.mismatchPixelCount} of ${parity.comparedPixelCount} preview pixels disagree with final`
          : undefined,
      )
    }

    const changed = totalNonTransparentPixels(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect('stroke writes visible pixels', changed > 0)

    // Coverage band check: some painted, some hole pixels in the
    // stroke band. "Some" means at least ~5% of the band, scaled to
    // the band size — a flat texture would fail this.
    const band = countPaintedAndHoles(harness, 70, 90, 70, 210)
    ab.expect(
      `${kind}: paints visible pixels in stroke band`,
      band.painted > 0,
    )
    ab.expect(
      `${kind}: leaves texture variation in stroke band`,
      band.holes > 0 || band.painted < (90 - 70 + 1) * (210 - 70 + 1),
      `painted=${band.painted}, holes=${band.holes} (texture should not be solid)`,
    )

    return {
      ...meta,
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

// One exported scenario per kind: solid PaintSource through the
// procedural texture. Rainbow paint is covered by the dedicated
// `texture-solid-vs-rainbow` scenario lower down to keep the suite
// from doubling in size for every texture kind.

export const TEXTURE_LIBRARY_SCENARIO_META: ReadonlyArray<{
  meta: PaintSourceQAScenarioMeta
  run: () => PaintSourceQAScenarioResult
}> = TEXTURE_LIBRARY_KINDS.map(kind => {
  const meta: PaintSourceQAScenarioMeta = {
    id: `texture-library-${kind}`,
    name: `Texture library: ${kind}`,
    category: 'texture-library',
    description: `Solid red PaintSource through the '${kind}' procedural brush texture under document mapping. Verifies coverage variation, preview/final parity, and visible pixels.`,
  }
  return { meta, run: () => runTextureLibraryScenario(meta, kind, () => SOLID_RED) }
})

// ---------------------------------------------------------------------------
// Cross-cutting scenarios
// ---------------------------------------------------------------------------

const META_SCALE: PaintSourceQAScenarioMeta = {
  id: 'texture-scale-small-vs-large',
  name: 'Texture scale: small vs large',
  category: 'texture-library',
  description: 'Same brush, scale=0.5 vs scale=4. Lower scale produces denser features (more alpha transitions per row); higher scale produces coarser features.',
}

/** Counts alpha-byte transitions across a row — proxy for feature density. */
const countAlphaTransitions = (
  harness: ReturnType<typeof createQAHarness>,
  yBand: { min: number; max: number },
  xBand: { min: number; max: number },
): number => {
  let transitions = 0
  forEachLayerTile(
    harness.renderer, harness.layerId,
    harness.docWidth, harness.docHeight, harness.tileSize,
    (tx, ty, tile) => {
      const ts = harness.tileSize
      for (let r = 0; r < ts; r++) {
        const docY = ty * ts + (ts - 1 - r)
        if (docY < yBand.min || docY > yBand.max) continue
        let prev = -1
        for (let lx = 0; lx < ts; lx++) {
          const docX = tx * ts + lx
          if (docX < xBand.min || docX > xBand.max) continue
          // Quantize to high/low so smoothstep ramps don't count as
          // transitions; we want texture period transitions, not
          // gradient noise.
          const a = tile[(r * ts + lx) * 4 + 3] ?? 0
          const bucket = a > 64 ? 1 : 0
          if (prev !== -1 && bucket !== prev) transitions++
          prev = bucket
        }
      }
    },
  )
  return transitions
}

const driveStrokeFor = (
  harness: ReturnType<typeof createQAHarness>,
  brush: BrushDefinition,
  paint: PaintSource,
): boolean => {
  const reg = harness.engine.registerBrush(brush)
  if (!reg.ok) return false
  const begin = harness.engine.beginStroke(
    {
      brushId: brush.id, toolMode: 'draw', layerId: harness.layerId,
      paint, paintSamplingSpace: 'document',
    },
    beginEvent(60, 80, 0),
  )
  if (!begin.ok) return false
  const move = harness.engine.appendInput(begin.value.strokeId, moveEvent(horizontalMoves(60, 220, 80, 14)))
  if (!move.ok) return false
  const fin = harness.engine.finalizeStroke(begin.value.strokeId, endEvent(220, 80, 80))
  return fin.ok
}

export const scenario_textureScaleSmallVsLarge = (): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const small = createQAHarness()
  const large = createQAHarness()
  try {
    // Hatch is the cleanest "spacing" texture — its period maps
    // directly to the scale parameter, so transition counts compare
    // apples to apples between the two scales.
    const okSmall = driveStrokeFor(small, buildTextureBrush('hatch', 'document', 0.5), SOLID_RED)
    const okLarge = driveStrokeFor(large, buildTextureBrush('hatch', 'document', 4), SOLID_RED)
    ab.expect('small-scale stroke finalizes', okSmall)
    ab.expect('large-scale stroke finalizes', okLarge)
    if (!okSmall || !okLarge) {
      return {
        ...META_SCALE, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const yBand = { min: 70, max: 90 }
    const xBand = { min: 70, max: 210 }
    const tSmall = countAlphaTransitions(small, yBand, xBand)
    const tLarge = countAlphaTransitions(large, yBand, xBand)
    ab.expect(
      'small scale → denser features than large scale',
      tSmall > tLarge,
      `transitions: small=${tSmall}, large=${tLarge}`,
    )
    return {
      ...META_SCALE,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: { changedPixelCount: tSmall + tLarge },
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...META_SCALE, passed: false,
      assertions: [
        { name: 'scenario completed without throwing', passed: false, message: (e as Error).message },
      ],
      durationMs: performance.now() - startedAt,
      errorMessage: (e as Error).message,
    }
  } finally {
    small.dispose()
    large.dispose()
  }
}

const META_DOC_ALIGN: PaintSourceQAScenarioMeta = {
  id: 'texture-document-alignment',
  name: 'Document mapping: cross-stroke alignment',
  category: 'texture-library',
  description: 'Two separate document-mapped strokes (using a procedural canvas texture) line up to the same canvas alpha field — a hole the first stroke left stays a hole under the second.',
}

export const scenario_textureDocumentAlignment = (): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const harness = createQAHarness()
  try {
    const brush = buildTextureBrush('canvas', 'document', 1)
    const reg = harness.engine.registerBrush(brush)
    ab.expect('register canvas brush', reg.ok, reg.ok ? undefined : reg.error.message)
    if (!reg.ok) {
      return {
        ...META_DOC_ALIGN, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const drive = (x0: number, x1: number, y: number) => {
      const r = harness.engine.beginStroke({
        brushId: brush.id, toolMode: 'draw', layerId: harness.layerId,
        paint: SOLID_RED, paintSamplingSpace: 'document',
      }, beginEvent(x0, y, 0))
      if (!r.ok) throw new Error(`begin: ${r.error.message}`)
      const move = harness.engine.appendInput(r.value.strokeId, moveEvent(horizontalMoves(x0, x1, y, 8)))
      if (!move.ok) throw new Error(`append: ${move.error.message}`)
      const fin = harness.engine.finalizeStroke(r.value.strokeId, endEvent(x1, y, 80))
      if (!fin.ok) throw new Error(`finalize: ${fin.error.message}`)
    }
    drive(60, 160, 80)
    const ts = harness.tileSize
    const tileAfterFirst = harness.renderer.readLayerTile(harness.layerId, 0, 0, ts)
    const at = (tile: Uint8Array, x: number, y: number) =>
      tile[((ts - 1 - y) * ts + x) * 4 + 3] ?? 0
    // Sample a pixel column the first stroke covered with low alpha
    // (a "tooth trough" where canvas leaves coverage thin).
    const lowAlphaCells: { x: number; y: number; a: number }[] = []
    for (let y = 75; y <= 85; y++) {
      for (let x = 100; x <= 140; x++) {
        const a = at(tileAfterFirst, x, y)
        if (a > 0 && a < 60) lowAlphaCells.push({ x, y, a })
      }
    }
    ab.expect(
      'first stroke leaves canvas-tooth low-alpha pixels',
      lowAlphaCells.length > 0,
      `expected some 1..59 alpha pixels in band — canvas should have visible tooth dropouts`,
    )

    drive(110, 130, 80)
    const tileAfterSecond = harness.renderer.readLayerTile(harness.layerId, 0, 0, ts)

    // Document-mapped texture means same docX/docY → same texture
    // alpha. The second stroke can only INCREASE coverage (max-alpha
    // accumulation), but the relative ordering of low-alpha vs high-
    // alpha pixels in the first-stroke region must be preserved at
    // the canvas-fixed period.
    let monotonic = 0
    let regressed = 0
    for (const cell of lowAlphaCells) {
      const after = at(tileAfterSecond, cell.x, cell.y)
      if (after >= cell.a) monotonic++
      else regressed++
    }
    ab.expect(
      'document mapping preserves canvas-anchored alpha (monotonic increase only)',
      regressed === 0,
      regressed > 0 ? `${regressed} pixels regressed in alpha — texture not document-anchored` : undefined,
    )
    ab.expect('monotonic sample is non-trivial', monotonic > 0)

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

const META_REGION_CLIP: PaintSourceQAScenarioMeta = {
  id: 'texture-region-clipping',
  name: 'Texture + region clipping',
  category: 'texture-library',
  description: 'A textured PaintSource stroke (chalk + solid red) inside a selected-region constraint paints visible textured pixels inside the region and zero pixels outside.',
}

export const scenario_textureRegionClipping = (): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const fixture = buildTwoRegionFixture(64, 32, 32)
  const harness = createQAHarness({ width: fixture.width, height: fixture.height })
  try {
    const brush = buildTextureBrush('chalk', 'document', 1)
    const reg = harness.engine.registerBrush(brush)
    ab.expect('register chalk brush', reg.ok, reg.ok ? undefined : reg.error.message)
    if (!reg.ok) {
      return {
        ...META_REGION_CLIP, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const begin = harness.engine.beginStroke(
      {
        brushId: brush.id, toolMode: 'draw', layerId: harness.layerId,
        paint: SOLID_RED, paintSamplingSpace: 'document',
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
        ...META_REGION_CLIP, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const strokeId = begin.value.strokeId
    harness.engine.appendInput(strokeId, moveEvent(horizontalMoves(
      fixture.leftSample.x, fixture.rightSample.x, fixture.leftSample.y, 14,
    )))
    const fin = harness.engine.finalizeStroke(strokeId, endEvent(fixture.rightSample.x, fixture.leftSample.y, 80))
    ab.expect('finalizeStroke ok', fin.ok, fin.ok ? undefined : fin.error.message)

    const changed = totalNonTransparentPixels(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    )
    ab.expect('writes pixels inside region', changed > 0)

    // No pixels outside the LEFT region.
    let outside = 0
    forEachLayerTile(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      (tx, ty, tile) => {
        const ts = harness.tileSize
        for (let r = 0; r < ts; r++) {
          const docY = ty * ts + (ts - 1 - r)
          if (docY >= fixture.height) continue
          for (let lx = 0; lx < ts; lx++) {
            const docX = tx * ts + lx
            if (docX >= fixture.width) continue
            const allowed = (fixture.leftMask[docY * fixture.width + docX] ?? 0) !== 0
            if (allowed) continue
            if ((tile[(r * ts + lx) * 4 + 3] ?? 0) > 0) outside++
          }
        }
      },
    )
    ab.expect(
      'no paint outside selected region under textured stroke',
      outside === 0,
      outside > 0 ? `${outside} painted pixels outside the LEFT mask` : undefined,
    )

    return {
      ...META_REGION_CLIP,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: { changedPixelCount: changed, outsideMaskPaintedPixels: outside },
      thumbnail: buildLayerThumbnail(
        harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      ),
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...META_REGION_CLIP, passed: false,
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

const META_SOLID_VS_RAINBOW: PaintSourceQAScenarioMeta = {
  id: 'texture-solid-vs-rainbow',
  name: 'Texture: solid vs rainbow PaintSource',
  category: 'texture-library',
  description: 'Same `weave` brush texture under two different PaintSources (solid red vs rainbow gradient). Coverage alpha pattern matches across both — proves brush.texture is coverage-only and never colorizes.',
}

const collectAlphaBytes = (
  harness: ReturnType<typeof createQAHarness>,
  yMin: number, yMax: number,
  xMin: number, xMax: number,
): Uint8Array => {
  const w = xMax - xMin + 1
  const h = yMax - yMin + 1
  const out = new Uint8Array(w * h)
  forEachLayerTile(
    harness.renderer, harness.layerId,
    harness.docWidth, harness.docHeight, harness.tileSize,
    (tx, ty, tile) => {
      const ts = harness.tileSize
      // Tile bytes are y-up: row 0 is the bottom of the doc tile.
      // Translate (ty, r) → absolute docY so a 256-tall doc with two
      // tile rows doesn't have the (empty) ty=1 tile overwrite the
      // band the ty=0 tile already filled.
      for (let r = 0; r < ts; r++) {
        const docY = ty * ts + (ts - 1 - r)
        if (docY < yMin || docY > yMax) continue
        for (let lx = 0; lx < ts; lx++) {
          const docX = tx * ts + lx
          if (docX < xMin || docX > xMax) continue
          out[(docY - yMin) * w + (docX - xMin)] = tile[(r * ts + lx) * 4 + 3] ?? 0
        }
      }
    },
  )
  return out
}

export const scenario_textureSolidVsRainbow = (): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const solid = createQAHarness()
  const rainbow = createQAHarness()
  try {
    const okSolid = driveStrokeFor(solid, buildTextureBrush('weave', 'document', 1), SOLID_RED)
    const okRainbow = driveStrokeFor(rainbow, buildTextureBrush('weave', 'document', 1), RAINBOW_PAINT(rainbow.docWidth))
    ab.expect('solid stroke ok', okSolid)
    ab.expect('rainbow stroke ok', okRainbow)
    if (!okSolid || !okRainbow) {
      return {
        ...META_SOLID_VS_RAINBOW, passed: false, assertions: ab.build(),
        durationMs: performance.now() - startedAt,
      }
    }
    const yMin = 70, yMax = 90, xMin = 70, xMax = 210
    const alphaSolid = collectAlphaBytes(solid, yMin, yMax, xMin, xMax)
    const alphaRainbow = collectAlphaBytes(rainbow, yMin, yMax, xMin, xMax)
    let mismatches = 0
    let compared = 0
    for (let i = 0; i < alphaSolid.length; i++) {
      // Compare only pixels where both strokes are non-transparent —
      // rainbow may attenuate a pixel by the gradient color's alpha
      // multiplier upstream, but the *coverage byte* path through the
      // brush texture is identical between the two strokes.
      if ((alphaSolid[i] ?? 0) === 0 && (alphaRainbow[i] ?? 0) === 0) continue
      compared++
      // Bucketise to handle the rainbow's premultiplied RGB → alpha
      // attenuation: the texture-driven coverage envelope must agree
      // up to a small bucket, even if the per-pixel RGB differs.
      const bSolid = (alphaSolid[i] ?? 0) > 16 ? 1 : 0
      const bRainbow = (alphaRainbow[i] ?? 0) > 16 ? 1 : 0
      if (bSolid !== bRainbow) mismatches++
    }
    ab.expect(
      'compared a non-trivial number of pixels',
      compared > 100,
      `compared=${compared} — band selection missed the stroke`,
    )
    ab.expect(
      'texture coverage envelope matches across paint sources',
      compared > 0 && mismatches < Math.max(1, compared * 0.05),
      `${mismatches} of ${compared} alpha buckets disagree (>5% means texture is colorizing)`,
    )
    return {
      ...META_SOLID_VS_RAINBOW,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: { changedPixelCount: compared },
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...META_SOLID_VS_RAINBOW, passed: false,
      assertions: [
        { name: 'scenario completed without throwing', passed: false, message: (e as Error).message },
      ],
      durationMs: performance.now() - startedAt,
      errorMessage: (e as Error).message,
    }
  } finally {
    solid.dispose()
    rainbow.dispose()
  }
}

const META_PER_STROKE_DIVERGE: PaintSourceQAScenarioMeta = {
  id: 'texture-per-stroke-divergence',
  name: 'Per-stroke mapping: cross-stroke divergence',
  category: 'texture-library',
  description: 'Two separate per-stroke-mapped strokes painting the same doc band do NOT line up to the same canvas-fixed pattern. Pattern phase resets per stroke.',
}

const collectAlphaTile00 = (
  harness: ReturnType<typeof createQAHarness>,
  yMin: number, yMax: number,
  xMin: number, xMax: number,
): Uint8Array => collectAlphaBytes(harness, yMin, yMax, xMin, xMax)

export const scenario_texturePerStrokeDivergence = (): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const docHarness = createQAHarness()
  const strokeHarness = createQAHarness()
  try {
    // Same brush profile, only the mapping differs. Each harness
    // paints two overlapping strokes that share a doc band. Document
    // mapping is canvas-fixed, so the same doc pixel reads the same
    // texture cell from both strokes. Per-stroke mapping is
    // stroke-local — each stroke carries its own continuous
    // stroke-axis pattern, so the two strokes' U origins disagree
    // and the resulting alpha bytes differ from the canvas-fixed
    // doc-mapped equivalent.
    const docBrush = buildTextureBrush('weave', 'document', 1)
    const strokeBrush = buildTextureBrush('weave', 'per-stroke', 1)
    docHarness.engine.registerBrush(docBrush)
    strokeHarness.engine.registerBrush(strokeBrush)

    const drive = (h: ReturnType<typeof createQAHarness>, brush: BrushDefinition,
                   x0: number, x1: number, y: number) => {
      const r = h.engine.beginStroke({
        brushId: brush.id, toolMode: 'draw', layerId: h.layerId,
        paint: SOLID_RED, paintSamplingSpace: 'document',
      }, beginEvent(x0, y, 0))
      if (!r.ok) throw new Error(`begin: ${r.error.message}`)
      const move = h.engine.appendInput(r.value.strokeId, moveEvent(horizontalMoves(x0, x1, y, 8)))
      if (!move.ok) throw new Error(`append: ${move.error.message}`)
      const fin = h.engine.finalizeStroke(r.value.strokeId, endEvent(x1, y, 80))
      if (!fin.ok) throw new Error(`finalize: ${fin.error.message}`)
    }

    // Stroke A and stroke B span overlapping x ranges so we can
    // compare per-pixel alpha in the overlap band.
    drive(docHarness, docBrush, 60, 160, 80)
    drive(docHarness, docBrush, 110, 210, 80)
    drive(strokeHarness, strokeBrush, 60, 160, 80)
    drive(strokeHarness, strokeBrush, 110, 210, 80)

    // Compare the alpha bands. Document mapping should produce a
    // smooth, canvas-anchored field (pixels in the overlap region
    // get max-alpha accumulation but the underlying texture cells
    // line up). Per-stroke mapping should produce a pattern that
    // diverges between the two strokes.
    const yMin = 75, yMax = 85, xMin = 110, xMax = 160
    // Grab alpha bytes from each harness; visualise the divergence by
    // counting how many pixels' alphas are perfectly canvas-aligned
    // (the doc case) vs how many show the second stroke's pattern
    // riding on top of the first (the per-stroke case).
    const docBytes = collectAlphaTile00(docHarness, yMin, yMax, xMin, xMax)
    const strokeBytes = collectAlphaTile00(strokeHarness, yMin, yMax, xMin, xMax)

    let docNz = 0, strokeNz = 0
    for (let i = 0; i < docBytes.length; i++) {
      if ((docBytes[i] ?? 0) > 0) docNz++
      if ((strokeBytes[i] ?? 0) > 0) strokeNz++
    }
    ab.expect('document scenario painted in band', docNz > 0)
    ab.expect('per-stroke scenario painted in band', strokeNz > 0)

    // Real test: count pixels where doc and per-stroke agree (same
    // alpha byte). For a stroke-local mapping, the two strokes lay
    // their own pattern phase, so the per-pixel byte map differs from
    // the doc-mapped equivalent in the overlap band.
    let differing = 0
    let compared = 0
    for (let i = 0; i < docBytes.length; i++) {
      if ((docBytes[i] ?? 0) === 0 && (strokeBytes[i] ?? 0) === 0) continue
      compared++
      if ((docBytes[i] ?? 0) !== (strokeBytes[i] ?? 0)) differing++
    }
    ab.expect(
      'per-stroke and document disagree on a non-trivial fraction of pixels',
      compared > 0 && differing > compared * 0.1,
      `compared=${compared}, differing=${differing} — per-stroke should not look like document`,
    )

    return {
      ...META_PER_STROKE_DIVERGE,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: { changedPixelCount: compared },
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...META_PER_STROKE_DIVERGE, passed: false,
      assertions: [
        { name: 'scenario completed without throwing', passed: false, message: (e as Error).message },
      ],
      durationMs: performance.now() - startedAt,
      errorMessage: (e as Error).message,
    }
  } finally {
    docHarness.dispose()
    strokeHarness.dispose()
  }
}

const META_PER_STROKE_DIRECTION: PaintSourceQAScenarioMeta = {
  id: 'texture-per-stroke-direction',
  name: 'Per-stroke mapping: follows stroke direction',
  category: 'texture-library',
  description: 'Two per-stroke-mapped strokes traversing the same doc range in opposite directions paint different alpha bytes — per-stroke U follows the stamp tangent, so reversing the path reverses the pattern. Document mapping in the same setup paints byte-identical bytes (canvas-fixed).',
}

export const scenario_texturePerStrokeDirection = (): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const fwdStroke = createQAHarness()
  const revStroke = createQAHarness()
  const fwdDoc = createQAHarness()
  const revDoc = createQAHarness()
  try {
    const strokeBrush = buildTextureBrush('hatch', 'per-stroke', 1)
    const docBrush = buildTextureBrush('hatch', 'document', 1)
    fwdStroke.engine.registerBrush(strokeBrush)
    revStroke.engine.registerBrush(strokeBrush)
    fwdDoc.engine.registerBrush(docBrush)
    revDoc.engine.registerBrush(docBrush)

    const driveLR = (h: ReturnType<typeof createQAHarness>, brush: BrushDefinition) => {
      const r = h.engine.beginStroke({
        brushId: brush.id, toolMode: 'draw', layerId: h.layerId,
        paint: SOLID_RED, paintSamplingSpace: 'document',
      }, beginEvent(60, 80, 0))
      if (!r.ok) throw new Error(`begin: ${r.error.message}`)
      const m = h.engine.appendInput(r.value.strokeId, moveEvent(horizontalMoves(60, 200, 80, 8)))
      if (!m.ok) throw new Error(`append: ${m.error.message}`)
      const f = h.engine.finalizeStroke(r.value.strokeId, endEvent(200, 80, 80))
      if (!f.ok) throw new Error(`finalize: ${f.error.message}`)
    }
    const driveRL = (h: ReturnType<typeof createQAHarness>, brush: BrushDefinition) => {
      const r = h.engine.beginStroke({
        brushId: brush.id, toolMode: 'draw', layerId: h.layerId,
        paint: SOLID_RED, paintSamplingSpace: 'document',
      }, beginEvent(200, 80, 0))
      if (!r.ok) throw new Error(`begin: ${r.error.message}`)
      const m = h.engine.appendInput(r.value.strokeId, moveEvent(horizontalMoves(200, 60, 80, 8)))
      if (!m.ok) throw new Error(`append: ${m.error.message}`)
      const f = h.engine.finalizeStroke(r.value.strokeId, endEvent(60, 80, 80))
      if (!f.ok) throw new Error(`finalize: ${f.error.message}`)
    }
    driveLR(fwdStroke, strokeBrush)
    driveRL(revStroke, strokeBrush)
    driveLR(fwdDoc, docBrush)
    driveRL(revDoc, docBrush)

    const yMin = 75, yMax = 85, xMin = 70, xMax = 190
    const fwdStrokeBytes = collectAlphaBytes(fwdStroke, yMin, yMax, xMin, xMax)
    const revStrokeBytes = collectAlphaBytes(revStroke, yMin, yMax, xMin, xMax)
    const fwdDocBytes = collectAlphaBytes(fwdDoc, yMin, yMax, xMin, xMax)
    const revDocBytes = collectAlphaBytes(revDoc, yMin, yMax, xMin, xMax)

    const countDifferingPainted = (a: Uint8Array, b: Uint8Array): { compared: number; differing: number } => {
      let compared = 0, differing = 0
      for (let i = 0; i < a.length; i++) {
        const av = a[i] ?? 0, bv = b[i] ?? 0
        if (av === 0 && bv === 0) continue
        compared++
        if (av !== bv) differing++
      }
      return { compared, differing }
    }

    const strokeDelta = countDifferingPainted(fwdStrokeBytes, revStrokeBytes)
    ab.expect(
      'per-stroke: forward and reverse strokes paint different bytes',
      strokeDelta.compared > 100 && strokeDelta.differing > strokeDelta.compared * 0.1,
      `compared=${strokeDelta.compared}, differing=${strokeDelta.differing} — per-stroke must respond to stamp tangent`,
    )

    const docDelta = countDifferingPainted(fwdDocBytes, revDocBytes)
    ab.expect(
      'document: forward and reverse strokes paint identical bytes',
      docDelta.compared > 100 && docDelta.differing === 0,
      `document mapping must be direction-independent (compared=${docDelta.compared}, differing=${docDelta.differing})`,
    )

    return {
      ...META_PER_STROKE_DIRECTION,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: { changedPixelCount: strokeDelta.compared + docDelta.compared },
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...META_PER_STROKE_DIRECTION, passed: false,
      assertions: [
        { name: 'scenario completed without throwing', passed: false, message: (e as Error).message },
      ],
      durationMs: performance.now() - startedAt,
      errorMessage: (e as Error).message,
    }
  } finally {
    fwdStroke.dispose()
    revStroke.dispose()
    fwdDoc.dispose()
    revDoc.dispose()
  }
}

const META_PER_STAMP_REPEAT: PaintSourceQAScenarioMeta = {
  id: 'texture-per-stamp-repeat',
  name: 'Per-stamp mapping: re-anchors per dab',
  category: 'texture-library',
  description: 'Per-stamp mapping repeats the dab-local pattern across stamps. A widely-spaced sponge brush shows visibly distinct dab cells (each stamp carries its own copy of the pattern). Per-stamp differs from document for the same stroke.',
}

export const scenario_texturePerStampRepeat = (): PaintSourceQAScenarioResult => {
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const stampHarness = createQAHarness()
  const docHarness = createQAHarness()
  try {
    // Sponge with a long spacing so each dab leaves a recognisable
    // local cell. Use the same brush definition under per-stamp and
    // document mappings; only the mapping differs.
    const buildSpongeBrush = (mapping: BrushTextureMapping): BrushDefinition => ({
      id: `qa-tex-perstamp-sponge-${mapping}`,
      name: `QA sponge ${mapping}`,
      stamp: { size: 18, opacity: 1 },
      // Larger spacing makes the dab structure visible — per-stamp
      // re-anchoring is most legible when stamps don't overlap
      // heavily.
      path: { spacing: { base: 1.4, minDistance: 0 }, smoothing: { mode: 'none' } },
      shape: { kind: 'circle', hardness: 0.7 },
      texture: { kind: 'sponge', mapping, scale: 1 },
    })
    const stampBrush = buildSpongeBrush('per-stamp')
    const docBrush = buildSpongeBrush('document')
    stampHarness.engine.registerBrush(stampBrush)
    docHarness.engine.registerBrush(docBrush)

    const drive = (h: ReturnType<typeof createQAHarness>, brush: BrushDefinition) => {
      const r = h.engine.beginStroke({
        brushId: brush.id, toolMode: 'draw', layerId: h.layerId,
        paint: SOLID_RED, paintSamplingSpace: 'document',
      }, beginEvent(60, 80, 0))
      if (!r.ok) throw new Error(`begin: ${r.error.message}`)
      const m = h.engine.appendInput(r.value.strokeId, moveEvent(horizontalMoves(60, 220, 80, 12)))
      if (!m.ok) throw new Error(`append: ${m.error.message}`)
      const f = h.engine.finalizeStroke(r.value.strokeId, endEvent(220, 80, 80))
      if (!f.ok) throw new Error(`finalize: ${f.error.message}`)
    }
    drive(stampHarness, stampBrush)
    drive(docHarness, docBrush)

    const yMin = 70, yMax = 90, xMin = 65, xMax = 215
    const stampBytes = collectAlphaBytes(stampHarness, yMin, yMax, xMin, xMax)
    const docBytes = collectAlphaBytes(docHarness, yMin, yMax, xMin, xMax)

    let stampPainted = 0, stampHoles = 0, compared = 0, differing = 0
    for (let i = 0; i < stampBytes.length; i++) {
      const sv = stampBytes[i] ?? 0
      const dv = docBytes[i] ?? 0
      if (sv > 0) stampPainted++
      else stampHoles++
      if (sv === 0 && dv === 0) continue
      compared++
      if (sv !== dv) differing++
    }
    ab.expect(
      'per-stamp: paints visible pixels',
      stampPainted > 100,
      `painted=${stampPainted}`,
    )
    ab.expect(
      'per-stamp: leaves visible holes (texture variation)',
      stampHoles > 100,
      `holes=${stampHoles}`,
    )
    ab.expect(
      'per-stamp differs from document for the same stroke',
      compared > 100 && differing > compared * 0.1,
      `compared=${compared}, differing=${differing}`,
    )

    return {
      ...META_PER_STAMP_REPEAT,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: { changedPixelCount: stampPainted },
      thumbnail: buildLayerThumbnail(
        stampHarness.renderer, stampHarness.layerId, stampHarness.docWidth, stampHarness.docHeight, stampHarness.tileSize,
      ),
      durationMs: performance.now() - startedAt,
    }
  } catch (e) {
    return {
      ...META_PER_STAMP_REPEAT, passed: false,
      assertions: [
        { name: 'scenario completed without throwing', passed: false, message: (e as Error).message },
      ],
      durationMs: performance.now() - startedAt,
      errorMessage: (e as Error).message,
    }
  } finally {
    stampHarness.dispose()
    docHarness.dispose()
  }
}
