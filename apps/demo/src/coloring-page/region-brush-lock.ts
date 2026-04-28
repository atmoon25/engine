/**
 * Pure logic for the demo's "Brush only inside selected region"
 * toggle. The DOM/engine wiring lives in
 * `apps/demo/src/ui/coloring-page-mode.ts`; this module exists so the
 * decision tree (toggle state + press point → region id or block) can
 * be unit-tested without a browser.
 *
 * The host's pointerdown handler asks {@link resolveRegionBrushLock}
 * what to do for a given press, then translates the answer into engine
 * state:
 *   - `kind: 'paint'`   → register / reuse the expanded mask asset for
 *                         that region, attach `mask-ref` to the next
 *                         stroke.
 *   - `kind: 'block'`   → no nearby region; register an all-zero mask
 *                         so the engine refuses the stroke instead of
 *                         silently painting outside the lines.
 *   - `kind: 'free'`    → toggle is off; clear any constraint and
 *                         paint freely on the paint_raster layer.
 *
 * Mask construction (the actual byte buffer) is the host's job because
 * the host owns the LRU cache for expanded masks. {@link
 * buildBlockingMask} is a tiny helper that hands back the all-zero
 * mask the host registers in the `block` case.
 */

import type { ColoringPageRegionData } from './coloring-page-region-detection.js'
import { COLORING_PAGE_REGION_DEFAULTS } from './coloring-page-region-detection.js'
import { findNearestRegion } from './coloring-page-mask.js'

export type RegionBrushLockInput = {
  readonly regionData: ColoringPageRegionData
  /** Document-space press coordinates. */
  readonly point: { readonly x: number; readonly y: number }
  /**
   * When false, the toggle is OFF and the host should clear any
   * coloring-page constraint so the stroke paints freely.
   */
  readonly lockEnabled: boolean
  /**
   * Square-ring search radius used when the press lands on a black
   * line pixel. Defaults to
   * {@link COLORING_PAGE_REGION_DEFAULTS.nearestRegionMaxRadius}.
   */
  readonly nearestRegionMaxRadius?: number
}

export type RegionBrushLockDecision =
  | { readonly kind: 'paint'; readonly regionId: number }
  | { readonly kind: 'block' }
  | { readonly kind: 'free' }

/**
 * Decide what the next stroke's constraint should be for a given
 * press. Pure on the inputs.
 *
 * Returns:
 *   - `{ kind: 'free' }` when the lock toggle is off.
 *   - `{ kind: 'paint', regionId }` when a colorable region is found
 *     under the press (or near it via {@link findNearestRegion}).
 *   - `{ kind: 'block' }` when the lock is on and no region is within
 *     reach. The host should register an all-zero mask
 *     (see {@link buildBlockingMask}) so the engine refuses the
 *     stroke; silently painting unconstrained when the user thinks
 *     the lock is on is the explicit anti-goal.
 */
export const resolveRegionBrushLock = (
  input: RegionBrushLockInput,
): RegionBrushLockDecision => {
  if (!input.lockEnabled) return { kind: 'free' }
  const { regionData, point } = input
  const width = regionData.imageWidth
  const height = regionData.imageHeight
  const xi = Math.floor(point.x)
  const yi = Math.floor(point.y)
  const inBounds = xi >= 0 && yi >= 0 && xi < width && yi < height
  let regionId = inBounds ? regionData.regionMapData[yi * width + xi]! : 0
  if (regionId === 0) {
    regionId = findNearestRegion({
      regionData, point,
      maxRadius:
        input.nearestRegionMaxRadius
        ?? COLORING_PAGE_REGION_DEFAULTS.nearestRegionMaxRadius,
    })
  }
  if (regionId === 0) return { kind: 'block' }
  return { kind: 'paint', regionId }
}

/**
 * Build an all-zero binary mask sized to a region map. Used when
 * {@link resolveRegionBrushLock} returns `{ kind: 'block' }` and the
 * host needs a `mask-ref` source the engine will reject every pixel
 * against.
 */
export const buildBlockingMask = (
  regionData: ColoringPageRegionData,
): Uint8Array =>
  new Uint8Array(regionData.imageWidth * regionData.imageHeight)

/**
 * Per-tool wiring decision for a single press. The brush-lock toggle
 * is brush-specific: when off, strokes paint freely while bucket /
 * fill stays region-locked. This is the regression PR #51's review
 * caught — the demo used to gate both via one shared `getConstraint`
 * which let bucket fills receive `undefined` and flood the whole
 * page.
 *
 * Each output describes the *concept* of the constraint, decoupled
 * from the engine's `RasterConstraint` shape so the demo wiring can
 * map `'region-paint'` to either `mask-ref` (cached asset) or
 * `mask-inline` (one-shot) as it sees fit:
 *
 *   - `'free'`         — no constraint, paint freely
 *   - `'region-paint'` — constraint is the expanded mask of `regionId`
 *   - `'region-block'` — constraint is an all-zero mask, every pixel
 *                        rejected
 *
 * Bucket / fill never resolves to `'free'` — when the user presses
 * outside any region, the bucket is intentionally blocked, never
 * unbounded. Strokes resolve to `'free'` whenever the lock toggle is
 * off, regardless of what the press point hit.
 */
export type ColoringPageConstraintKind =
  | { readonly kind: 'free' }
  | { readonly kind: 'region-paint'; readonly regionId: number }
  | { readonly kind: 'region-block' }

export type ColoringPageWiringInput = RegionBrushLockInput

export type ColoringPageWiring = {
  readonly strokeConstraint: ColoringPageConstraintKind
  readonly fillConstraint: ColoringPageConstraintKind
  /** Region id selected for status / diagnostics. 0 = none. */
  readonly selectedRegionId: number
}

/**
 * Pure helper capturing the demo's "constraint split" between
 * strokes and fills given a coloring page, a press point, and the
 * brush-lock toggle state. The four cases the harness asserts are:
 *
 *   - lock OFF + region found → strokes free, fill region-locked
 *   - lock OFF + no region    → strokes free, fill blocked
 *   - lock ON  + region found → strokes + fill both region-locked
 *   - lock ON  + no region    → strokes + fill both blocked
 *
 * Mirrors the runtime decision baked into `wireColoringPageMode`
 * (`getStrokeConstraint` honors the toggle; `getConstraint` ignores
 * it). If a future refactor re-merges the two paths, the
 * lock-OFF + region-found case stops returning a region-locked fill
 * constraint and the matching test fails — that's the regression
 * guard.
 */
export const resolveColoringPageWiring = (
  input: ColoringPageWiringInput,
): ColoringPageWiring => {
  // Region resolution always runs as if the lock were on so the
  // press point translates into a concrete decision. The wiring
  // then re-applies the toggle to the *stroke* output only.
  const regionDecision = resolveRegionBrushLock({ ...input, lockEnabled: true })
  const fillConstraint: ColoringPageConstraintKind =
    regionDecision.kind === 'paint'
      ? { kind: 'region-paint', regionId: regionDecision.regionId }
      : { kind: 'region-block' }
  const strokeConstraint: ColoringPageConstraintKind = input.lockEnabled
    ? fillConstraint
    : { kind: 'free' }
  return {
    strokeConstraint,
    fillConstraint,
    selectedRegionId:
      regionDecision.kind === 'paint' ? regionDecision.regionId : 0,
  }
}
