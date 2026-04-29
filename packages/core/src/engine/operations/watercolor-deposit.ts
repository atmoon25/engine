/**
 * Watercolor deposit — turns engine-side `StampCommand`s into the
 * `WetSplatCommand`s the renderer's wet pipeline consumes.
 *
 * The watercolor target model is:
 *
 *   Coverage × PaintSource × BrushTexture × Constraint
 *     → Initial pigment/water deposit
 *     → Watercolor material behavior
 *     → Composite/history
 *
 * PaintSource is the canonical input — solid color is just
 * `{ kind: 'solid', color }`, but gradients / rainbow / patterns are
 * also accepted. This module samples the resolved PaintSource at each
 * stamp's deposit position and derives a per-stamp Kubelka–Munk K
 * triplet from the sampled color via single-constant K-M
 * back-solving (see `materials/kubelka-munk.ts`). The K is fed into
 * `kmColor` so the renderer's deposit shader (which assumes S=1 and
 * pre-divided K) sees the same effective absorption it would for a
 * 'custom-rgb' pigment preset — except that the absorption now varies
 * per stamp.
 *
 * Solid PaintSource preserves the existing behaviour: the brush's
 * pigment preset (`pigmentKS: 'ultramarine'` etc.) supplies the K/S
 * triplet for every stamp. Calibrated presets remain a fixed pigment
 * character; only when the PaintSource introduces real color
 * variation do we switch to per-stamp K derivation.
 *
 * Phase 2 — brush texture / custom-tip deposit:
 *
 *  - The per-splat shape is no longer just the renderer's analytic
 *    soft-circle. When the brush carries `texture.kind !== 'none'` or
 *    `shape.kind === 'custom'`, the wet-deposit shader multiplies
 *    brush coverage alpha into mass per pixel across the footprint
 *    (procedural grain / chalk / weave / canvas / …, plus registered
 *    RGBA tip / texture assets, with `'document'` / `'per-stroke'` /
 *    `'per-stamp'` mapping). Brush texture / custom tip affects
 *    deposit mass only — never RGB. PaintSource is still the
 *    canonical color model.
 *  - To honor `'per-stroke'` mapping, every wet splat now carries
 *    its `cumulativeStrokeDistance` and unit tangent — the same
 *    metadata the masked-source CPU rasterizer records — so the
 *    renderer's UV math matches the masked-source path's. The
 *    cumulative distance updates here whether or not the stroke is
 *    sampling PaintSource, so brush-texture mapping is consistent
 *    even for solid paint.
 *
 * Phase 2 limitations (documented in `docs/paint-application-pipeline.md`
 * and `docs/paint-source-strokes.md`):
 *
 *  - PaintSource sampling is still per-stamp (one K per footprint).
 *    Per-pixel pigment K across the footprint is Phase 2B / Phase 3.
 *  - `paintSamplingSpace: 'stamp'` is therefore still rejected at
 *    lock time for watercolor + non-solid PaintSource — accepting it
 *    would silently collapse to a constant K. The error message has
 *    been updated to call out that brush-texture deposition is
 *    supported even though stamp-local pigment sampling isn't.
 *  - `texture.mapping === 'rolling'` rejects at lock time, same as
 *    the masked-source PaintSource path.
 *  - Paper / document texture absorbency is Phase 3.
 *  - Constraint clipping happens at the renderer's deposit shader
 *    (it multiplies the mask into deposit mass). Diffusion behaviour
 *    after deposit is unchanged.
 */

import type { ColorRGBA } from '../../types/primitives.js'
import type { StampCommand } from '../../types/renderer.js'
import type { WetSplatCommand } from '../../types/wet-sim.js'
import type { ResolvedPaintSource } from './paint-source.js'
import { sampleResolvedPaintSourceAtPoint } from './paint-source.js'
import type { PaintSourceStrokeSamplingSpace } from '../../types/stroke.js'
import type { ResolvedWatercolorParams } from '../../types/wet-sim.js'
import {
  ksFromReflectance, srgbToLinearTriplet,
} from '../../materials/kubelka-munk.js'

