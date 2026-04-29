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
 * also accepted. For non-solid PaintSource this module samples the
 * resolved PaintSource at each stamp's deposit position and derives a
 * per-stamp Kubelka–Munk K triplet from the sampled color via single-
 * constant K-M back-solving (see `materials/kubelka-munk.ts`). The K
 * is fed into `kmColor` so the renderer's deposit shader (which
 * assumes S=1 and pre-divided K) sees the same effective absorption
 * it would for a 'custom-rgb' pigment preset — except that the
 * absorption now varies per stamp.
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
 *  - To honor `'per-stroke'` mapping, every wet splat carries its
 *    `cumulativeStrokeDistance` and unit tangent — the same metadata
 *    the masked-source CPU rasterizer records — so the renderer's UV
 *    math matches the masked-source path's. The cumulative distance
 *    updates whether or not the stroke is sampling PaintSource, so
 *    brush-texture mapping is consistent even for solid paint.
 *  - `texture.mapping === 'rolling'` still rejects at lock time, same
 *    as the masked-source PaintSource path.
 *
 * Phase 2B — per-pixel PaintSource pigment across a stamp footprint:
 *
 *  - When the resolved PaintSource is non-solid AND the stroke uses
 *    `paintSamplingSpace: 'stamp'` AND the renderer advertises
 *    `RendererCapabilities.supportsPerPixelWetPaintSourceDeposit`,
 *    the engine pre-rasterizes a `PIGMENT_FOOTPRINT_RESOLUTION ×
 *    PIGMENT_FOOTPRINT_RESOLUTION` RGBA8 buffer per stamp carrying
 *    the resolved PaintSource sampled at every pixel of the
 *    footprint, in stamp-local UV. The renderer atlases those
 *    buffers and the wet-deposit shader samples per fragment to
 *    derive a per-pixel K via single-constant K-M back-solving —
 *    unlocking two-tone / tri-color / rainbow pigment within one
 *    stamp footprint. Per-fragment sampled alpha multiplies per-
 *    stamp mass.
 *  - The `'stamp'` capability gate lives at `beginStrokeOp` time in
 *    `stroke-ops.ts` because it depends on a runtime renderer flag.
 *    Without the capability, watercolor + non-solid +
 *    `paintSamplingSpace: 'stamp'` rejects with `unsupported_feature`.
 *  - `'document'` and `'stroke'` sampling stay per-stamp K — per-
 *    fragment sampling there only repeats work without changing
 *    visible output, so the engine doesn't pay the CPU rasterization
 *    cost.
 *  - Solid PaintSource never gets a footprint regardless of sampling
 *    space; its per-stamp K is spatially constant and the existing
 *    fast path through `kmColor` is byte-stable and cheaper.
 *
 * Constraint clipping still happens at the renderer's deposit shader
 * (it multiplies the mask into deposit mass). Diffusion behaviour
 * after deposit is unchanged. Paper / document texture absorbency
 * remains Phase 3.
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
 *
 * `emitFootprint` is the Phase 2B switch — when true, every stamp
 * batch builds a per-stamp footprint pigment buffer (the resolved
 * PaintSource sampled at every pixel of the stamp footprint, in
 * stamp-local UV) and attaches it to the WetSplatCommand. The
 * renderer atlases those buffers and the wet-deposit shader samples
 * per fragment to derive a per-pixel K. The engine sets this flag
 * iff the renderer advertises
 * `supportsPerPixelWetPaintSourceDeposit` AND the stroke uses non-
 * solid PaintSource. Solid paint never gets a footprint — the
 * per-stamp K from the brush's pigment preset is byte-stable and
 * cheaper.
 */
export type WatercolorPaintSourceState = {
  readonly paint: ResolvedPaintSource
  readonly samplingSpace: PaintSourceStrokeSamplingSpace
  prevPosition: { x: number; y: number } | null
  cumulativeDistance: number
  readonly emitFootprint?: boolean
}

