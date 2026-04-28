/**
 * Group 5: Bucket / fill safety after the brush-lock split.
 *
 * Verifies the regression PR #51's review caught: the demo's
 * coloring-page mode used to gate BOTH bucket fill AND brush stroke
 * on the same "region brush lock" toggle. After the split, the
 * brush-lock toggle controls only strokes; bucket fill is supposed
 * to remain region-locked while a coloring page is loaded — even
 * with brush lock OFF.
 *
 * The harness here exercises the engine-level `fillAtPoint` with a
 * `mask-inline` constraint to prove the engine itself enforces the
 * constraint regardless of any host toggle. The demo wiring lives in
 * `apps/demo/src/ui/coloring-page-mode.ts`; this scenario is the
 * "is the engine willing to clip" gate that supports it.
 */

import {
  countPixelsInsideMask, countPixelsOutsideMask,
} from '../paint-source-assertions.js'
import { createAssertionBuilder } from '../paint-source-qa-assertion-builder.js'
import { createQAHarness } from '../paint-source-qa-harness.js'
import { buildTwoRegionFixture } from '../paint-source-qa-fixtures.js'
import { buildLayerThumbnail } from '../paint-source-qa-thumbnail.js'
import { forEachLayerTile } from '../paint-source-qa-tile-utils.js'
import type {
  PaintSourceQAScenarioMeta, PaintSourceQAScenarioResult,
} from '../paint-source-qa-types.js'

type BucketScenarioConfig = {
  readonly id: string
  readonly name: string
  readonly description: string
  /**
   * Setup that pre-paints a starting state so the bucket has
   * something to flood-fill into. Returns the seed point we'll fill
   * from — typically a known-white pixel inside the LEFT region.
   */
  setupAndSeed(harness: ReturnType<typeof createQAHarness>): { x: number; y: number }
  /** When true, this scenario asserts no paint lands in the right region. */
  readonly expectConstraintEnforced: boolean
}

const BLACK_THRESHOLD = 64

/**
 * Pre-fill the layer with white pixels matching the line-art fixture.
 * This is what a "loaded coloring page" looks like to the engine —
 * the white interior is the floodable area, the black bar is the
 * boundary the bucket-fill algorithm refuses to cross.
 */
