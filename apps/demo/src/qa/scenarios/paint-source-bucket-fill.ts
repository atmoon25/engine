/**
 * Group 5: Bucket / fill safety after the brush-lock split.
 *
 * The lock-OFF scenario is the explicit regression guard for the
 * issue PR #51's review caught — the demo used to gate BOTH bucket
 * fill AND stroke through one shared `getConstraint()`, which let
 * bucket fills receive `undefined` whenever the brush-lock toggle
 * was off (and flooded the whole page).
 *
 * Rather than only proving "the engine respects a constraint when
 * one is supplied" — which doesn't catch the bug — the lock-OFF
 * scenario:
 *
 *   1. resolves the demo's `{ strokeConstraint, fillConstraint }`
 *      via the pure {@link resolveColoringPageWiring} helper at
 *      `lockEnabled: false`,
 *   2. asserts strokes get `'free'` while fill stays
 *      `'region-paint'`,
 *   3. then translates the wiring decision into the engine
 *      constraint shape and runs `fillAtPoint` to confirm the
 *      committed pixels remain inside the picked region.
 *
 * If a future refactor merges the two paths so lock-OFF returns a
 * unified `undefined`, step 2 fails. If the engine stops honoring
 * the constraint, step 3 fails. Either failure surfaces the same
 * regression class.
 */

import type { PaintSource, RasterConstraint } from '@drawtopia/engine-core'
import { detectRegionsFromRGBA } from '../../coloring-page/coloring-page-region-detection.js'
import { buildExpandedRegionMask } from '../../coloring-page/coloring-page-mask.js'
import {
  resolveColoringPageWiring,
  type ColoringPageConstraintKind,
} from '../../coloring-page/region-brush-lock.js'
import { createAssertionBuilder } from '../paint-source-qa-assertion-builder.js'
import { createQAHarness } from '../paint-source-qa-harness.js'
import {
  buildTwoRegionFixture, type LineArtFixture,
} from '../paint-source-qa-fixtures.js'
import { buildLayerThumbnail } from '../paint-source-qa-thumbnail.js'
import { forEachLayerTile } from '../paint-source-qa-tile-utils.js'
import type {
  PaintSourceQAScenarioMeta, PaintSourceQAScenarioResult,
} from '../paint-source-qa-types.js'

const BLACK_THRESHOLD = 64

/**
 * Pre-fill the layer with white pixels matching the line-art fixture.
 * Mirrors what a "loaded coloring page" looks like to the engine —
 * the white interior is the floodable area, the black bar is the
 * boundary the bucket-fill algorithm refuses to cross.
 */
const seedLineArtIntoLayer = (
  harness: ReturnType<typeof createQAHarness>,
  fixture: LineArtFixture,
): void => {
  const tileSize = harness.tileSize
  const tile = new Uint8Array(tileSize * tileSize * 4)
  for (let y = 0; y < fixture.height; y++) {
    const fboRow = tileSize - 1 - y
    for (let x = 0; x < fixture.width; x++) {
      const srcIdx = (y * fixture.width + x) * 4
      const dstIdx = (fboRow * tileSize + x) * 4
      tile[dstIdx] = fixture.rgba[srcIdx] ?? 255
      tile[dstIdx + 1] = fixture.rgba[srcIdx + 1] ?? 255
      tile[dstIdx + 2] = fixture.rgba[srcIdx + 2] ?? 255
      tile[dstIdx + 3] = fixture.rgba[srcIdx + 3] ?? 255
    }
  }
  harness.renderer.writeLayerTile(harness.layerId, 0, 0, tileSize, tile)
}

/**
 * Translate the demo wiring decision into the engine constraint shape
 * the bucket / fill path actually receives. Mirrors what
 * `wireColoringPageMode` builds at runtime — the host's
 * `getConstraint()` for non-stroke tools.
 */
