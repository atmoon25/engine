import type { DocumentPoint, Rect } from './primitives.js'

/**
 * Wet-paint simulation — engine-visible types. The renderer owns all GPU
 * textures; these types are the engine/renderer contract. See the
 * `wet-simulation-module` for the state machine and lifecycle.
 */

/**
 * Kubelka–Munk pigment preset id. The pure-math module
 * `@/materials/pigment-presets` resolves each id to a `{ K, S }` triplet
 * (absorption / scattering coefficients, sRGB linear-light). `generic` is a
 * calibrated catch-all; `custom-rgb` is a runtime single-constant K-M derivation
 * from the brush's resolved color.
 */
export type PigmentPresetId =
  | 'generic'
  | 'ultramarine'
  | 'burnt-sienna'
  | 'phthalo-blue'
  | 'cadmium-red'
  | 'hansa-yellow'
  | 'ivory-black'
  | 'titanium-white'
  | 'custom-rgb'

/**
 * Per-brush watercolor parameters. Every field optional — the wet-simulation
 * module supplies defaults, and the layer's `materialParams` can override any
 * field at layer scope (brush wins unless the field is layer-exclusive; see
 * `WatercolorLayerParams`).
 */
export type WatercolorParams = {
  readonly flow?: number
  readonly wetness?: number
  readonly pigmentLoad?: number
  readonly pigmentDensity?: number
  readonly dilution?: number
  readonly bleed?: number
  readonly edgeDarkening?: number
  readonly dryingRate?: number
  readonly backrunStrength?: number
  readonly rewetting?: number
  readonly pickup?: number
  readonly depositRate?: number
  readonly paperGrainStrength?: number
  readonly pigmentStaining?: number
  readonly pigmentKS?: PigmentPresetId
  readonly capillaryRadius?: number
  /**
   * Front-deposition rim intensity ceiling. Scales the per-pass mass
   * boost cap inside `wet-edge-deposit.frag`. 1.0 = the default 10%
   * per peak tick; values above 1.0 raise the cap for stronger rims;
   * values below 1.0 hold the rim back even when `edgeDarkening` is
   * high. Acts as a power-user knob that shapes the rim ceiling without
   * touching the headline `edgeDarkening` slider.
   */
  readonly rimIntensity?: number
  /**
   * Front-deposition gradient band width. Smoothstep upper bound on the
   * wetness-gradient magnitude in `wet-edge-deposit.frag`. Narrow
   * (~0.08) = crisp rim that fires only at sharp drying fronts; wide
   * (~0.35) = soft halo across a broader transition.
   */
  readonly rimWidth?: number
  /**
   * Peak-resistance vs trough-pooling bias on the paper height field used
   * by the capillary pass. 0 = paper height is sampled flat (current
   * baseline behaviour); 1 = profile is contrast-stretched so peaks read
   * as resistance and troughs as channels. Higher values let paper grain
   * drive an irregular, channelized wet front instead of a circular one.
   * Distinct from `paperGrainStrength`, which controls *coverage*
   * modulation at deposit time, not flow geometry.
   */
  readonly paperTooth?: number
  /**
   * Wet-edge cohesion in the capillary pass. Damps capillary velocity in
   * proportion to the local curvature of the wet front (Laplacian of
   * wetMap.g). 0 = no cohesion, the wet front is free to develop fingers
   * and scallops driven by paperTooth and capillary flow; 1 = strong
   * cohesion, high-curvature regions are pulled back so the front stays
   * smooth. Acts as the smoothness counterweight to paperTooth's
   * channelisation — high tooth + low surfaceTension produces the most
   * irregular silhouette.
   */
  readonly surfaceTension?: number
  /**
   * Pigment settling into paper troughs as water evaporates. Acts during
   * the front-coupled deposition pass: where wetness is receding AND the
   * paper height is in a trough, accumulate a small extra mass to model
   * heavy pigment falling out of suspension into the valley. Produces
   * the speckled / sedimenting look of granulating pigments on rough
   * paper. Distinct from `PigmentPreset.granulation`, which is a per-
   * pigment K/S-table property; this is the per-brush user knob layered
   * on top of that baseline character.
   */
  readonly granulation?: number
  /**
   * Wet/dry boundary shaping mode for the simulation neighborhood gates.
   * - natural: smooth transitions at the drying edge
   * - geometric: binary "cell" islands
   */
  readonly cellMode?: 'natural' | 'geometric'
  /** Wetness threshold used by the cell gate. */
  readonly cellThreshold?: number
  /** Transition width around cellThreshold for natural mode. */
  readonly cellSoftness?: number
  /** Scales the neighbourhood sampling footprint (perceived cell size). */
  readonly cellScale?: number
  /**
   * In geometric mode, how strongly the binary gate is enforced.
   * 0 = mostly soft, 1 = hard-edged islands.
   */
  readonly cellDepth?: number
}