const seedLineArtIntoLayer = (
  harness: ReturnType<typeof createQAHarness>,
  fixture: ReturnType<typeof buildTwoRegionFixture>,
): void => {
  // Build a single tile-aligned RGBA buffer per touched tile. Doc is
  // small (64×32), all in tile (0,0).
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

const runBucketScenario = (
  config: BucketScenarioConfig,
): PaintSourceQAScenarioResult => {
  const meta: PaintSourceQAScenarioMeta = {
    id: config.id, name: config.name,
    category: 'bucket-fill', description: config.description,
  }
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const fixture = buildTwoRegionFixture(64, 32, 32)
  const harness = createQAHarness({ width: fixture.width, height: fixture.height })
  try {
    seedLineArtIntoLayer(harness, fixture)
    const seed = config.setupAndSeed(harness)

    const result = harness.engine.fillAtPoint({
      point: { x: seed.x, y: seed.y },
      paint: { kind: 'solid', color: { r: 0.2, g: 0.7, b: 0.3, a: 1 } },
      // Region constraint: only pixels where leftMask[idx] === 1 are
      // allowed. Mirrors how `wireColoringPageMode` registers the
      // expanded region mask for the active coloring page.
      constraint: {
        kind: 'mask-inline',
        source: {
          kind: 'binary-mask',
          width: fixture.width, height: fixture.height,
          data: new Uint8Array(fixture.leftMask),
        },
        mode: 'inside',
      },
      // Strict tolerance + low fill cap; the fixture is pure white so
      // we don't need any polish passes.
      tolerance: 4,
      maxPixels: 64 * 32,
    })
    ab.expect('fillAtPoint returned ok', result.ok, result.ok ? undefined : result.error.message)

    // Outside-mask painting check: nothing painted outside the LEFT
    // region. This is the brush-lock-OFF regression: even when the
    // host's toggle is off, the engine's constraint must still clip.
    let outsideLeft = 0
    let insideLeftPainted = 0
    forEachLayerTile(
      harness.renderer, harness.layerId, harness.docWidth, harness.docHeight, harness.tileSize,
      (tx, ty, tile) => {
        // Only count pixels that have been re-painted to the fill
        // color (g-dominant, low blue) so we're not counting the
        // white background as "inside".
        for (let row = 0; row < harness.tileSize; row++) {
          for (let col = 0; col < harness.tileSize; col++) {
            const idx = (row * harness.tileSize + col) * 4
            const r = tile[idx] ?? 0
            const g = tile[idx + 1] ?? 0
            const b = tile[idx + 2] ?? 0
            const a = tile[idx + 3] ?? 0
            // Filled green: g >> r, g >> b, a > black threshold.
            if (a < BLACK_THRESHOLD) continue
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

    if (config.expectConstraintEnforced) {
      ab.expect(
        'fill stays inside LEFT region',
        outsideLeft === 0,
        outsideLeft > 0
          ? `${outsideLeft} pixel(s) of fill bled outside the constrained region`
          : undefined,
      )
      ab.expect(
        'fill writes pixels inside LEFT region',
        insideLeftPainted > 0,
        insideLeftPainted === 0 ? 'no fill pixels inside region; constraint may be over-restrictive' : undefined,
      )
    }
    void countPixelsInsideMask // re-export to silence unused-symbol checks in some TS modes
    void countPixelsOutsideMask

    return {
      ...meta,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: {
        changedPixelCount: insideLeftPainted,
        outsideMaskPaintedPixels: outsideLeft,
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

export const scenario_bucketFillRegionLockOn = (): PaintSourceQAScenarioResult =>
  runBucketScenario({
    id: 'bucket-fill-region-lock-on',
    name: 'Bucket fill: region lock ON',
    description: 'Bucket fill in LEFT region with the engine constraint set. Fill must stay inside.',
    setupAndSeed: (harness) => {
      // Press inside the left region.
      const fixture = buildTwoRegionFixture(64, 32, 32)
      void harness // shape-of-helper alignment with off variant
      return fixture.leftSample
    },
    expectConstraintEnforced: true,
  })

export const scenario_bucketFillRegionLockOff = (): PaintSourceQAScenarioResult =>
  runBucketScenario({
    id: 'bucket-fill-region-lock-off',
    name: 'Bucket fill: brush-lock OFF (still constrained)',
    description:
      'Reproduces the PR-#51 regression: brush-lock toggle off must NOT relax bucket constraint — the engine clips regardless.',
    setupAndSeed: () => buildTwoRegionFixture(64, 32, 32).leftSample,
    expectConstraintEnforced: true,
  })

export const scenario_bucketFillOutsideRegionBlocks = (): PaintSourceQAScenarioResult => {
  // When the seed point lies on the dividing line (zero in the mask),
  // the engine should refuse to flood the page. We assert "no pixels
  // bled outside the LEFT region" — including the case where the
  // engine produces zero changed pixels.
  const meta: PaintSourceQAScenarioMeta = {
    id: 'bucket-fill-outside-region-blocks',
    name: 'Bucket fill: outside region blocks',
    category: 'bucket-fill',
    description:
      'Pressing on the line between regions does not flood the page. Constraint blocks the fill.',
  }
  const startedAt = performance.now()
  const ab = createAssertionBuilder()
  const fixture = buildTwoRegionFixture(64, 32, 32)
  const harness = createQAHarness({ width: fixture.width, height: fixture.height })
  try {
    seedLineArtIntoLayer(harness, fixture)
    const result = harness.engine.fillAtPoint({
      // Seed on the divider line itself (mask byte = 0).
      point: { x: fixture.dividerX, y: Math.floor(fixture.height / 2) },
      paint: { kind: 'solid', color: { r: 0.9, g: 0.1, b: 0.9, a: 1 } },
      constraint: {
        kind: 'mask-inline',
        source: {
          kind: 'binary-mask',
          width: fixture.width, height: fixture.height,
          data: new Uint8Array(fixture.leftMask),
        },
        mode: 'inside',
      },
      tolerance: 4, maxPixels: 64 * 32,
    })
    ab.expect('fillAtPoint returns ok', result.ok, result.ok ? undefined : result.error.message)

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
            if ((fixture.rightMask[docY * fixture.width + docX] ?? 0) !== 0) bledIntoRight++
          }
        }
      },
    )
    ab.expect(
      'fill does not flood the page when seed is on the line',
      bledIntoRight === 0,
      bledIntoRight > 0 ? `${bledIntoRight} pixel(s) bled into right region` : undefined,
    )
    return {
      ...meta,
      passed: ab.allPassed(),
      assertions: ab.build(),
      metrics: { outsideMaskPaintedPixels: bledIntoRight },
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