const wiringToEngineConstraint = (
  decision: ColoringPageConstraintKind,
  regionData: ReturnType<typeof detectRegionsFromRGBA>,
  width: number,
  height: number,
): RasterConstraint | undefined => {
  if (decision.kind === 'free') return undefined
  if (decision.kind === 'region-block') {
    return {
      kind: 'mask-inline',
      source: {
        kind: 'binary-mask',
        width, height,
        data: new Uint8Array(width * height),
      },
      mode: 'inside',
    }
  }
  // 'region-paint': expand the picked region's mask the same way the
  // demo wiring does (boundary-aware dilation under the line art).
  const expanded = buildExpandedRegionMask({
    regionData, regionId: decision.regionId, dilationRadius: 2,
  })
  return {
    kind: 'mask-inline',
    source: { kind: 'binary-mask', width, height, data: new Uint8Array(expanded) },
    mode: 'inside',
  }
}

const countFilledOutsideLeft = (
  harness: ReturnType<typeof createQAHarness>,
  fixture: LineArtFixture,
): { insideLeftPainted: number; outsideLeft: number } => {
  let insideLeftPainted = 0
  let outsideLeft = 0
  forEachLayerTile(
    harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
    (tx, ty, tile) => {
      for (let row = 0; row < harness.tileSize; row++) {
        for (let col = 0; col < harness.tileSize; col++) {
          const idx = (row * harness.tileSize + col) * 4
          const r = tile[idx] ?? 0
          const g = tile[idx + 1] ?? 0
          const b = tile[idx + 2] ?? 0
          const a = tile[idx + 3] ?? 0
          if (a < BLACK_THRESHOLD) continue
          // Filled green: g >> r, g >> b.
          if (!(g > r && g > b && r < 200)) continue
          const docX = tx * harness.tileSize + col
          const docY = ty * harness.tileSize + (harness.tileSize - 1 - row)
          if (docX < 0 || docY < 0 || docX >= fixture.width || docY >= fixture.height) {
            outsideLeft++
            continue
          }
          const allowed = (fixture.leftMask[docY * fixture.width + docX] ?? 0) !== 0
          if (allowed) insideLeftPainted++
          else outsideLeft++
        }
      }
    },
  )
  return { insideLeftPainted, outsideLeft }
}

type BucketScenarioConfig = {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly lockEnabled: boolean
  /** Press-point coordinates for the wiring resolver. */
  readonly press: { readonly x: number; readonly y: number }
}

/**
 * Shared lock-aware scenario runner. Uses the demo's
 * {@link resolveColoringPageWiring} helper so the QA scenario fails
 * the same way the demo would if someone re-merged the constraint
 * paths.
 */