/**
 * Per-layer watercolor parameters. These describe the *sheet*, not the brush,
 * and are therefore not overridable by the brush at runtime.
 *
 * Phase 3 — paper / surface texture is a layer-scope concern. `paperId` is
 * the document-fixed surface identifier the renderer looks up against the
 * engine's paper-texture registry (`registerPaperTexture`). The sentinel
 * {@link WATERCOLOR_PAPER_NONE} disables paper modulation entirely (the
 * Phase 1/2/2B baseline). Paper texture is sampled in document coordinates
 * so two strokes that overlap on the canvas see the same paper, and is
 * NEVER carried by a brush — see `docs/paint-application-pipeline.md` for
 * the PaintSource / BrushTexture / PaperTexture / WatercolorMaterial
 * separation.
 */
export type WatercolorLayerParams = {
  readonly absorbency?: number
  readonly paperId?: string
  readonly paperScale?: number
  readonly initialWetness?: number
  readonly paperGrainStrength?: number
  readonly paperTooth?: number
  readonly granulation?: number
  readonly pigmentDensity?: number
}

/**
 * Sentinel paperId that disables paper-texture sampling entirely. A
 * watercolor layer with `paperId: WATERCOLOR_PAPER_NONE` (or with
 * `paperGrainStrength: 0`) behaves exactly like the Phase 1/2/2B baseline
 * — the wet-deposit shader skips its paper sampler block and `paper`
 * stays at 1.0. Phase 3 hosts request real paper texture by setting
 * `paperId` to the registry key of a paper they previously registered
 * via `engine.registerPaperTexture(paperId, source)`.
 */
export const WATERCOLOR_PAPER_NONE = 'none' as const

/**
 * Fully-resolved watercolor parameter set after merging family defaults, layer
 * params, and brush params. No optional fields — this is what the renderer
 * receives.
 */
export type ResolvedWatercolorParams = Required<WatercolorParams> & {
  readonly absorbency: number
  readonly paperId: string
  readonly paperScale: number
  readonly initialWetness: number
}

/**
 * A single wet deposit — the watercolor analogue of a `StampCommand`. Issued
 * by the engine stroke pipeline when the target layer's family is `watercolor`
 * and consumed by the renderer's `depositWetSplat` entry point.
 *
 * Brush coverage shape (`brush.texture.kind`, `brush.shape.kind === 'custom'`)
 * is NOT carried per splat — it's stroke-scope and lives on the
 * `LockedStrokeConfig` the renderer already received via
 * `beginActiveStroke`. The Phase 2 wet-deposit shader multiplies brush
 * coverage alpha into mass per pixel across the footprint by reading
 * those stroke-scope assets (procedural samplers + registered custom
 * tip / texture). PaintSource still owns RGB; this affects deposit
 * mass only.
 *
 * `cumulativeStrokeDistance` and `tangent` mirror what the masked-
 * source CPU rasterizer carries on `StrokeStampMetadata`, so the
 * renderer's per-stroke and per-stamp texture mappings see the same
 * UV phase the masked-source path produces — preview / final / wet
 * stay coherent under any brush texture mapping the resolver accepts.
 */