export type WatercolorStrokeKS = {
  readonly K: { readonly r: number; readonly g: number; readonly b: number }
  readonly S: { readonly r: number; readonly g: number; readonly b: number }
}

/**
 * Per-stroke transient state used by `stampsToWetSplats` to derive
 * stroke-space sampling coordinates incrementally as new stamp
 * batches arrive. The engine keeps one of these per active wet
 * stroke, alongside `WeakSet` membership in `wetStrokes`.
 *
 * `prevPosition` and `cumulativeDistance` advance with every emitted
 * stamp so 'stroke' sampling reads from the same continuous U-axis
 * the masked-source path uses for non-watercolor PaintSource strokes.
 * Tangent is computed from the last two stamps; for the first stamp
 * (no previous reference), we fall back to (1, 0).
 */
export type WatercolorPaintSourceState = {
  readonly paint: ResolvedPaintSource
  readonly samplingSpace: PaintSourceStrokeSamplingSpace
  prevPosition: { x: number; y: number } | null
  cumulativeDistance: number
}

/**
 * Per-stroke stamp metadata used for brush-texture UV mapping in the
 * renderer's wet-deposit shader. Mirrors what
 * {@link StrokeCoverageCache} maintains for the masked-source CPU
 * rasterizer, so the wet path's `'per-stroke'` mapping reads UV from
 * the same continuous stroke-axis the CPU path produces.
 *
 * Always allocated for wet strokes — the cumulative distance and
 * tangent are needed even when the brush has no texture, because
 * `'per-stamp'` falls back to stamp-local UV that doesn't depend on
 * stroke history but `'per-stroke'` and `'document'` share the same
 * advance semantics with the masked-source path. The state is
 * lightweight (two numbers + a position), so the engine pays
 * effectively nothing for tracking it on every wet stroke.
 */
export type WatercolorStampPathState = {
  prevPosition: { x: number; y: number } | null
  cumulativeDistance: number
}

const DEFAULT_DX = 1
const DEFAULT_DY = 0

const DEFAULT_TANGENT = { dx: 1, dy: 0 } as const

const sampleSrgbAtStampPosition = (
  paint: ResolvedPaintSource,
  samplingSpace: PaintSourceStrokeSamplingSpace,
  stamp: { position: { x: number; y: number } },
  state: WatercolorPaintSourceState,
): ColorRGBA => {
  if (samplingSpace === 'document') {
    return sampleResolvedPaintSourceAtPoint(paint, stamp.position)
  }
  // 'stroke' — project the stamp onto the path tangent for U,
  // perpendicular for V. We update prevPosition/cumulativeDistance
  // only after sampling so the FIRST stamp of a stroke samples at
  // U=0 (the gradient's "start"), matching the masked-source path's
  // semantics for new strokes.
  const prev = state.prevPosition
  let u = state.cumulativeDistance
  let v = 0
  if (prev) {
    const dx = stamp.position.x - prev.x
    const dy = stamp.position.y - prev.y
    const segDist = Math.hypot(dx, dy)
    if (segDist > 0) {
      const tdx = dx / segDist
      const tdy = dy / segDist
      // Stamp lies along the segment from prev to current — its
      // projection onto the tangent is exactly segDist (we already
      // walked that far). V is the perpendicular component, which
      // is 0 by construction since the stamp is on the path.
      u = state.cumulativeDistance + segDist
      v = 0
      void tdx; void tdy
    }
  } else {
    void DEFAULT_TANGENT
  }
  return sampleResolvedPaintSourceAtPoint(paint, { x: u, y: v })
}

const advanceStrokeDistance = (
  stamp: { position: { x: number; y: number } },
  state: WatercolorPaintSourceState,
): void => {
  const prev = state.prevPosition
  if (prev) {
    const dx = stamp.position.x - prev.x
    const dy = stamp.position.y - prev.y
    const segDist = Math.hypot(dx, dy)
    state.cumulativeDistance += segDist
  }
  state.prevPosition = { x: stamp.position.x, y: stamp.position.y }
}