const runLockAwareBucketScenario = (
  config: BucketScenarioConfig,
): PaintSourceQAScenarioResult => {
  const meta: PaintSourceQAScenarioMeta = {
    id: config.id, name: config.name,
    category: 'bucket-fill', description: config.description,
  }
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const fixture = buildTwoRegionFixture(64, 32, 32)
  // Detect regions from the same RGBA buffer the engine would see
  // for a real coloring page. This is the input the demo's
  // `wireColoringPageMode` runs through `preprocessColoringPageImage`;
  // here we go straight to `detectRegionsFromRGBA` since the QA
  // fixture is already pure 0/255 line art.
  const regionData = detectRegionsFromRGBA(
    new Uint8ClampedArray(fixture.rgba), fixture.width, fixture.height,
  )
  // Resolve wiring split — this is the regression guard.
  const wiring = resolveColoringPageWiring({
    regionData, point: config.press, lockEnabled: config.lockEnabled,
  })
  const harness = createQAHarness({ width: fixture.width, height: fixture.height })
  try {
    seedLineArtIntoLayer(harness, fixture)

    if (config.lockEnabled) {
      ab.expect(
        'lock ON: stroke constraint is region-paint',
        wiring.strokeConstraint.kind === 'region-paint',
        wiring.strokeConstraint.kind !== 'region-paint'
          ? `got ${wiring.strokeConstraint.kind}` : undefined,
      )
      ab.expect(
        'lock ON: fill constraint is region-paint',
        wiring.fillConstraint.kind === 'region-paint',
        wiring.fillConstraint.kind !== 'region-paint'
          ? `got ${wiring.fillConstraint.kind}` : undefined,
      )
    } else {
      ab.expect(
        'lock OFF: stroke constraint is free',
        wiring.strokeConstraint.kind === 'free',
        wiring.strokeConstraint.kind !== 'free'
          ? `got ${wiring.strokeConstraint.kind}` : undefined,
      )
      ab.expect(
        'lock OFF: fill constraint stays region-locked',
        wiring.fillConstraint.kind === 'region-paint',
        wiring.fillConstraint.kind !== 'region-paint'
          ? `got ${wiring.fillConstraint.kind} — bucket would receive undefined / flood the page`
          : undefined,
      )
    }

    // Sanity: a region was actually picked from the press.
    ab.expect(
      'press resolved to a colorable region',
      wiring.fillConstraint.kind === 'region-paint',
    )

    // Translate the wiring decision into engine-level constraint and
    // run the actual bucket fill. The point is that the bucket / fill
    // tool reads the FILL constraint, not the stroke one — exactly
    // what `wireColoringPageMode.getConstraint` does at runtime.
    const engineConstraint = wiringToEngineConstraint(
      wiring.fillConstraint, regionData, fixture.width, fixture.height,
    )
    ab.expect(
      'bucket-path engine constraint is defined (never undefined when a coloring page is loaded)',
      engineConstraint !== undefined,
      engineConstraint === undefined
        ? 'bucket would have flooded — wiring returned a free fill constraint'
        : undefined,
    )

    if (engineConstraint) {
      const result = harness.engine.fillAtPoint({
        point: { x: config.press.x, y: config.press.y },
        paint: { kind: 'solid', color: { r: 0.2, g: 0.7, b: 0.3, a: 1 } },
        constraint: engineConstraint,
        tolerance: 4,
        maxPixels: fixture.width * fixture.height,
      })
      ab.expect(
        'fillAtPoint returned ok',
        result.ok,
        result.ok ? undefined : result.error.message,
      )
      const counts = countFilledOutsideLeft(harness, fixture)
      ab.expect(
        'fill stays inside the picked (LEFT) region',
        counts.outsideLeft === 0,
        counts.outsideLeft > 0
          ? `${counts.outsideLeft} pixel(s) of fill bled outside the constrained region`
          : undefined,
      )
      ab.expect(
        'fill writes pixels inside the picked region',
        counts.insideLeftPainted > 0,
        counts.insideLeftPainted === 0
          ? 'no fill pixels inside region; constraint may be over-restrictive'
          : undefined,
      )
      return {
        ...meta,
        passed: ab.allPassed(),
        assertions: ab.build(),
        metrics: {
          changedPixelCount: counts.insideLeftPainted,
          outsideMaskPaintedPixels: counts.outsideLeft,
        },
        thumbnail: buildLayerThumbnail(
          harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
        ),
        durationMs: performance.now() - startedAt,
      }
    }
    return {
      ...meta,
      passed: ab.allPassed(),
      assertions: ab.build(),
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

export const scenario_bucketFillRegionLockOn = (): PaintSourceQAScenarioResult => {
  // Press inside left region (x=4 is well inside the divider at x=32).
  return runLockAwareBucketScenario({
    id: 'bucket-fill-region-lock-on',
    name: 'Bucket fill: region lock ON',
    description:
      'Lock ON + region found. Wiring resolves both stroke + fill to region-paint; the engine fill stays inside the picked region.',
    lockEnabled: true,
    press: { x: 4, y: 16 },
  })
}

export const scenario_bucketFillRegionLockOff = (): PaintSourceQAScenarioResult => {
  // Same press point, but lock toggle off. Stroke must be free,
  // fill must STILL be region-locked. This is the PR #51 regression
  // guard — if a future refactor unifies getConstraint/getStrokeConstraint
  // and lets bucket fills receive undefined, both this scenario and
  // the resolveColoringPageWiring unit tests fail.
  return runLockAwareBucketScenario({
    id: 'bucket-fill-region-lock-off',
    name: 'Bucket fill: brush-lock OFF (still constrained)',
    description:
      'Lock OFF + region found. Wiring split: stroke→free, fill→region-paint. The bucket path must NOT receive undefined when a coloring page is loaded.',
    lockEnabled: false,
    press: { x: 4, y: 16 },
  })
}

export const scenario_bucketFillOutsideRegionBlocks = (): PaintSourceQAScenarioResult => {
  // When the press lies on the dividing line, the wiring decision
  // for FILL must be 'region-block', not 'free'. The engine receives
  // an all-zero mask and the fill is rejected outright.
  const meta: PaintSourceQAScenarioMeta = {
    id: 'bucket-fill-outside-region-blocks',
    name: 'Bucket fill: outside region blocks',
    category: 'bucket-fill',
    description:
      'Lock OFF, press on the dividing line. Wiring fill constraint = region-block; bucket cannot flood the page.',
  }
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const fixture = buildTwoRegionFixture(64, 32, 32)
  const regionData = detectRegionsFromRGBA(
    new Uint8ClampedArray(fixture.rgba), fixture.width, fixture.height,
  )
  const wiring = resolveColoringPageWiring({
    regionData,
    // Seed on the divider line itself.
    point: { x: fixture.dividerX, y: Math.floor(fixture.height / 2) },
    lockEnabled: false,
    nearestRegionMaxRadius: 0,
  })
  const harness = createQAHarness({ width: fixture.width, height: fixture.height })
  try {
    seedLineArtIntoLayer(harness, fixture)

    ab.expect(
      'lock OFF: stroke constraint is free',
      wiring.strokeConstraint.kind === 'free',
    )
    ab.expect(
      'lock OFF + on-line press: fill constraint is region-block',
      wiring.fillConstraint.kind === 'region-block',
      wiring.fillConstraint.kind !== 'region-block'
        ? `got ${wiring.fillConstraint.kind} — would let bucket flood`
        : undefined,
    )

    const engineConstraint = wiringToEngineConstraint(
      wiring.fillConstraint, regionData, fixture.width, fixture.height,
    )
    const paint: PaintSource = { kind: 'solid', color: { r: 0.9, g: 0.1, b: 0.9, a: 1 } }
    const press = { x: fixture.dividerX, y: Math.floor(fixture.height / 2) }
    const result = engineConstraint
      ? harness.engine.fillAtPoint({
          point: press, paint,
          constraint: engineConstraint,
          tolerance: 4, maxPixels: fixture.width * fixture.height,
        })
      : null
    if (result) {
      ab.expect('fillAtPoint returns ok', result.ok)
    }

    // Strict block check. The wiring already returned region-block,
    // so the engine constraint is an all-zero mask and `fillAtPoint`
    // must not commit any pixels — anywhere, not just outside the
    // picked region. Both the engine's reported `changedPixelCount`
    // AND a layer-wide scan for fill-color pixels are checked so a
    // regression that flooded only the LEFT region from the divider
    // seed still fails.
    const engineChangedPixels = result?.ok ? result.value.changedPixelCount : -1
    ab.expect(
      'fillAtPoint reports zero changed pixels when wiring blocks the fill',
      engineChangedPixels === 0,
      engineChangedPixels !== 0
        ? `engine changedPixelCount=${engineChangedPixels} — divider-seed fill should commit nothing`
        : undefined,
    )

    let filledPixelsAnywhere = 0
    let bledIntoRight = 0
    forEachLayerTile(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      (tx, ty, tile) => {
        for (let row = 0; row < harness.tileSize; row++) {
          for (let col = 0; col < harness.tileSize; col++) {
            const idx = (row * harness.tileSize + col) * 4
            const r = tile[idx] ?? 0
            const g = tile[idx + 1] ?? 0
            const b = tile[idx + 2] ?? 0
            // Magenta: r and b high, g low.
            if (!(r > 200 && b > 200 && g < 100)) continue
            const docX = tx * harness.tileSize + col
            const docY = ty * harness.tileSize + (harness.tileSize - 1 - row)
            if (docX < 0 || docY < 0 || docX >= fixture.width || docY >= fixture.height) continue
            filledPixelsAnywhere++
            if ((fixture.rightMask[docY * fixture.width + docX] ?? 0) !== 0) bledIntoRight++
          }
        }
      },
    )
    ab.expect(
      'no fill-colored pixels anywhere on the layer (regression: filled-only-left would still fail this)',
      filledPixelsAnywhere === 0,
      filledPixelsAnywhere > 0
        ? `${filledPixelsAnywhere} fill pixel(s) committed (${bledIntoRight} in right region) — divider-seed fill must be wholly blocked`
        : undefined,
    )
    return {
      ...meta,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: {
        changedPixelCount: filledPixelsAnywhere,
        outsideMaskPaintedPixels: bledIntoRight,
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