/**
 * Phase 2B per-stamp pigment footprint resolution. Every footprint is
 * `PIGMENT_FOOTPRINT_RESOLUTION × PIGMENT_FOOTPRINT_RESOLUTION` pixels
 * regardless of the actual stamp size — small enough to keep the
 * per-batch upload bounded (~1MB for 100 stamps × 64×64 × 4 bytes is
 * a worst case; default 32 keeps this at ~400KB), large enough for
 * two-tone / tri-color / rainbow gradients to read distinctly inside
 * the footprint. Tied to a power of two so the renderer can pack the
 * atlas without padding.
 */
export const PIGMENT_FOOTPRINT_RESOLUTION = 32 as const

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

const toByte = (v: number): number => {
  if (v <= 0) return 0
  if (v >= 1) return 255
  return Math.round(v * 255)
}

/**
 * Rasterize the resolved PaintSource at every pixel of one stamp's
 * footprint and pack the result as RGBA8 in stamp-local UV order
 * (row-major, y-down inside the footprint, [0,1] spanning the
 * stamp's pre-rotation, pre-aspect bounding square).
 *
 * The footprint covers `[-stampRadius, +stampRadius]` × `[-stampRadius,
 * +stampRadius]` in **centered** stamp-local coordinates — `(0, 0)`
 * is the stamp center, the left edge is `-radius`, the right edge is
 * `+radius`. Its UV `(u, v) ∈ [0, 1]²` maps to local `(lx, ly) =
 * ((u - 0.5) × stampSize, (v - 0.5) × stampSize)`, matching the
 * wet-deposit fragment shader's `v_uv * 0.5 + 0.5` mapping after
 * rotation/aspect have been undone in the vertex shader.
 *
 * Centered stamp-local coordinates match `sampleAtPixelForStamp` in
 * the masked-source CPU rasterizer (`stroke-coverage.ts`), so the wet
 * pipeline and the masked-source pipeline see the same PaintSource
 * value at every pixel — preview / final / wet stay byte-coherent.
 *
 * Authoring note: a left-to-right ramp inside one stamp footprint is
 * a gradient from `{ x: -size/2, y: 0 }` to `{ x: size/2, y: 0 }`,
 * NOT from `(0, 0)` to `(size, 0)`. The same holds for radial /
 * rainbow gradients — the origin is the stamp center.
 *
 * The footprint pixels carry **stamp-local** sampled color regardless of
 * sampling space — for `'document'` and `'stroke'` sampling we still
 * project the local pixel back to its document position (using the
 * stamp's rotation/aspect/center) and ask the resolved PaintSource for
 * its color there. The renderer never needs to know which sampling
 * space was used; it just samples this buffer.
 *
 * Constraint clipping is *not* applied here — the renderer's deposit
 * shader still multiplies the mask into deposit mass, which is the
 * established Phase 1 / Phase 2 contract.
 */