/**
 * Per-stamp K derived from the sampled PaintSource color.
 *
 * The math is single-constant K-M: convert sRGB → linear, then back-
 * solve K under the assumption S = 1. Output K is the per-stamp
 * effective K the renderer's deposit shader expects (the shader
 * assumes S = 1; calibrated presets pre-divide K by their authored
 * S in `stampsToWetSplats`'s solid path, so the on-the-wire shape is
 * the same either way).
 */
const sampledColorToEffectiveK = (
  sampled: ColorRGBA,
): { r: number; g: number; b: number } => {
  const linear = srgbToLinearTriplet({ r: sampled.r, g: sampled.g, b: sampled.b })
  const ks = ksFromReflectance(linear)
  return { r: ks.K.r, g: ks.K.g, b: ks.K.b }
}

export type StampsToWetSplatsInput = {
  readonly stamps: readonly StampCommand[]
  readonly resolvedParams: ResolvedWatercolorParams
  readonly strokeKS: WatercolorStrokeKS
  /**
   * Optional per-stroke PaintSource state. Present only when the
   * resolved PaintSource is non-solid. When omitted, every stamp
   * uses the per-stroke `strokeKS` — the existing fast path for
   * solid paint and calibrated pigment presets.
   */
  readonly paintSourceState?: WatercolorPaintSourceState
  /**
   * Per-stroke path-distance + last-position state. The engine
   * allocates one per wet stroke and supplies it on every batch so
   * `cumulativeStrokeDistance` and `tangent` advance continuously
   * across `appendInput` calls — exactly the way the masked-source
   * CPU rasterizer's `StrokeStampMetadata` does. When `paintSourceState`
   * is also present, both states share the same `prevPosition` /
   * `cumulativeDistance` semantics (both are advanced from the same
   * stamp positions); supplying separate instances keeps the legacy
   * tests' single-shot calls working without mutating shared
   * state — production engine paths thread one of each per stroke.
   */
  readonly stampPathState?: WatercolorStampPathState
}

/**
 * Convert a batch of `StampCommand`s into `WetSplatCommand`s for the
 * renderer's wet-deposit pipeline.
 *
 * The conversion preserves byte-for-byte the existing behaviour for
 * solid PaintSource: per-stroke K/S from the brush's pigment preset
 * (`custom-rgb` already pulls from the resolved paint's representative
 * color upstream), pre-divided by S so the shader's S=1 math
 * reproduces the calibrated reflectance.
 *
 * For non-solid PaintSource (`paintSourceState` supplied), the per-
 * stroke K/S is bypassed: each stamp samples the resolved PaintSource
 * at its own deposit position (in the requested sampling space) and
 * derives K via single-constant K-M back-solving. The dilution scale
 * is still applied uniformly per stroke — it represents water-to-
 * pigment ratio at the brush, not a property of the pigment color.
 */