export type WetSplatCommand = {
  readonly position: DocumentPoint
  readonly size: number
  /** Stamp alpha modulation after pressure dynamics (0..1). */
  readonly opacity: number
  readonly rotation: number
  readonly aspect: number
  /** Water volume multiplier, folded in by the deposit shader. */
  readonly flow: number
  /** Pigment-load multiplier per stamp (pressure × brush pigmentLoad). */
  readonly pigmentLoad: number
  /** K-M linear-light pigment channels (R,G,B) and alpha (coverage). */
  readonly kmColor: { readonly r: number; readonly g: number; readonly b: number; readonly a: number }
  readonly texStrokeSeed: number
  /**
   * Cumulative path length (document pixels) walked from the stroke's
   * first stamp up to and including this one. Used by the wet-deposit
   * shader's `'per-stroke'` brush-texture mapping to drive a stroke-
   * local UV that flows continuously along the path. Resets to 0 each
   * `beginActiveStroke` so separate strokes carry independent U origins.
   */
  readonly cumulativeStrokeDistance: number
  /**
   * Unit tangent at this stamp — the direction the stroke is moving.
   * The `'per-stroke'` texture mapping projects (pixel - stamp.position)
   * onto this tangent for U, perpendicular for V, so reversing stroke
   * direction reverses the pattern. Falls back to (1, 0) for the very
   * first stamp of a stroke (no previous reference to derive a tangent).
   */
  readonly tangent: { readonly dx: number; readonly dy: number }
  /**
   * Phase 2B per-pixel footprint pigment. Pre-rasterized RGBA8 bytes
   * sampled from the resolved PaintSource at every pixel of the stamp
   * footprint, in stamp-local UV space — `pixels[(y*width + x)*4..+3]`
   * is the sampled color at `(x/width - 0.5, y/height - 0.5) × stampSize`
   * relative to the stamp center, before brush rotation/aspect.
   *
   * Present only when:
   *   - the stroke is watercolor with non-solid PaintSource, and
   *   - the renderer advertises
   *     {@link RendererCapabilities.supportsPerPixelWetPaintSourceDeposit}.
   *
   * The renderer's wet-deposit shader samples this per fragment to
   * derive a per-pixel K via single-constant Kubelka–Munk back-solving
   * — replacing `kmColor`'s per-stamp K. Solid PaintSource and the
   * Phase 2 per-stamp-K path keep `pigmentFootprint` undefined and
   * use `kmColor` directly.
   *
   * Coverage-only contract: this carries pigment color, not coverage.
   * Brush texture / custom-tip alpha (Phase 2) still modulates mass on
   * top of the per-pixel K.
   */
  readonly pigmentFootprint?: {
    readonly width: number
    readonly height: number
    readonly pixels: Uint8Array
  }
}

/**
 * Diagnostic false-color channels for the wet-sim debug view. Used by the
 * visual-tests panel to see what the simulation's internal state looks
 * like — phantom wet regions, edge-factor weakness, velocity direction —
 * without adding a permanent UI surface. Not part of the stable API.
 */
export type WetDebugViewChannel =
  | 'wetness'
  | 'water'
  | 'velocity'
  | 'mass'
  | 'edge-factor'
  | 'mask-mismatch'

/**
 * Compressed snapshot of a layer's wet-state (wetMap + pigmentA) over the
 * stroke's dirty rect. Written by the renderer on stroke finalize so the
 * wet-simulation module can attach it to the history entry for undo/redo.
 * Phase 1 leaves this empty; real payloads ship in Phase 3.
 */
export type WetKeyframe = {
  readonly layerId: string
  readonly rect: Rect
  /** Half-res tile coordinates covered by this keyframe. */
  readonly tiles: readonly { readonly tx: number; readonly ty: number }[]
  /** RLE-encoded float16 data blob (Phase 3). Empty in Phase 1. */
  readonly data: Uint8Array
}