const rasterizeStampPigmentFootprint = (
  paint: ResolvedPaintSource,
  samplingSpace: PaintSourceStrokeSamplingSpace,
  stamp: { position: { x: number; y: number }; size: number; rotation: number; aspect: number },
  cumulativeStrokeDistance: number,
  tangent: { dx: number; dy: number },
  resolution: number,
): Uint8Array => {
  const out = new Uint8Array(resolution * resolution * 4)
  const radius = Math.max(0.5, stamp.size * 0.5)
  const aspect = stamp.aspect <= 0 ? 1 : stamp.aspect
  const cos = Math.cos(stamp.rotation)
  const sin = Math.sin(stamp.rotation)
  // Stamp-local axes: x along the brush's local X (length = radius),
  // y along the brush's local Y squashed by 1/aspect — same convention
  // as `StrokeCoverageCache.rasterizeStamp` and the wet-deposit shader.
  const halfX = radius
  const halfY = radius / Math.max(1e-6, aspect)
  for (let py = 0; py < resolution; py++) {
    // UV in [0, 1] maps to local [-radius, +radius] in pre-rotation
    // stamp space. We sample at pixel centers (py + 0.5) for a
    // stable midpoint mapping that matches the shader's `v_uv`
    // (corner-aligned, [-1, 1]) once the renderer applies its
    // `v_uv * 0.5 + 0.5` shift.
    const v = (py + 0.5) / resolution
    const ly = (v - 0.5) * 2 * halfY
    for (let px = 0; px < resolution; px++) {
      const u = (px + 0.5) / resolution
      const lx = (u - 0.5) * 2 * halfX
      // Rotate stamp-local (lx, ly) back into document space —
      // this is where the PaintSource samples for `'document'`
      // and `'stroke'` modes need to read.
      const docDx = lx * cos - ly * sin
      const docDy = lx * sin + ly * cos
      let sampled: ColorRGBA
      if (samplingSpace === 'document') {
        sampled = sampleResolvedPaintSourceAtPoint(paint, {
          x: stamp.position.x + docDx,
          y: stamp.position.y + docDy,
        })
      } else if (samplingSpace === 'stamp') {
        // Stamp-local: U = lx, V = ly. Centered coordinates match the
        // masked-source CPU rasterizer's `sampleAtPixelForStamp`
        // convention — stamp-local x runs from `-radius` (left edge)
        // through 0 (center) to `+radius` (right edge), and y runs
        // similarly through `-halfY .. +halfY` after aspect squash.
        // Authors writing a left-to-right ramp inside the footprint
        // therefore use a gradient from `{ x: -size/2, y: 0 }` to
        // `{ x: size/2, y: 0 }`, NOT from origin to (size, 0). Same
        // convention as `paint-source-stroke.ts` for masked-source
        // strokes — keep the two paths byte-coherent.
        sampled = sampleResolvedPaintSourceAtPoint(paint, { x: lx, y: ly })
      } else {
        // 'stroke': project (docDx, docDy) onto the stamp's tangent
        // for U, perpendicular for V. Add the stamp's cumulative
        // distance so the pattern phase progresses along the stroke.
        const tdx = tangent.dx
        const tdy = tangent.dy
        const along = cumulativeStrokeDistance + (docDx * tdx + docDy * tdy)
        const perp = -docDx * tdy + docDy * tdx
        sampled = sampleResolvedPaintSourceAtPoint(paint, { x: along, y: perp })
      }
      const idx = (py * resolution + px) * 4
      out[idx] = toByte(sampled.r)
      out[idx + 1] = toByte(sampled.g)
      out[idx + 2] = toByte(sampled.b)
      out[idx + 3] = toByte(sampled.a)
    }
  }
  return out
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
    // Phase 2B — per-stamp pigment footprint. When the renderer
    // advertises per-pixel wet PaintSource deposit and the stroke
    // uses non-solid paint, pre-rasterize the resolved PaintSource
    // at every pixel of the footprint so the wet-deposit shader can
    // sample it per fragment. Solid paint never gets a footprint —
    // its per-stamp K is spatially constant, so the existing fast
    // path through `kmColor` is byte-stable and cheaper.
    //
    // When a footprint is present, `kmColor.a` is the per-stamp
    // coverage weight WITHOUT the PaintSource alpha pre-multiplied —
    // the shader multiplies per-fragment alpha from the footprint
    // sample so partially-transparent regions deposit proportionally
    // less mass. The Phase 1 / Phase 2 path still pre-multiplies
    // sampled alpha into `kmColor.a` because there is no per-fragment
    // sample to mix in.
    let pigmentFootprint: WetSplatCommand['pigmentFootprint']
    let kmAlpha = sampledA
    if (paintSourceState && paintSourceState.emitFootprint) {
      const pixels = rasterizeStampPigmentFootprint(
        paintSourceState.paint,
        paintSourceState.samplingSpace,
        s,
        myDistance,
        { dx: tdx, dy: tdy },
        PIGMENT_FOOTPRINT_RESOLUTION,
      )
      pigmentFootprint = {
        width: PIGMENT_FOOTPRINT_RESOLUTION,
        height: PIGMENT_FOOTPRINT_RESOLUTION,
        pixels,
      }
      // Don't pre-multiply by representative paint alpha — the shader
      // applies per-fragment alpha from the footprint sample. We keep
      // the stamp's own coverage alpha (`s.color.a`) so opacity
      // dynamics still flow into mass.
      kmAlpha = s.color.a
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
      kmColor: { r: kEff.r, g: kEff.g, b: kEff.b, a: kmAlpha },
      texStrokeSeed: s.texStrokeSeed,
      cumulativeStrokeDistance: myDistance,
      tangent: { dx: tdx, dy: tdy },
      ...(pigmentFootprint ? { pigmentFootprint } : {}),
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