export const stampsToWetSplats = (
  input: StampsToWetSplatsInput,
): readonly WetSplatCommand[] => {
  const { stamps, resolvedParams, strokeKS, paintSourceState, stampPathState } = input
  // K/S reflectance depends on the ratio K/S, not on K and S
  // separately. The deposit shader stores only one value per channel
  // and assumes S=1 (single-constant K-M); to honour calibrated
  // pigment presets that declare distinct S triplets, we pre-divide
  // K by S here so the shader's S=1 math reproduces the same R_inf
  // the preset's K,S would give.
  const K = strokeKS.K
  const S = strokeKS.S
  // Dilution models water-to-pigment ratio on the brush. At 0 the
  // pigment is at full strength; at 1 it's effectively clear water —
  // K → 0 so the deposit has no absorption and the substrate shows
  // through.
  const dilutionScale = 1 - Math.max(0, Math.min(1, resolvedParams.dilution ?? 0))
  const presetKeff = {
    r: (K.r / Math.max(S.r, 1e-3)) * dilutionScale,
    g: (K.g / Math.max(S.g, 1e-3)) * dilutionScale,
    b: (K.b / Math.max(S.b, 1e-3)) * dilutionScale,
  }
  // Deposit rate = fraction of brush mass transferred per stamp. Scales
  // pigmentLoad downstream (shader multiplies mass = opacity·flow·load)
  // so high depositRate = more pigment per stamp; low = "dry brush".
  const depositScale = Math.max(0, Math.min(1, resolvedParams.depositRate ?? 1))
  // Local fall-back path state — the legacy tests call this without
  // a `stampPathState`, and the per-call cumulative distance still
  // needs to be coherent across the supplied batch. When the engine
  // threads a real per-stroke state in, we use that instead so the
  // distance carries across `appendInput` boundaries.
  const localPath: WatercolorStampPathState = stampPathState
    ?? { prevPosition: null, cumulativeDistance: 0 }
  const out: WetSplatCommand[] = []
  for (const s of stamps) {
    let kEff = presetKeff
    let sampledA = s.color.a
    if (paintSourceState) {
      const sampled = sampleSrgbAtStampPosition(
        paintSourceState.paint,
        paintSourceState.samplingSpace,
        s,
        paintSourceState,
      )
      const sampledK = sampledColorToEffectiveK(sampled)
      kEff = {
        r: sampledK.r * dilutionScale,
        g: sampledK.g * dilutionScale,
        b: sampledK.b * dilutionScale,
      }
      // Fold sampled alpha into per-stamp coverage weight so a
      // partially transparent PaintSource sample (e.g. rainbow with
      // alpha < 1) deposits proportionally less mass.
      sampledA = s.color.a * sampled.a
      advanceStrokeDistance(s, paintSourceState)
    }
    // Compute this stamp's tangent and cumulative distance from the
    // shared per-stroke path state. Mirrors `StrokeStampMetadata`
    // semantics: the FIRST stamp uses the (1, 0) fallback tangent and
    // distance 0 (no previous reference); subsequent stamps derive
    // their tangent from the segment to the previous stamp and
    // accumulate segment length into `cumulativeStrokeDistance`. The
    // distance reported FOR this stamp is the running total at its
    // position (matching `WatercolorPaintSourceState` semantics for
    // 'stroke' sampling — the first stamp samples at U=0, the second
    // at U=segDist, etc.).
    let tdx = DEFAULT_DX
    let tdy = DEFAULT_DY
    let myDistance = localPath.cumulativeDistance
    const prev = localPath.prevPosition
    if (prev) {
      const dx = s.position.x - prev.x
      const dy = s.position.y - prev.y
      const segDist = Math.hypot(dx, dy)
      if (segDist > 1e-6) {
        tdx = dx / segDist
        tdy = dy / segDist
        myDistance = localPath.cumulativeDistance + segDist
      }
    }
    out.push({
      position: s.position,
      size: s.size,
      opacity: s.opacity,
      rotation: s.rotation,
      aspect: s.aspect,
      flow: resolvedParams.flow,
      pigmentLoad: resolvedParams.pigmentLoad * depositScale,
      // kmColor carries per-stamp K triplet and coverage weight (alpha).
      // The deposit shader multiplies by shape falloff and opacity / flow
      // / pigmentLoad for the final additive mass.
      kmColor: { r: kEff.r, g: kEff.g, b: kEff.b, a: sampledA },
      texStrokeSeed: s.texStrokeSeed,
      cumulativeStrokeDistance: myDistance,
      tangent: { dx: tdx, dy: tdy },
    })
    // Advance after emitting so the FIRST stamp samples at U=0 (the
    // pattern's start), matching `WatercolorPaintSourceState.advance`.
    localPath.cumulativeDistance = myDistance
    localPath.prevPosition = { x: s.position.x, y: s.position.y }
  }
  return out
}

/**
 * True when a resolved PaintSource needs per-stamp sampling at
 * deposit time. Solid paint reuses the per-stroke pigment K/S; every
 * other kind has spatially varying color and must be sampled per
 * stamp position.
 */
export const paintSourceRequiresPerStampSampling = (
  paint: ResolvedPaintSource,
): boolean => paint.kind !== 'solid'
