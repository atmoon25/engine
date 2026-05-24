import {
  createDrawingEngine,
  createMaterialsModule,
  createWetSimulationModule,
  documentId,
  resolveWatercolorParams,
  type BrushDefinition,
  type BrushDynamicsCurve,
  type BrushSmoothingMode,
  type BrushTextureKind,
  type ColorRGBA,
  type LayerId,
} from '@drawtopia/engine-core'
import { createWebGLRenderer } from '@drawtopia/engine-renderer-webgl'
import { buildNoiseTexture } from '../brushes/noise-texture.js'
import { DEFAULT_PAPER_ASSETS } from '../brushes/paper-textures.js'
import { buildStarShape } from '../brushes/star-shape.js'
import type { BrushWorkbench } from '../brushes/workbench.js'
import {
  clone,
  COLS,
  drawStrokeInCell,
  makeDiag,
  PADDING,
  SECTION_HEADING_H,
  TILE_H,
  TILE_LABEL_H,
  TILE_W,
  type Cell,
  type DiagCounters,
  type Row,
  type StrokePattern,
  type Tile,
  type TileMutation,
} from '../eval/render-harness.js'

/**
 * Visual test grid — every brush property swept across its range at once so a
 * regression in any single value pops out visually. Each cell is a real engine
 * stroke: we clone the selected base preset, apply a row-specific override,
 * apply the tile's property mutation, register the result as a variant brush,
 * and synthesize the stroke pattern best suited to expose that property.
 * Labels are DOM overlays so the renderer only has to paint strokes.
 */

// Row / Tile / StrokePattern types and tile-grid constants now live in
// `apps/demo/src/eval/render-harness.ts` — imported above. The evaluation
// runtime uses the same primitives so both UIs drive strokes through one
// code path.

// ---- Row descriptions -------------------------------------------------------
// Keyed by `${section}::${name}`. Rendered inline to the right of each row
// name in the visual-tests grid. Each description should answer two
// questions: (1) what physical / pipeline knob is being swept, and (2) what
// the reader should see across the 5 tiles as that knob changes — usually
// the left→right or low→high progression.
//
// Keep each line short enough to read at a glance (~100 chars). If the
// full answer needs more space, point to docs/ or a source file instead.

export const ROW_DESCRIPTIONS: ReadonlyMap<string, string> = new Map([
  // ----- Watercolor K-M ---------------------------------------------------
  ['Watercolor K-M::single-pigment',
    'K-M pipeline proof. Y+B alpha-blend reads muddy grey; K-M reads green. Compare tile 4 vs 5.'],
  ['Watercolor K-M::mix-pairs',
    'Pairwise K-M mixes at mid-saturation. Y+B→green · Y+R→orange · B+R→violet · triple→muddy · alpha ref.'],
  ['Watercolor K-M::pigment-presets',
    'Calibrated K/S presets. Each should read as its real-pigment character (warm/cool, granulating, staining).'],

  // ----- Wet-Pigment -------------------------------------------------------
  ['Wet-Pigment::pigment load',
    'K-M mass deposited per stamp. Left: pale wash. Right: dense, saturated stroke.'],
  ['Wet-Pigment::pigment density',
    'S multiplier — stain strength. Left: translucent, dilutes easily. Right: chalky, strong.'],
  ['Wet-Pigment::flow',
    'Water volume seeded per stamp. Left: near-dry brush. Right: pools and spreads further.'],
  ['Wet-Pigment::dilution',
    'Water-to-pigment at pickup. Left: creamy paint. Right: washy / thin.'],
  ['Wet-Pigment::deposit rate',
    'Fraction of brush mass transferring per stamp. Left: skims over. Right: dumps pigment.'],

  // ----- Wet-Paper ---------------------------------------------------------
  ['Wet-Paper::paper id',
    'Paper height-map preset. Synthetic/hot-press → flat. Cold-press → tooth. Rough-300 → heavy valleys.'],
  ['Wet-Paper::grain strength',
    'How strongly paperHeight modulates stamp alpha. Left: flat. Right: paper peaks/valleys show through.'],
  ['Wet-Paper::paper scale',
    'Paper tile frequency. Left: coarse grain (few big troughs). Right: fine grain (tight pattern).'],

  // ----- Wet-Drying --------------------------------------------------------
  ['Wet-Drying::spread over time',
    'Same stroke captured at increasing wet-sim tick counts. Left: sharp. Right: softened by diffusion.'],
  ['Wet-Drying::drying rate',
    'Evaporation per tick. Left: slow dry → long diffusion window. Right: fast dry → stroke stays sharp.'],
  ['Wet-Drying::wetness',
    'Paper moisture seeded per stamp (gates diffusion). Left: dry brush, no spread. Right: fully wet, broad.'],
  ['Wet-Drying::capillary radius',
    'Diffusion kernel reach (texels). Left: tight / fine-grained spread. Right: broad, blurry spread.'],

  // ----- Wet-Flow ----------------------------------------------------------
  ['Wet-Flow::capillary × paper',
    'Paper-height-gradient-driven flow biases pigment toward troughs. Right: textured, veined movement.'],
  ['Wet-Flow::backrun strength',
    'Capillary push back into drying regions. Left: tight edge. Right: blooms / cauliflowers.'],

  // ----- Wet-Layering ------------------------------------------------------
  ['Wet-Layering::wet-on-dry glaze',
    'Staged K-M demo: Y only · B only · Y dry + B glaze (green) · Y+B wet-on-wet (green) · Y+B alpha ref (muddy).'],
  ['Wet-Layering::three-way K-M',
    'Multi-pigment K-M accumulation. Y / Y+B / Y+B+R (muddy) / Y+B+W (lightens) / R+R+R (deepens).'],

  // ----- Wet-Interactions --------------------------------------------------
  ['Wet-Interactions::pickup',
    'Brush samples existing pigmentA under each stamp. 0: clean overpaint. 1: top stroke absorbs underlay.'],
  ['Wet-Interactions::staining',
    'Dried pigment resists rewet. 0: cobalt-like, brush lifts it. 1: phthalo-like, brush slides over.'],
  ['Wet-Interactions::rewetting',
    'Wet brush lifts dry substrate into the sim. 0: overlay ignores dry pigment. 1: fully lifts + remixes.'],

  // ----- Wet-Edge ----------------------------------------------------------
  ['Wet-Edge::edge darkening',
    'Curtis boundary-layer deposit multiplier. Left: flat stroke. Right: classic dark rim at silhouette.'],
  ['Wet-Edge::edge × paper',
    'Edge-darkening rim behaviour over paper grain vs smooth. Rim should read crisp against tooth.'],

  // ----- Wet-Reference -----------------------------------------------------
  ['Wet-Reference::parity swatches',
    'Five canonical Fresco signatures (one per tile). See docs/watercolor-parity.md for target appearance.'],

  // ----- Starter Brushes --------------------------------------------------
  ['Starter Brushes::crayon',
    'Crayon pressure response and buildup. Light→heavy pressure shows increasing coverage; repeated passes build wax saturation; fast stroke leaves thinner deposit.'],

  // ----- Wet-Debug --------------------------------------------------------
  // Diagnostic rows for the watercolor polish pass. Each tile bakes a
  // false-color view of the wet-sim's internal state so regressions
  // (center-pooling, weak edge rim, phantom wet-vs-mass boundary) have a
  // capturable signal instead of being inferred from the K-M composite.
  ['Wet-Debug::center-pooling diagnostic',
    'Soft-bloom scenario. Left: normal K-M. Then: wetness · pigment mass · mask-mismatch · velocity field.'],
  ['Wet-Debug::edge-darkening diagnostic',
    'Drying stroke. Normal · wetness · edge-factor (current) · mass · mask-mismatch. Rim should align with silhouette.'],
  ['Wet-Debug::phantom boundary diagnostic',
    'Late-dry stroke. Normal · mask-mismatch 10t · 25t · 45t · wetness@45t. Red = wet without pigment.'],

  // ----- Stamp -------------------------------------------------------------
  ['Stamp::size',
    'Single centered stamp per tile. Left: tiny dot. Right: fills the cell.'],
  ['Stamp::opacity',
    'Per-stamp alpha on a fixed-size stamp. Left: barely visible. Right: fully opaque.'],

  // ----- Path --------------------------------------------------------------
  ['Path::spacing.base',
    'Stamp spacing as a fraction of stamp size. Left: dense ribbon. Right: visibly dotted line.'],
  ['Path::spacing.minDistance',
    'Minimum pixel gap between stamps. Past the stamp diameter (rightmost), stamps separate into dots.'],
  ['Path::smoothing.mode',
    'Path-smoothing algorithm over a zigzag input. none: raw corners. ema/catmull/bezier/hybrid: rounded.'],
  ['Path::smoothing.amount',
    'EMA smoothing strength on a zigzag input. Left: raw corners. Right: near-flat, heavy lag.'],

  // ----- Shape -------------------------------------------------------------
  ['Shape::kind',
    'Stamp silhouette. soft-circle · circle · rectangle · ring · custom PNG.'],
  ['Shape::hardness',
    'Soft-circle alpha falloff radius. Left: full gaussian blur. Right: hard disc edge.'],
  ['Shape::aspectRatio',
    'Stamp width:height ratio. 1.0 = circle. <1.0 elongates the stamp along y before rotation.'],
  ['Shape::rotation',
    'Stamp rotation (radians). −90° → +90° across the row. Read against the flattened aspectRatio.'],

  // ----- Texture -----------------------------------------------------------
  ['Texture::kind',
    'Alpha-modulating texture. none · grain · noise · custom PNG.'],
  ['Texture::scale',
    'Texture frequency multiplier. Left: large-scale pattern. Right: fine / tight repeat.'],
  ['Texture::mapping',
    'UV binding. per-stamp · rolling · per-stroke (two parallel strokes reveal the per-stroke seed shift).'],

  // ----- Dynamics ----------------------------------------------------------
  ['Dynamics::pressure→size',
    'Pressure → stamp size. 0: constant. 1: full pressure-driven size. scurve pattern varies pressure.'],
  ['Dynamics::pressure→opacity',
    'Pressure → stamp opacity. 0: constant alpha. 1: fully pressure-driven alpha.'],
  ['Dynamics::tilt-x→rotation',
    'Pen tilt-x → stamp rotation. Left: no rotation. Right: heavy tilt-driven twist.'],
  ['Dynamics::jitter.position',
    'Per-stamp random positional offset. Left: on-path. Right: wide scatter.'],
  ['Dynamics::jitter.size',
    'Per-stamp random size variation. Left: uniform. Right: chaotic size spread.'],
  ['Dynamics::jitter.opacity',
    'Per-stamp random alpha variation. Left: solid. Right: speckled / flickering.'],
  ['Dynamics::jitter.rotation',
    'Per-stamp random rotation. Most visible with aspectRatio < 1 or textured shape.'],

  // ----- Composite ---------------------------------------------------------
  ['Composite::strokeOpacity',
    'Whole-stroke alpha at composite time. Left: transparent over underlay. Right: fully opaque.'],
  ['Composite::blendMode',
    'How the stroke layer combines with the orange underlay. normal · multiply · screen · add · dest-out · …'],
])

const lookupDescription = (section: string, name: string): string | undefined =>
  ROW_DESCRIPTIONS.get(`${section}::${name}`)

// ---- Row-level brush overrides ----------------------------------------------
// Composed with the base preset before the tile's mutation runs. Used to force
// prerequisites (rotation needs a non-circular shape; single-stamp views need
// a size that's readable at tile scale) rather than trust every base preset to
// coincidentally reveal the property.

const sized = (size: number) => (d: BrushDefinition): BrushDefinition =>
  ({ ...d, stamp: { ...d.stamp, size } })

const flatten = (aspectRatio: number) => (d: BrushDefinition): BrushDefinition =>
  ({ ...d, shape: { ...d.shape, aspectRatio } })

const hardness = (h: number) => (d: BrushDefinition): BrushDefinition =>
  ({ ...d, shape: { ...d.shape, hardness: h } })

const withCustomTexture = (d: BrushDefinition): BrushDefinition => ({
  ...d,
  texture: { kind: 'custom', mapping: 'rolling', assetRef: 'demo-noise', scale: 1 },
})

const compose = (
  ...ops: ((d: BrushDefinition) => BrushDefinition)[]
) => (d: BrushDefinition): BrushDefinition => ops.reduce((acc, op) => op(acc), d)

// ---- Watercolor family forcing ---------------------------------------------
// Lets a row reuse whatever the user picked as base preset but stamps a
// watercolor material tag on it so it routes through the wet-sim pipeline.
// Pigment preset ids correspond to entries in packages/core/src/materials/
// pigment-presets.ts; 'custom-rgb' falls back to deriving K/S from the stroke's
// sRGB color so per-stroke colors still read visually distinct.
export const asWatercolor = (pigmentKS: string) => (d: BrushDefinition): BrushDefinition => ({
  ...d,
  // Firmer-than-soft stamp edge. 0.7 keeps an antialiased silhouette the
  // edge-darken pass can read while keeping interior overlap uniform.
  shape: { ...d.shape, hardness: 0.7 },
  // Tight stamp spacing so the additive wet-sim pipeline's interior
  // accumulates enough mass to sit past K-M's thickness-sensitive
  // regime (below ~mass 3, K-M's B channel varies visibly with small
  // thickness changes, which the per-stamp sub-pixel offsets turn into
  // visible interior mottling). 0.03 gives ~33 stamps/size and smooths
  // the overlap integral. Phase 3's diffusion pass will relax this
  // constraint by blurring mass naturally.
  path: {
    ...d.path,
    spacing: { ...d.path.spacing, base: 0.03 },
  },
  composite: { ...(d.composite ?? {}), strokeOpacity: 1 },
  // Zero out pressure dynamics so the scurve/straight stroke's pressure
  // doesn't translate to mass variation along the stroke. The Watercolor
  // K-M and Wet-Pigment rows prove pigment behaviour, not pressure
  // response.
  dynamics: {
    ...(d.dynamics ?? {}),
    pressure: { sizeInfluence: 0, opacityInfluence: 0 },
  },
  material: {
    family: 'watercolor',
    params: {
      flow: 0.8, wetness: 0.9, pigmentLoad: 0.75, pigmentDensity: 1.0,
      dilution: 0.3, bleed: 0.5, edgeDarkening: 0.55,
      dryingRate: 0.3, backrunStrength: 0.3, rewetting: 0.5,
      pickup: 0.2, depositRate: 0.7, paperGrainStrength: 0.4,
      pigmentStaining: 0.4,
      pigmentKS,
      capillaryRadius: 1.5,
    },
  },
})

// Row-level mutator that pokes one watercolor param key on top of an existing
// `asWatercolor` base. Used to sweep single settings (edgeDarkening,
// paperGrainStrength, …) across a row of tiles.
export const withWatercolorParam = (key: string, value: number | string) => (d: BrushDefinition): BrushDefinition => {
  const current = (d.material?.params as Record<string, unknown> | undefined) ?? {}
  return {
    ...d,
    material: {
      family: 'watercolor',
      params: { ...current, [key]: value },
    },
  }
}

const watercolorLayerParamsFromBrush = (def: BrushDefinition): Readonly<Record<string, unknown>> => {
  const authored = (def.material?.params ?? {}) as Readonly<Record<string, unknown>>
  const params: Record<string, unknown> = {
    paperId: 'cold-press-140',
    paperScale: 1.0,
    absorbency: 0.5,
    initialWetness: 0,
    paperGrainStrength: 0.5,
    paperTooth: 0,
    granulation: 0,
    pigmentDensity: 1.0,
  }
  for (const key of [
    'paperId',
    'paperScale',
    'absorbency',
    'initialWetness',
    'paperGrainStrength',
    'paperTooth',
    'granulation',
    'pigmentDensity',
  ] as const) {
    const value = authored[key]
    if (typeof value === 'string' && value.length > 0) params[key] = value
    if (typeof value === 'number' && Number.isFinite(value)) params[key] = value
  }
  return params
}

// Stroke colors — sRGB. Chosen so yellow + blue K-M mix lands on a green
// clearly distinct from alpha-blend mud (which trends gray/olive).
const YELLOW: ColorRGBA = { r: 0.95, g: 0.82, b: 0.08, a: 1 }
const BLUE: ColorRGBA = { r: 0.08, g: 0.22, b: 0.80, a: 1 }
const RED: ColorRGBA = { r: 0.85, g: 0.10, b: 0.10, a: 1 }
const DEFAULT_VISUAL_WATERCOLOR_LAYER_PARAMS: Readonly<Record<string, unknown>> = {
  paperId: 'cold-press-140',
  paperScale: 1.0,
  absorbency: 0.5,
  initialWetness: 0,
  paperGrainStrength: 0.5,
  paperTooth: 0,
  granulation: 0,
  pigmentDensity: 1.0,
}

export const ROWS: readonly Row[] = [
  // ----- Watercolor K-M (Phase 1 proof) -------------------------------------
  // These rows prove the Kubelka-Munk pigment deposit pipeline is live. Every
  // tile here targets the wet-sim `material_raster` layer; tiles with multiple
  // `strokeColors` draw overlapping strokes so the compositor math shows up
  // as color mixing rather than alpha blending.
  {
    section: 'Watercolor K-M',
    name: 'single-pigment',
    // Straight strokes: the scurve's varying tangent direction puts stamps
    // at irregular sub-pixel phase along the path, and additive wet-sim
    // blending accumulates that into coherent mottling that reads as a
    // "cloudy" interior. Straight strokes keep stamp spacing phase-
    // uniform so color proof stays clean.
    stroke: 'straight',
    // Zero paper grain and edge darkening so these tiles only vary the
    // pigment-mixing math — paper's mottling would otherwise overlay the
    // color-mixing proof with a cloudy texture and confuse interpretation.
    // pickup also zeroed so the two overlapping strokes in the K-M tile
    // truly accumulate as independent K contributions rather than the
    // second stroke's K drifting toward the first via the deposit
    // shader's pickup path. Without this, the "Y+B K-M" tile was a
    // mix of (K_yellow + 0.2·K_blue + 0.8·K_blue_as-is), not a clean
    // 50/50 K-M sum — the demonstrated green read slightly duller than
    // the math predicts.
    override: compose(sized(32), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('edgeDarkening', 0),
      withWatercolorParam('pickup', 0)),
    tiles: [
      { label: 'yellow', strokeColors: [YELLOW], targetLayerKind: 'material_raster', mutate: d => d },
      { label: 'blue', strokeColors: [BLUE], targetLayerKind: 'material_raster', mutate: d => d },
      { label: 'red', strokeColors: [RED], targetLayerKind: 'material_raster', mutate: d => d },
      {
        label: 'yellow+blue (alpha ref)',
        strokeColors: [YELLOW, BLUE],
        // Target the plain paint_raster — same overlapping strokes without
        // K-M. Expectation: muddy gray/brown, not green.
        targetLayerKind: 'paint_raster',
        mutate: d => d,
      },
      {
        label: 'yellow+blue (K-M)',
        strokeColors: [YELLOW, BLUE],
        targetLayerKind: 'material_raster',
        mutate: d => d,
      },
    ],
  },
  {
    section: 'Watercolor K-M',
    name: 'mix-pairs',
    stroke: 'straight',
    // Lower-saturation test colors so the custom-rgb K-M back-solve
    // (K = (1-R)^2 / 2R) doesn't collapse the absorbed channels to
    // near-infinity. At pure-primary saturation the mixed K is
    // dominated by the highest values and the result trends to black —
    // muting orange (Y+R) and violet (B+R) into red and dark-blue/black.
    // Keeping each primary at ~0.7 instead of 0.95 lets all three
    // mixes read as warm/orange and cool/purple.
    override: compose(sized(32), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('edgeDarkening', 0),
      // pickup=0 so each overlapping stroke deposits its own K pure.
      withWatercolorParam('pickup', 0),
      withWatercolorParam('pigmentLoad', 0.5)),
    tiles: [
      {
        label: 'Y+B → green',
        strokeColors: [
          { r: 0.85, g: 0.75, b: 0.18, a: 1 },
          { r: 0.18, g: 0.30, b: 0.70, a: 1 },
        ],
        targetLayerKind: 'material_raster',
        mutate: d => d,
      },
      {
        label: 'Y+R → orange',
        strokeColors: [
          { r: 0.85, g: 0.75, b: 0.18, a: 1 },
          { r: 0.78, g: 0.25, b: 0.18, a: 1 },
        ],
        targetLayerKind: 'material_raster',
        mutate: d => d,
      },
      {
        label: 'B+R → violet',
        // Even softer primaries here — at moderate saturation the
        // single-constant K-M back-solve gives K values where mixed K
        // sits in the R_inf collapse zone for both R and B channels,
        // killing the violet hue. Using lighter blue + lighter red
        // keeps mixed K in the transition regime where the result
        // reads as actual purple rather than dark grey.
        strokeColors: [
          { r: 0.42, g: 0.48, b: 0.78, a: 1 },
          { r: 0.78, g: 0.42, b: 0.48, a: 1 },
        ],
        targetLayerKind: 'material_raster',
        mutate: d => d,
      },
      {
        label: 'Y+B+R (muddy)',
        strokeColors: [
          { r: 0.85, g: 0.75, b: 0.18, a: 1 },
          { r: 0.18, g: 0.30, b: 0.70, a: 1 },
          { r: 0.78, g: 0.25, b: 0.18, a: 1 },
        ],
        targetLayerKind: 'material_raster',
        mutate: d => d,
      },
      {
        label: 'Y+B alpha ref',
        strokeColors: [
          { r: 0.85, g: 0.75, b: 0.18, a: 1 },
          { r: 0.18, g: 0.30, b: 0.70, a: 1 },
        ],
        targetLayerKind: 'paint_raster',
        mutate: d => d,
      },
    ],
  },
  {
    section: 'Watercolor K-M',
    name: 'pigment-presets',
    stroke: 'straight',
    // Higher load + higher density so the calibrated K/S triplets can
    // express their actual hue rather than fading to a wash. The
    // pigment-presets row is meant to show what each named pigment
    // looks like when laid down with confident weight.
    override: sized(32),
    tiles: [
      {
        label: 'ultramarine',
        strokeColors: [{ r: 0.15, g: 0.2, b: 0.6, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: compose(asWatercolor('ultramarine'),
          withWatercolorParam('paperGrainStrength', 0),
          withWatercolorParam('edgeDarkening', 0),
          withWatercolorParam('pickup', 0),
          withWatercolorParam('pigmentLoad', 0.95),
          withWatercolorParam('pigmentDensity', 1.6)),
      },
      {
        label: 'burnt-sienna',
        strokeColors: [{ r: 0.55, g: 0.25, b: 0.10, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: compose(asWatercolor('burnt-sienna'),
          withWatercolorParam('paperGrainStrength', 0),
          withWatercolorParam('edgeDarkening', 0),
          withWatercolorParam('pickup', 0),
          withWatercolorParam('pigmentLoad', 0.95),
          withWatercolorParam('pigmentDensity', 1.6)),
      },
      {
        label: 'phthalo-blue',
        strokeColors: [{ r: 0.03, g: 0.2, b: 0.48, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: compose(asWatercolor('phthalo-blue'),
          withWatercolorParam('paperGrainStrength', 0),
          withWatercolorParam('edgeDarkening', 0),
          withWatercolorParam('pickup', 0),
          withWatercolorParam('pigmentLoad', 0.95),
          withWatercolorParam('pigmentDensity', 1.6)),
      },
      {
        label: 'hansa-yellow',
        strokeColors: [{ r: 0.95, g: 0.78, b: 0.08, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: compose(asWatercolor('hansa-yellow'),
          withWatercolorParam('paperGrainStrength', 0),
          withWatercolorParam('edgeDarkening', 0),
          withWatercolorParam('pickup', 0),
          withWatercolorParam('pigmentLoad', 0.95),
          withWatercolorParam('pigmentDensity', 1.6)),
      },
      {
        label: 'cadmium-red',
        strokeColors: [{ r: 0.72, g: 0.08, b: 0.06, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: compose(asWatercolor('cadmium-red'),
          withWatercolorParam('paperGrainStrength', 0),
          withWatercolorParam('edgeDarkening', 0),
          withWatercolorParam('pickup', 0),
          withWatercolorParam('pigmentLoad', 0.95),
          withWatercolorParam('pigmentDensity', 1.6)),
      },
    ],
  },

  // ----- Wet-Pigment (Phase 2 sweeps) ---------------------------------------
  // All tiles are watercolor strokes into the wet layer. Base color stays the
  // same across a row so the only variable visible is the swept parameter —
  // not the pigment hue or K/S (which can swamp subtler effects).
  {
    section: 'Wet-Pigment',
    name: 'pigment load',
    stroke: 'straight',
    override: compose(sized(28), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('edgeDarkening', 0)),
    tiles: [0.1, 0.3, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      strokeColors: [{ r: 0.55, g: 0.18, b: 0.10, a: 1 }],
      targetLayerKind: 'material_raster' as const,
      mutate: withWatercolorParam('pigmentLoad', v),
    })),
  },
  {
    section: 'Wet-Pigment',
    name: 'pigment density',
    stroke: 'straight',
    // Density scales K². To make a sweep visible the mass × K product
    // must stay below K-M's R_inf asymptote — at high mass, every K
    // value converges to the same dark color and density looks flat.
    // Moderate load + flow keeps thickness in the transition regime
    // where density's K multiplier shifts the visible reflectance.
    override: compose(sized(28), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('edgeDarkening', 0),
      withWatercolorParam('pigmentLoad', 0.22),
      withWatercolorParam('flow', 0.45)),
    tiles: [0.3, 0.7, 1.0, 1.5, 2.0].map(v => ({
      label: v.toFixed(2),
      strokeColors: [{ r: 0.20, g: 0.40, b: 0.75, a: 1 }],
      targetLayerKind: 'material_raster' as const,
      mutate: withWatercolorParam('pigmentDensity', v),
    })),
  },
  {
    section: 'Wet-Pigment',
    name: 'flow',
    stroke: 'straight',
    override: compose(sized(28), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('edgeDarkening', 0),
      // Low pigmentLoad so flow's per-stamp water contribution shows up as
      // changing thickness rather than collapsing into saturated interior.
      withWatercolorParam('pigmentLoad', 0.2)),
    tiles: [0.15, 0.35, 0.55, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      strokeColors: [{ r: 0.90, g: 0.70, b: 0.10, a: 1 }],
      targetLayerKind: 'material_raster' as const,
      mutate: withWatercolorParam('flow', v),
    })),
  },
  {
    section: 'Wet-Pigment',
    name: 'dilution',
    stroke: 'straight',
    // Dilution scales K (pigment absorption) down — at 0 the brush
    // deposits full-strength paint, at 1 it's almost clear water. Low
    // load keeps the stroke in the sensitive regime where K scaling
    // translates to a visibly thinner wash, not saturation either way.
    override: compose(sized(28), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('edgeDarkening', 0),
      withWatercolorParam('pickup', 0),
      withWatercolorParam('pigmentLoad', 0.3),
      withWatercolorParam('flow', 0.5)),
    tiles: [0, 0.25, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      strokeColors: [{ r: 0.30, g: 0.15, b: 0.55, a: 1 }],
      targetLayerKind: 'material_raster' as const,
      mutate: withWatercolorParam('dilution', v),
    })),
  },
  {
    section: 'Wet-Pigment',
    name: 'deposit rate',
    stroke: 'straight',
    // Deposit rate scales pigmentLoad per stamp. High rate = brush
    // releases all its pigment at every stamp (saturated, heavy).
    // Low rate = dry-brush feel; pigment comes off sparsely and the
    // stroke reads as a pale wash even at nominal full load.
    override: compose(sized(28), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('edgeDarkening', 0),
      withWatercolorParam('pickup', 0),
      withWatercolorParam('pigmentLoad', 0.7),
      withWatercolorParam('flow', 0.6)),
    tiles: [0.1, 0.3, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      strokeColors: [{ r: 0.20, g: 0.45, b: 0.15, a: 1 }],
      targetLayerKind: 'material_raster' as const,
      mutate: withWatercolorParam('depositRate', v),
    })),
  },

  // ----- Wet-Paper (Phase 3) ------------------------------------------------
  // Paper texture is a property of the surface / document, not of the brush.
  // Phase 3 formalises a dedicated paper-texture registry and a renderer
  // capability gate around it; the visual scenarios below compare:
  //   * the same watercolor stroke with paperGrainStrength=0 vs different
  //     registered papers (paper id);
  //   * paperGrainStrength sweep on rough paper (grain strength);
  //   * paperScale frequency sweep (paper scale).
  // Brush textures and paper textures are different axes; see
  // `Wet-Brush-Texture × Wet-Paper` below for the side-by-side compose.
  {
    section: 'Wet-Paper',
    name: 'paper id',
    stroke: 'straight',
    override: compose(sized(36), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0.85),
      withWatercolorParam('pigmentLoad', 0.35),
      withWatercolorParam('edgeDarkening', 0)),
    tiles: [
      { label: 'no paper', strokeColors: [{ r: 0.12, g: 0.22, b: 0.55, a: 1 }], targetLayerKind: 'material_raster', mutate: withWatercolorParam('paperGrainStrength', 0) },
      { label: 'synthetic', strokeColors: [{ r: 0.12, g: 0.22, b: 0.55, a: 1 }], targetLayerKind: 'material_raster', mutate: withWatercolorParam('paperId', 'synthetic-smooth') },
      { label: 'hot-press', strokeColors: [{ r: 0.12, g: 0.22, b: 0.55, a: 1 }], targetLayerKind: 'material_raster', mutate: withWatercolorParam('paperId', 'hot-press-140') },
      { label: 'cold-press', strokeColors: [{ r: 0.12, g: 0.22, b: 0.55, a: 1 }], targetLayerKind: 'material_raster', mutate: withWatercolorParam('paperId', 'cold-press-140') },
      { label: 'rough-300', strokeColors: [{ r: 0.12, g: 0.22, b: 0.55, a: 1 }], targetLayerKind: 'material_raster', mutate: withWatercolorParam('paperId', 'rough-300') },
    ],
  },
  {
    section: 'Wet-Paper',
    name: 'grain strength',
    stroke: 'straight',
    override: compose(sized(36), asWatercolor('custom-rgb'),
      withWatercolorParam('pigmentLoad', 0.35),
      withWatercolorParam('paperId', 'rough-300'),
      // Finer paper tiles (paperScale > 1) so grain variation fits inside
      // the 36px-wide stroke body. At scale=1 the pattern is too coarse and
      // whole tiles might land inside or outside the stroke, washing the
      // strength sweep out.
      withWatercolorParam('paperScale', 2.5),
      withWatercolorParam('edgeDarkening', 0)),
    tiles: [0, 0.25, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      strokeColors: [{ r: 0.55, g: 0.25, b: 0.10, a: 1 }],
      targetLayerKind: 'material_raster' as const,
      mutate: withWatercolorParam('paperGrainStrength', v),
    })),
  },
  {
    section: 'Wet-Paper',
    name: 'paper scale',
    stroke: 'straight',
    override: compose(sized(36), asWatercolor('custom-rgb'),
      withWatercolorParam('pigmentLoad', 0.35),
      withWatercolorParam('paperId', 'cold-press-140'),
      withWatercolorParam('paperGrainStrength', 0.85),
      withWatercolorParam('edgeDarkening', 0)),
    tiles: [0.5, 1.0, 2.0, 3.0, 4.0].map(v => ({
      label: v.toFixed(2),
      strokeColors: [{ r: 0.12, g: 0.30, b: 0.60, a: 1 }],
      targetLayerKind: 'material_raster' as const,
      mutate: withWatercolorParam('paperScale', v),
    })),
  },

  // ----- Wet-Drying (Phase 3) ----------------------------------------------
  // Same stroke captured at increasing tick counts. Each tile draws once and
  // then the visual-tests panel pumps wet-sim ticks synchronously before
  // baking. Across the row the stroke should visibly soften / spread as
  // diffusion accumulates and wetness decays.
  {
    section: 'Wet-Drying',
    name: 'spread over time',
    stroke: 'straight',
    override: compose(sized(28), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('edgeDarkening', 0),
      withWatercolorParam('pigmentLoad', 0.5),
      withWatercolorParam('flow', 0.8),
      withWatercolorParam('wetness', 1.0),
      withWatercolorParam('bleed', 0.9),
      withWatercolorParam('capillaryRadius', 2.0),
      // Slow drying so the spread has time to develop across the tick
      // window — at default 0.3 the wetness drops below the diffusion
      // threshold (0.01 in the shader) within ~5 ticks, killing the
      // effect before it can build.
      withWatercolorParam('dryingRate', 0.05)),
    // Tick budget capped at 75 (was 120). Past ~75 ticks the diffusion
    // has already smoothed the stroke far past its initial silhouette —
    // going to 120 doubled the render cost for a subtle increment in
    // spread. The [0, 8, 24, 45, 75] progression still covers the full
    // "sharp → blurry" arc.
    tiles: [0, 8, 24, 45, 75].map(t => ({
      label: `${t} ticks`,
      strokeColors: [{ r: 0.55, g: 0.20, b: 0.10, a: 1 }],
      targetLayerKind: 'material_raster' as const,
      mutate: d => d,
      tickCount: t,
    })),
  },
  {
    section: 'Wet-Drying',
    name: 'drying rate',
    stroke: 'straight',
    // Same stroke, same tick budget, different drying-rate param.
    // Faster drying → less diffusion time before wetness hits quiescence
    // so the stroke stays sharper. Slower drying → more spread. Isolates
    // dryingRate as a physical knob separate from the time-series view
    // ('spread over time' holds drying fixed and varies ticks).
    override: compose(sized(28), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('edgeDarkening', 0),
      withWatercolorParam('pigmentLoad', 0.5),
      withWatercolorParam('flow', 0.8),
      withWatercolorParam('wetness', 1.0),
      withWatercolorParam('bleed', 0.9),
      withWatercolorParam('capillaryRadius', 2.0),
      withWatercolorParam('pickup', 0)),
    tiles: [1.0, 0.5, 0.25, 0.1, 0.02].map(v => ({
      label: `dry ${v.toFixed(2)}`,
      strokeColors: [{ r: 0.60, g: 0.30, b: 0.15, a: 1 }],
      targetLayerKind: 'material_raster' as const,
      mutate: withWatercolorParam('dryingRate', v),
      tickCount: 30,
    })),
  },
  {
    section: 'Wet-Drying',
    name: 'wetness',
    stroke: 'straight',
    // Wetness seeds the G channel of wetMap which gates the diffusion
    // pass (wetness < 0.01 → no diffusion). Sweep isolates how much
    // moisture the stroke lays down — dry brushes stay sharp even with
    // slow drying; fully wet brushes spread heavily even with medium
    // drying. Flow seeds the water channel (R); wetness seeds paper
    // moisture (G) — different physical knobs.
    override: compose(sized(28), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('edgeDarkening', 0),
      withWatercolorParam('pigmentLoad', 0.5),
      withWatercolorParam('flow', 0.8),
      withWatercolorParam('bleed', 0.85),
      withWatercolorParam('capillaryRadius', 2.0),
      withWatercolorParam('dryingRate', 0.1),
      withWatercolorParam('pickup', 0)),
    tiles: [0.1, 0.3, 0.6, 0.85, 1.0].map(v => ({
      label: v.toFixed(2),
      strokeColors: [{ r: 0.45, g: 0.15, b: 0.55, a: 1 }],
      targetLayerKind: 'material_raster' as const,
      mutate: withWatercolorParam('wetness', v),
      tickCount: 30,
    })),
  },
  {
    section: 'Wet-Drying',
    name: 'capillary radius',
    stroke: 'straight',
    // Capillary radius = diffusion kernel offset in texels. Controls
    // how far each Jacobi iteration reaches when smoothing pigment.
    // Small radius = tight, fine-grained spread; large radius = broad,
    // blurry spread that dilutes the stroke faster for the same tick
    // count. Isolated from bleed (which controls mix rate per iter).
    override: compose(sized(28), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('edgeDarkening', 0),
      withWatercolorParam('pigmentLoad', 0.5),
      withWatercolorParam('flow', 0.8),
      withWatercolorParam('wetness', 1.0),
      withWatercolorParam('bleed', 0.6),
      withWatercolorParam('dryingRate', 0.05),
      withWatercolorParam('pickup', 0)),
    tiles: [0.5, 1.0, 2.0, 3.5, 5.0].map(v => ({
      label: v.toFixed(1),
      strokeColors: [{ r: 0.15, g: 0.55, b: 0.55, a: 1 }],
      targetLayerKind: 'material_raster' as const,
      mutate: withWatercolorParam('capillaryRadius', v),
      tickCount: 25,
    })),
  },

  // ----- Wet-Flow (Phase 3 follow-ups) --------------------------------------
  // Exercises the capillary + advect loop. A stroke lands, then the tile
  // ticks the wet simulation for long enough to let velocity build from
  // paper-height gradient (capillary) and wetness gradient (backrun), and
  // let advect displace pigment along that field. Paper type and backrun
  // strength are the two swept axes.
  {
    section: 'Wet-Flow',
    name: 'capillary × paper',
    stroke: 'straight',
    override: compose(sized(32), asWatercolor('custom-rgb'),
      withWatercolorParam('edgeDarkening', 0),
      withWatercolorParam('pigmentLoad', 0.55),
      withWatercolorParam('flow', 0.8),
      withWatercolorParam('wetness', 1.0),
      withWatercolorParam('bleed', 0.85),
      withWatercolorParam('capillaryRadius', 2.0),
      // Slow drying so advect has ≥40 ticks of flow before wetness
      // drops below the diffusion/capillary gate.
      withWatercolorParam('dryingRate', 0.08),
      withWatercolorParam('backrunStrength', 0),
      withWatercolorParam('paperGrainStrength', 0.9),
      withWatercolorParam('paperScale', 1.5)),
    tiles: [
      { label: 'no paper', strokeColors: [{ r: 0.30, g: 0.20, b: 0.65, a: 1 }], targetLayerKind: 'material_raster', mutate: withWatercolorParam('paperGrainStrength', 0), tickCount: 30 },
      { label: 'synthetic', strokeColors: [{ r: 0.30, g: 0.20, b: 0.65, a: 1 }], targetLayerKind: 'material_raster', mutate: withWatercolorParam('paperId', 'synthetic-smooth'), tickCount: 30 },
      { label: 'hot-press', strokeColors: [{ r: 0.30, g: 0.20, b: 0.65, a: 1 }], targetLayerKind: 'material_raster', mutate: withWatercolorParam('paperId', 'hot-press-140'), tickCount: 30 },
      { label: 'cold-press', strokeColors: [{ r: 0.30, g: 0.20, b: 0.65, a: 1 }], targetLayerKind: 'material_raster', mutate: withWatercolorParam('paperId', 'cold-press-140'), tickCount: 30 },
      { label: 'rough-300', strokeColors: [{ r: 0.30, g: 0.20, b: 0.65, a: 1 }], targetLayerKind: 'material_raster', mutate: withWatercolorParam('paperId', 'rough-300'), tickCount: 30 },
    ],
  },
  {
    section: 'Wet-Flow',
    name: 'backrun strength',
    stroke: 'straight',
    // Same straight wet stroke, varying backrun only. At 0 the stroke
    // spreads outward via diffusion + capillary. At higher values, the
    // drying gradient at the silhouette produces inward velocity, pulling
    // pigment toward the still-wet centre — the characteristic
    // cauliflower / bloom forms with darker concentrated interior and
    // lighter rim.
    override: compose(sized(34), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('edgeDarkening', 0),
      withWatercolorParam('pigmentLoad', 0.5),
      withWatercolorParam('flow', 0.85),
      withWatercolorParam('wetness', 1.0),
      withWatercolorParam('bleed', 0.5),
      withWatercolorParam('dryingRate', 0.1),
      withWatercolorParam('capillaryRadius', 2.0)),
    tiles: [0, 0.25, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      strokeColors: [{ r: 0.65, g: 0.25, b: 0.15, a: 1 }],
      targetLayerKind: 'material_raster' as const,
      mutate: withWatercolorParam('backrunStrength', v),
      tickCount: 35,
    })),
  },

  // ----- Wet-Layering -------------------------------------------------------
  // K-M verification over a dry substrate. The first stroke bakes into the
  // layer RGBA8; the second wet stroke's K-M compositor reads that baked
  // pigment as its substrate and the result is the two layers composed
  // through K-M substrate equations. Shows classical watercolor "glazing"
  // — thin transparent washes layered over dried color, producing mixed
  // hues via subtractive-optics, NOT via alpha blending.
  {
    section: 'Wet-Layering',
    name: 'wet-on-dry glaze',
    stroke: 'straight',
    // Five staged comparisons rather than a parameter sweep. The
    // previous version swept pigmentLoad on both strokes, so at low
    // load the yellow underlay never got thick enough to bake as a
    // visible substrate — every tile collapsed to "thin blue on
    // nothing". Staged tiles isolate each case:
    //
    //   1. Y only             — baked yellow alone (what the glaze
    //                           will be layered over)
    //   2. B only             — blue alone at matching load
    //   3. Y baked + B wet    — K-M glaze: blue wet stroke reads the
    //                           dry yellow RGBA8 as substrate; K-M
    //                           composite mixes them through the
    //                           substrate equation → green.
    //   4. Y + B wet-on-wet   — both strokes wet together; K-M
    //                           accumulates both K fields in pigmentA
    //                           → also green (but formed differently).
    //   5. Y + B alpha ref    — paint_raster classic blend of the two
    //                           strokes. Reads as muddy blue. Proves
    //                           K-M is doing work in tiles 3–4.
    override: compose(sized(34), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('edgeDarkening', 0),
      withWatercolorParam('pickup', 0),
      withWatercolorParam('rewetting', 0),
      withWatercolorParam('pigmentLoad', 0.55),
      withWatercolorParam('flow', 0.7),
      withWatercolorParam('dryingRate', 1.0)),
    tiles: [
      {
        label: 'Y only',
        strokeColors: [{ r: 0.92, g: 0.78, b: 0.15, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
      },
      {
        label: 'B only',
        strokeColors: [{ r: 0.15, g: 0.30, b: 0.70, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
      },
      {
        label: 'Y dry + B glaze',
        strokeColors: [
          { r: 0.92, g: 0.78, b: 0.15, a: 1 },
          { r: 0.15, g: 0.30, b: 0.70, a: 1 },
        ],
        targetLayerKind: 'material_raster',
        bakeBetweenColors: true,
        mutate: d => d,
      },
      {
        label: 'Y+B wet-on-wet',
        strokeColors: [
          { r: 0.92, g: 0.78, b: 0.15, a: 1 },
          { r: 0.15, g: 0.30, b: 0.70, a: 1 },
        ],
        targetLayerKind: 'material_raster',
        mutate: d => d,
      },
      {
        label: 'Y+B alpha ref',
        strokeColors: [
          { r: 0.92, g: 0.78, b: 0.15, a: 1 },
          { r: 0.15, g: 0.30, b: 0.70, a: 1 },
        ],
        targetLayerKind: 'paint_raster',
        mutate: d => d,
      },
    ],
  },
  {
    section: 'Wet-Layering',
    name: 'three-way K-M',
    stroke: 'straight',
    // Rigorous K-M 3-primary mix. Each tile overlays up to 3 colors
    // wet-on-wet (no bake between) so pigmentA accumulates K from
    // all three. Tests whether the K-M compositor correctly handles
    // multi-pigment averaging — not just pairs. Final tile adds a
    // bright white pigment (titanium-like) to the 3-way mix which
    // should LIGHTEN the color overall (high S, low K) — opposite of
    // alpha blending toward white.
    override: compose(sized(34), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('edgeDarkening', 0),
      withWatercolorParam('pickup', 0),
      withWatercolorParam('pigmentLoad', 0.45),
      withWatercolorParam('flow', 0.6)),
    tiles: [
      {
        label: 'Y only',
        strokeColors: [{ r: 0.90, g: 0.78, b: 0.12, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
      },
      {
        label: 'Y+B (green)',
        strokeColors: [
          { r: 0.90, g: 0.78, b: 0.12, a: 1 },
          { r: 0.15, g: 0.30, b: 0.70, a: 1 },
        ],
        targetLayerKind: 'material_raster',
        mutate: d => d,
      },
      {
        label: 'Y+B+R (tertiary)',
        strokeColors: [
          { r: 0.90, g: 0.78, b: 0.12, a: 1 },
          { r: 0.15, g: 0.30, b: 0.70, a: 1 },
          { r: 0.75, g: 0.20, b: 0.15, a: 1 },
        ],
        targetLayerKind: 'material_raster',
        mutate: d => d,
      },
      {
        label: 'Y+B+W (light green)',
        strokeColors: [
          { r: 0.90, g: 0.78, b: 0.12, a: 1 },
          { r: 0.15, g: 0.30, b: 0.70, a: 1 },
          { r: 0.96, g: 0.96, b: 0.96, a: 1 },
        ],
        targetLayerKind: 'material_raster',
        mutate: d => d,
      },
      {
        label: 'R+R+R (deepening)',
        // Same pigment stacked. K-M should deepen, not change hue.
        strokeColors: [
          { r: 0.75, g: 0.20, b: 0.15, a: 1 },
          { r: 0.75, g: 0.20, b: 0.15, a: 1 },
          { r: 0.75, g: 0.20, b: 0.15, a: 1 },
        ],
        targetLayerKind: 'material_raster',
        mutate: d => d,
      },
    ],
  },

  // ----- Wet-Interactions (Phase 4) -----------------------------------------
  // Each tile draws two overlapping strokes. The second stroke samples the
  // first via the deposit shader's pickup path (pigmentA snapshot) or
  // rewetting path (dry substrate after a bake-between). Sweeping pickup /
  // staining / rewetting shows the brush "absorbing" the underlay colour
  // or lifting dry pigment back into the wet simulation.
  {
    section: 'Wet-Interactions',
    name: 'pickup',
    stroke: 'straight',
    override: compose(sized(30), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('edgeDarkening', 0),
      // Staining off so pickup param is the only thing resisting
      // absorption. Pigment load moderate so the second stroke's
      // effective K shows clearly against the yellow underlay.
      withWatercolorParam('pigmentStaining', 0),
      withWatercolorParam('pigmentLoad', 0.5),
      withWatercolorParam('flow', 0.6)),
    tiles: [0, 0.25, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      // Yellow underlay stroke then blue over. As pickup rises, the
      // blue stroke samples the yellow pigmentA at each stamp and its
      // deposited K drifts toward yellow → the "blue" stroke reads
      // progressively yellower / greener / muddier.
      strokeColors: [
        { r: 0.92, g: 0.78, b: 0.15, a: 1 },
        { r: 0.15, g: 0.30, b: 0.70, a: 1 },
      ],
      targetLayerKind: 'material_raster' as const,
      mutate: withWatercolorParam('pickup', v),
    })),
  },
  {
    section: 'Wet-Interactions',
    name: 'staining',
    stroke: 'straight',
    // Pickup fixed high so the second stroke would fully absorb the
    // first — the staining sweep shows how much the underlay RESISTS
    // being picked up. Low staining = cobalt, brush lifts it; high
    // staining = phthalo, brush slides over without picking up.
    override: compose(sized(30), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('edgeDarkening', 0),
      withWatercolorParam('pickup', 0.9),
      withWatercolorParam('pigmentLoad', 0.5),
      withWatercolorParam('flow', 0.6)),
    tiles: [0, 0.25, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      strokeColors: [
        { r: 0.55, g: 0.20, b: 0.15, a: 1 },
        { r: 0.15, g: 0.35, b: 0.70, a: 1 },
      ],
      targetLayerKind: 'material_raster' as const,
      mutate: withWatercolorParam('pigmentStaining', v),
    })),
  },
  {
    section: 'Wet-Interactions',
    name: 'rewetting',
    stroke: 'straight',
    // Stroke 0 dries into the layer (bake-between), stroke 1 passes
    // over with rewetting. At 0 the wet brush ignores dry pigment; at
    // 1 it lifts the dried substrate's K back into the wet deposit so
    // the second stroke looks like a softened version of the first.
    override: compose(sized(30), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('edgeDarkening', 0),
      withWatercolorParam('pickup', 0),
      withWatercolorParam('pigmentStaining', 0),
      withWatercolorParam('pigmentLoad', 0.4),
      withWatercolorParam('flow', 0.55)),
    tiles: [0, 0.25, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      // Orange underlay (dried), then very pale blue top-stroke.
      // With rewetting, the pale blue drifts toward orange — the
      // brush is "dragging" the dried pigment upward into its wet bed.
      strokeColors: [
        { r: 0.85, g: 0.45, b: 0.10, a: 1 },
        { r: 0.55, g: 0.70, b: 0.85, a: 1 },
      ],
      targetLayerKind: 'material_raster' as const,
      bakeBetweenColors: true,
      mutate: withWatercolorParam('rewetting', v),
    })),
  },

  // ----- Wet-Edge (Phase 2) -------------------------------------------------
  {
    section: 'Wet-Edge',
    name: 'edge darkening',
    stroke: 'straight',
    // Edge darkening multiplies K at the silhouette. To make the rim
    // visible against the interior, the interior K-M output must NOT
    // be at R_inf — otherwise the boosted edge K converges to the same
    // dark color and the rim disappears. Moderate load keeps interior
    // in the partial-saturation regime; the new outA exp(-mass·0.7)
    // curve plus K-M math leaves room for the edge boost to land
    // visibly darker. Bigger stamp size widens the rim so a few pixels
    // of darker edge read against the rounded silhouette.
    override: compose(sized(46), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('pigmentLoad', 0.3),
      withWatercolorParam('flow', 0.5)),
    // The edgeDarkening param is consumed only by the wet-evaporate
    // shader, which runs one pass per simulation tick. Without a
    // non-zero tickCount the evaporate shader never fires and the
    // param has no path to the baked output — sweeping 0→1 would
    // produce byte-identical tiles regardless of how the rest of the
    // pipeline is wired. 40 ticks at dryingRate=0.3 (default) gives
    // the boundary-layer decay enough rounds to differentiate edge
    // from interior wetness before the rim saturates.
    tiles: [0, 0.25, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      strokeColors: [{ r: 0.30, g: 0.45, b: 0.75, a: 1 }],
      targetLayerKind: 'material_raster' as const,
      mutate: withWatercolorParam('edgeDarkening', v),
      tickCount: 40,
    })),
  },
  {
    section: 'Wet-Edge',
    name: 'edge × paper',
    stroke: 'straight',
    override: compose(sized(36), asWatercolor('custom-rgb'),
      withWatercolorParam('pigmentLoad', 0.45),
      withWatercolorParam('paperGrainStrength', 0.6),
      withWatercolorParam('paperId', 'cold-press-140')),
    tiles: [
      { label: 'edge 0 · no paper', strokeColors: [{ r: 0.25, g: 0.35, b: 0.65, a: 1 }], targetLayerKind: 'material_raster', mutate: compose(withWatercolorParam('edgeDarkening', 0), withWatercolorParam('paperGrainStrength', 0)) },
      { label: 'edge 0 · paper', strokeColors: [{ r: 0.25, g: 0.35, b: 0.65, a: 1 }], targetLayerKind: 'material_raster', mutate: withWatercolorParam('edgeDarkening', 0) },
      { label: 'edge 0.5 · no paper', strokeColors: [{ r: 0.25, g: 0.35, b: 0.65, a: 1 }], targetLayerKind: 'material_raster', mutate: compose(withWatercolorParam('edgeDarkening', 0.5), withWatercolorParam('paperGrainStrength', 0)) },
      { label: 'edge 0.5 · paper', strokeColors: [{ r: 0.25, g: 0.35, b: 0.65, a: 1 }], targetLayerKind: 'material_raster', mutate: withWatercolorParam('edgeDarkening', 0.5) },
      { label: 'edge 1.0 · paper', strokeColors: [{ r: 0.25, g: 0.35, b: 0.65, a: 1 }], targetLayerKind: 'material_raster', mutate: withWatercolorParam('edgeDarkening', 1.0) },
    ],
  },

  // ----- Wet-Reference (Phase 6 parity swatches) ----------------------------
  // Five canonical Fresco-parity signatures, one per tile. These aren't
  // parameter sweeps — each tile is a complete watercolor behaviour tuned
  // against the plan's golden swatch list (Curtis 1997 supplementary plates).
  // If any of these regress, watercolor authenticity is broken regardless
  // of what the numerical diffs say.
  //
  // Reference documentation: docs/watercolor-parity.md describes expected
  // appearance per tile.
  {
    section: 'Wet-Reference',
    name: 'parity swatches',
    stroke: 'straight',
    // Big stamp — these are demonstration swatches, so the reader can see
    // texture + edge + mass behaviour without squinting.
    override: compose(sized(50), asWatercolor('custom-rgb')),
    tiles: [
      // 1. Granulating wash — ultramarine on rough paper with high grain
      //    strength. The "sedimenting pigment settling into paper troughs"
      //    Fresco signature comes from the pigment preset itself
      //    (PigmentPreset.granulation) plus paperGrainStrength. Reads as
      //    uneven / speckled interior, not a flat wash. Phase 3 will add a
      //    user-space granulation slider on top of this baseline.
      {
        label: 'granulating wash',
        strokeColors: [{ r: 0.15, g: 0.22, b: 0.58, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: compose(
          asWatercolor('ultramarine'),
          withWatercolorParam('pigmentLoad', 0.7),
          withWatercolorParam('pigmentDensity', 1.3),
          withWatercolorParam('flow', 0.75),
          withWatercolorParam('paperId', 'rough-300'),
          withWatercolorParam('paperScale', 2.5),
          withWatercolorParam('paperGrainStrength', 0.95),
          withWatercolorParam('edgeDarkening', 0.35),
          withWatercolorParam('pickup', 0),
        ),
        tickCount: 25,
      },
      // 2. Soft bloom — wet pigment with high backrunStrength and slow
      //    drying. The capillary pass pushes water back into drying areas
      //    creating the "cauliflower" cloud. Pale second stroke adds fresh
      //    water near the stroke tail, bloom spreads outward as sim ticks.
      {
        label: 'soft bloom',
        strokeColors: [
          { r: 0.55, g: 0.25, b: 0.12, a: 1 },
          { r: 0.90, g: 0.90, b: 0.95, a: 1 },
        ],
        targetLayerKind: 'material_raster',
        mutate: compose(
          withWatercolorParam('flow', 0.95),
          withWatercolorParam('wetness', 1.0),
          withWatercolorParam('pigmentLoad', 0.5),
          withWatercolorParam('bleed', 0.9),
          withWatercolorParam('backrunStrength', 1.0),
          withWatercolorParam('capillaryRadius', 2.8),
          withWatercolorParam('dryingRate', 0.15),
          withWatercolorParam('paperGrainStrength', 0.2),
          withWatercolorParam('edgeDarkening', 0.5),
          withWatercolorParam('pickup', 0.1),
        ),
        // 30 ticks at the 2.8 capillary radius produces a visible bloom
        // without blowing the per-tile render budget. The interactive
        // visual-tests panel was sitting at 60 here and contributed the
        // largest single sync chunk in the grid (~300 shader passes) —
        // cutting it in half roughly halves the worst-case wait while
        // still letting the cauliflower form fully.
        tickCount: 30,
      },
      // 3. Hard-edge wet-on-dry — dry substrate then a low-wetness /
      //    low-flow stroke on top. No bleed, no backrun, edgeDarkening on
      //    so the stroke silhouette reads sharply against the dried wash.
      //    Canonical Fresco "detail work on top of laid wash".
      {
        label: 'wet-on-dry edge',
        strokeColors: [
          { r: 0.78, g: 0.82, b: 0.90, a: 1 },
          { r: 0.25, g: 0.15, b: 0.55, a: 1 },
        ],
        targetLayerKind: 'material_raster',
        bakeBetweenColors: true,
        mutate: compose(
          withWatercolorParam('flow', 0.4),
          withWatercolorParam('wetness', 0.35),
          withWatercolorParam('pigmentLoad', 0.6),
          withWatercolorParam('bleed', 0.2),
          withWatercolorParam('capillaryRadius', 0.6),
          withWatercolorParam('dryingRate', 0.8),
          withWatercolorParam('paperGrainStrength', 0.1),
          withWatercolorParam('edgeDarkening', 0.75),
          withWatercolorParam('pickup', 0),
          withWatercolorParam('rewetting', 0),
        ),
      },
      // 4. Glazed layer — yellow baked into the layer, then a thin blue
      //    glaze over it. The K-M compositor reads the dry RGBA8 substrate
      //    and multiplies the fresh pigment through it → green, not the
      //    muddy brown you'd get from alpha blending. This is the single
      //    strongest "K-M is running" tell.
      {
        label: 'glazed layer',
        strokeColors: [
          { r: 0.93, g: 0.76, b: 0.18, a: 1 },
          { r: 0.20, g: 0.35, b: 0.72, a: 1 },
        ],
        targetLayerKind: 'material_raster',
        bakeBetweenColors: true,
        mutate: compose(
          withWatercolorParam('pigmentLoad', 0.45),
          withWatercolorParam('pigmentDensity', 1.1),
          withWatercolorParam('paperGrainStrength', 0),
          withWatercolorParam('edgeDarkening', 0),
          withWatercolorParam('pickup', 0),
          withWatercolorParam('rewetting', 0),
          withWatercolorParam('flow', 0.6),
        ),
      },
      // 5. Lift-off — dried burnt-sienna (low staining), then a high-flow
      //    rewetting pass with low pigmentLoad and high pickup. The wet
      //    brush drags dried pigment back into the wet sim, lightening
      //    the original stroke. Phthalo-based equivalent stays put
      //    (demonstrated by Wet-Interactions/staining).
      {
        label: 'lift-off',
        strokeColors: [
          { r: 0.58, g: 0.30, b: 0.12, a: 1 },
          { r: 0.85, g: 0.88, b: 0.92, a: 1 },
        ],
        targetLayerKind: 'material_raster',
        bakeBetweenColors: true,
        mutate: compose(
          withWatercolorParam('flow', 0.9),
          withWatercolorParam('wetness', 1.0),
          withWatercolorParam('pigmentLoad', 0.15),
          withWatercolorParam('bleed', 0.5),
          withWatercolorParam('rewetting', 1.0),
          withWatercolorParam('pigmentStaining', 0),
          withWatercolorParam('edgeDarkening', 0),
          withWatercolorParam('paperGrainStrength', 0),
          withWatercolorParam('pickup', 0.85),
          withWatercolorParam('depositRate', 0.2),
        ),
      },
    ],
  },

  // ----- Wet-Debug (Phase 1 instrumentation) --------------------------------
  // Diagnostic rows that replace the K-M composite output with a false-color
  // view of the simulation's internal textures. The point is to make the
  // specific regressions the watercolor polish is targeting visible and
  // capturable:
  //   1. `center-pooling` — see whether mass is stuck in the interior vs.
  //      carried outward by the capillary/backrun pair.
  //   2. `edge-darkening` — see what `edgeDarkening` is actually doing
  //      (currently: a subtle dry-rate bias, not a rim deposition).
  //   3. `phantom boundary` — see wet regions that persist after pigment
  //      mass has already dissipated, producing a sim mask that no longer
  //      matches the visible silhouette.
  //
  // Each tile's first slot is the normal K-M bake for context; the rest use
  // `debugWetView` to swap the bake for a diagnostic channel.
  {
    section: 'Wet-Debug',
    name: 'center-pooling diagnostic',
    stroke: 'straight',
    // Match the soft-bloom scenario from Wet-Reference but with milder
    // backrun so pooling is easier to read at 50px.
    override: compose(sized(50), asWatercolor('custom-rgb'),
      withWatercolorParam('flow', 0.9),
      withWatercolorParam('wetness', 1.0),
      withWatercolorParam('pigmentLoad', 0.5),
      withWatercolorParam('bleed', 0.8),
      withWatercolorParam('backrunStrength', 0.8),
      withWatercolorParam('capillaryRadius', 2.5),
      withWatercolorParam('dryingRate', 0.2),
      withWatercolorParam('paperGrainStrength', 0.2),
      withWatercolorParam('edgeDarkening', 0.5),
      withWatercolorParam('pickup', 0.1)),
    tiles: [
      {
        label: 'normal (K-M)',
        strokeColors: [{ r: 0.55, g: 0.25, b: 0.12, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
        tickCount: 18,
      },
      {
        label: 'wetness map',
        strokeColors: [{ r: 0.55, g: 0.25, b: 0.12, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
        tickCount: 18,
        debugWetView: 'wetness',
      },
      {
        label: 'pigment mass',
        strokeColors: [{ r: 0.55, g: 0.25, b: 0.12, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
        tickCount: 18,
        debugWetView: 'mass',
      },
      {
        label: 'mask-mismatch',
        strokeColors: [{ r: 0.55, g: 0.25, b: 0.12, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
        tickCount: 18,
        debugWetView: 'mask-mismatch',
      },
      {
        label: 'velocity',
        strokeColors: [{ r: 0.55, g: 0.25, b: 0.12, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
        tickCount: 18,
        debugWetView: 'velocity',
      },
    ],
  },
  {
    section: 'Wet-Debug',
    name: 'edge-darkening diagnostic',
    stroke: 'straight',
    // Drying stroke with strong edgeDarkening so the current
    // evaporate-side edge factor is at its most expressive; the visual
    // test then shows how indirect that path is (the factor lives in
    // the wetMap gradient, not in the visible pigment silhouette).
    override: compose(sized(46), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('pigmentLoad', 0.3),
      withWatercolorParam('flow', 0.5),
      withWatercolorParam('wetness', 0.9),
      withWatercolorParam('bleed', 0.4),
      withWatercolorParam('dryingRate', 0.35),
      withWatercolorParam('edgeDarkening', 1.0),
      withWatercolorParam('pickup', 0)),
    tiles: [
      {
        label: 'normal (K-M)',
        strokeColors: [{ r: 0.30, g: 0.45, b: 0.75, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
        tickCount: 22,
      },
      {
        label: 'wetness @ 22t',
        strokeColors: [{ r: 0.30, g: 0.45, b: 0.75, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
        tickCount: 22,
        debugWetView: 'wetness',
      },
      {
        label: 'edge factor',
        strokeColors: [{ r: 0.30, g: 0.45, b: 0.75, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
        tickCount: 22,
        debugWetView: 'edge-factor',
      },
      {
        label: 'pigment mass',
        strokeColors: [{ r: 0.30, g: 0.45, b: 0.75, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
        tickCount: 22,
        debugWetView: 'mass',
      },
      {
        label: 'mask-mismatch',
        strokeColors: [{ r: 0.30, g: 0.45, b: 0.75, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
        tickCount: 22,
        debugWetView: 'mask-mismatch',
      },
    ],
  },
  {
    section: 'Wet-Debug',
    name: 'phantom boundary diagnostic',
    stroke: 'straight',
    // Slow drying + moderate bleed so the wetMap lingers after the
    // pigment footprint has dispersed, which is the geometry that
    // produces the phantom-boundary artifact the polish plan targets.
    override: compose(sized(44), asWatercolor('custom-rgb'),
      withWatercolorParam('paperGrainStrength', 0),
      withWatercolorParam('pigmentLoad', 0.35),
      withWatercolorParam('flow', 0.7),
      withWatercolorParam('wetness', 0.95),
      withWatercolorParam('bleed', 0.7),
      withWatercolorParam('dryingRate', 0.12),
      withWatercolorParam('edgeDarkening', 0.3),
      withWatercolorParam('pickup', 0)),
    tiles: [
      {
        label: 'normal @ 25t',
        strokeColors: [{ r: 0.45, g: 0.20, b: 0.60, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
        tickCount: 25,
      },
      {
        label: 'mismatch @ 10t',
        strokeColors: [{ r: 0.45, g: 0.20, b: 0.60, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
        tickCount: 10,
        debugWetView: 'mask-mismatch',
      },
      {
        label: 'mismatch @ 25t',
        strokeColors: [{ r: 0.45, g: 0.20, b: 0.60, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
        tickCount: 25,
        debugWetView: 'mask-mismatch',
      },
      {
        label: 'mismatch @ 45t',
        strokeColors: [{ r: 0.45, g: 0.20, b: 0.60, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
        tickCount: 45,
        debugWetView: 'mask-mismatch',
      },
      {
        label: 'wetness @ 45t',
        strokeColors: [{ r: 0.45, g: 0.20, b: 0.60, a: 1 }],
        targetLayerKind: 'material_raster',
        mutate: d => d,
        tickCount: 45,
        debugWetView: 'wetness',
      },
    ],
  },

  // ----- Stamp --------------------------------------------------------------
  // Size: one centered stamp per tile so the difference reads as "tiny dot →
  // fills the cell" rather than a thin line's thickness changing subtly.
  {
    section: 'Stamp',
    name: 'size',
    stroke: 'single-stamp',
    tiles: [4, 12, 24, 48, 80].map(v => ({
      label: `${v}px`,
      mutate: d => ({ ...d, stamp: { ...d.stamp, size: v } }),
    })),
  },
  // Opacity: one fixed-size stamp at varying opacity — compares the stamp
  // alpha directly without stroke-overlap muddying the comparison.
  {
    section: 'Stamp',
    name: 'opacity',
    stroke: 'single-stamp',
    override: sized(60),
    tiles: [0.1, 0.3, 0.5, 0.75, 1.0].map(v => ({
      label: `${Math.round(v * 100)}%`,
      mutate: d => ({ ...d, stamp: { ...d.stamp, opacity: v } }),
    })),
  },

  // ----- Path ---------------------------------------------------------------
  // Spacing: a straight line with size boosted so gaps between stamps are
  // legible (at size=6 a 0.4 spacing is ~2.4px — visually the same as 0.04).
  {
    section: 'Path',
    name: 'spacing.base',
    stroke: 'straight',
    override: sized(22),
    // Wider spread — previous low end (0.04, 0.08) produced identical solid
    // ribbons; pushing the top end to 0.55 surfaces the "dotted line" regime.
    tiles: [0.03, 0.12, 0.25, 0.42, 0.65].map(v => ({
      label: v.toFixed(2),
      mutate: d => ({
        ...d,
        path: { ...d.path, spacing: { ...d.path.spacing, base: v } },
      }),
    })),
  },
  {
    section: 'Path',
    name: 'spacing.minDistance',
    stroke: 'straight',
    override: sized(22),
    // Previous values (0..5px) never exceeded the stamp radius, so every tile
    // rendered as a solid ribbon. Stepping to ≥ stamp diameter reveals the
    // "minimum separation" behaviour visually.
    tiles: [0, 6, 16, 32, 64].map(v => ({
      label: `${v.toFixed(0)}px`,
      mutate: d => ({
        ...d,
        path: { ...d.path, spacing: { ...d.path.spacing, minDistance: v } },
      }),
    })),
  },
  // Smoothing: longer-wavelength jagged input (see StrokePattern 'jagged')
  // plus a stronger override amount makes smoothing modes visibly differ.
  {
    section: 'Path',
    name: 'smoothing.mode',
    stroke: 'jagged',
    // Force a high amount so ema/catmull/bezier/hybrid actually round the
    // corners — the default ~0.45 was too gentle for the corners to differ.
    override: compose(sized(10), d => ({
      ...d,
      path: { ...d.path, smoothing: { ...d.path.smoothing, amount: 0.85 } },
    })),
    tiles: (['none', 'ema', 'catmull', 'bezier', 'hybrid'] as const).map(v => ({
      label: v,
      mutate: (d: BrushDefinition) => ({
        ...d,
        path: {
          ...d.path,
          smoothing: { ...d.path.smoothing, mode: v as BrushSmoothingMode },
        },
      }),
    })),
  },
  {
    section: 'Path',
    name: 'smoothing.amount',
    stroke: 'jagged',
    // Force EMA so amount actually has an effect; 'none' ignores amount.
    override: compose(sized(10), d => ({
      ...d,
      path: { ...d.path, smoothing: { ...d.path.smoothing, mode: 'ema' as BrushSmoothingMode } },
    })),
    // Pushed values up the curve — EMA's effect is sub-linear, so 0.25 looked
    // nearly identical to 0.0; the dramatic flattening only kicks in past ~0.85.
    tiles: [0, 0.4, 0.65, 0.85, 0.97].map(v => ({
      label: v.toFixed(2),
      mutate: d => ({
        ...d,
        path: {
          ...d.path,
          smoothing: { ...d.path.smoothing, amount: v },
        },
      }),
    })),
  },

  // ----- Shape --------------------------------------------------------------
  // Kind: one big stamp per tile covering each built-in silhouette. Hardness
  // fixed at 0.85 so the differences are about shape, not edge softness.
  // 'custom' uses the baked-in star asset registered by initIfNeeded.
  {
    section: 'Shape',
    name: 'kind',
    stroke: 'single-stamp',
    override: compose(sized(70), hardness(0.85)),
    tiles: [
      {
        label: 'soft-circle',
        mutate: (d: BrushDefinition) => ({ ...d, shape: { ...d.shape, kind: 'soft-circle' } }),
      },
      {
        label: 'circle',
        mutate: (d: BrushDefinition) => ({ ...d, shape: { ...d.shape, kind: 'circle' } }),
      },
      {
        label: 'rectangle',
        mutate: (d: BrushDefinition) => ({ ...d, shape: { ...d.shape, kind: 'rectangle' } }),
      },
      {
        label: 'ring',
        mutate: (d: BrushDefinition) => ({ ...d, shape: { ...d.shape, kind: 'ring' } }),
      },
      {
        label: 'custom (star)',
        mutate: (d: BrushDefinition) => ({
          ...d,
          shape: { ...d.shape, kind: 'custom', assetRef: 'demo-star' },
        }),
      },
    ],
  },
  // Hardness: big single stamp so the falloff gradient is readable from the
  // soft edge of a 0-hardness stamp to the crisp disk of 1.0.
  {
    section: 'Shape',
    name: 'hardness',
    stroke: 'single-stamp',
    override: sized(70),
    tiles: [0, 0.25, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      mutate: d => ({ ...d, shape: { ...d.shape, hardness: v } }),
    })),
  },
  // Aspect: single stamp with varying horizontal squish — stamp shader
  // applies aspectRatio via a per-instance attribute, squishing the quad's
  // y before rotation.
  {
    section: 'Shape',
    name: 'aspectRatio',
    stroke: 'single-stamp',
    override: compose(sized(70), hardness(0.9)),
    tiles: [0.2, 0.4, 0.6, 0.8, 1.0].map(v => ({
      label: `${Math.round(v * 100)}%`,
      mutate: d => ({ ...d, shape: { ...d.shape, aspectRatio: v } }),
    })),
  },
  // Rotation: row override forces aspectRatio=0.35 so the shape is elliptical
  // and rotation has something to tilt.
  {
    section: 'Shape',
    name: 'rotation',
    stroke: 'single-stamp',
    override: compose(sized(70), hardness(0.9), flatten(0.35)),
    tiles: [-Math.PI / 2, -Math.PI / 4, 0, Math.PI / 4, Math.PI / 2].map(v => ({
      label: `${Math.round((v * 180) / Math.PI)}°`,
      mutate: d => ({ ...d, shape: { ...d.shape, rotation: v } }),
    })),
  },

  // ----- Texture ------------------------------------------------------------
  // Big, hard stamps so the texture pattern reads clearly. `none` renders no
  // texture modulation; `grain` / `weave` / `dots` run procedural alpha
  // patterns in the stamp frag shader; `custom` samples an asset (demo-noise).
  {
    section: 'Texture',
    name: 'kind',
    stroke: 'single-stamp',
    override: compose(sized(80), hardness(0.9)),
    tiles: (
      [
        { kind: 'none', label: 'none' },
        { kind: 'grain', label: 'grain' },
        { kind: 'weave', label: 'weave' },
        { kind: 'dots', label: 'dots' },
        { kind: 'custom', label: 'custom (asset)' },
      ] as const
    ).map(({ kind, label }) => ({
      label,
      mutate: (d: BrushDefinition) => withTextureKind(d, kind),
    })),
  },
  // Scale: force the custom demo-noise texture so scale has something to
  // sample. Broader range (0.3 → 6.0) to show both coarse and fine patterns.
  {
    section: 'Texture',
    name: 'scale',
    stroke: 'single-stamp',
    override: compose(sized(80), hardness(0.9), withCustomTexture),
    // Capped at 3.0 — the demo-noise texture is 128×128 so scales above ~3 are
    // oversampled and visually saturate to the same fine-noise look.
    tiles: [0.25, 0.6, 1.2, 2.0, 3.0].map(v => ({
      label: v.toFixed(2),
      mutate: d => withTextureScale(d, v),
    })),
  },
  // Mapping: three tiles showing how per-fragment UVs are sourced. 2 parallel
  // strokes per tile — per-stamp and rolling look the same from stroke to
  // stroke; per-stroke varies its UV offset per stroke, so the two parallel
  // strokes land on different pattern phases. Uses `weave` because its
  // regular grid makes the distinction obvious — per-stamp repeats within
  // each stamp; rolling shows a single continuous grid across the stroke.
  {
    section: 'Texture',
    name: 'mapping',
    stroke: 'straight',
    strokesPerTile: 2,
    override: compose(sized(24), hardness(0.9), d => ({
      ...d,
      // Wide spacing so each stamp reads as its own weave patch in
      // per-stamp / per-stroke modes — heavy overlap blurred the per-stamp
      // pattern into dotted fuzz and hid the per-stroke offset difference.
      path: { ...d.path, spacing: { base: 0.85, minDistance: 4 } },
      // scale=1.5 fits ~6 weave cycles across a stamp (per-stamp/per-stroke)
      // and ~1.5 per 32 doc px (rolling) — dense enough to read in a 45px slice.
      texture: { kind: 'weave', mapping: 'per-stamp', scale: 1.5 },
    })),
    tiles: (
      [
        { mapping: 'per-stamp', label: 'per-stamp' },
        { mapping: 'per-stroke', label: 'per-stroke' },
        { mapping: 'rolling', label: 'rolling' },
      ] as const
    ).map(({ mapping, label }) => ({
      label,
      mutate: (d: BrushDefinition) => ({
        ...d,
        texture: {
          kind: d.texture?.kind ?? 'weave',
          mapping,
          scale: d.texture?.scale ?? 1,
          ...(d.texture?.rotation !== undefined ? { rotation: d.texture.rotation } : {}),
          ...(d.texture?.randomRotation !== undefined ? { randomRotation: d.texture.randomRotation } : {}),
          ...(d.texture?.assetRef !== undefined ? { assetRef: d.texture.assetRef } : {}),
        },
      }),
    })),
  },

  // ----- Dynamics -----------------------------------------------------------
  // Pressure → size/opacity: S-curve with pressure ramping 0.2→1.0→0.2. Size
  // override is essential — at the default pencil size=6, the per-stamp
  // thickness change is sub-pixel and the tiles look identical.
  {
    section: 'Dynamics',
    name: 'pressure→size',
    stroke: 'scurve',
    override: sized(22),
    tiles: [0, 0.25, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      mutate: d => ({
        ...d,
        dynamics: {
          ...(d.dynamics ?? {}),
          pressure: { ...(d.dynamics?.pressure ?? {}), sizeInfluence: v },
        },
      }),
    })),
  },
  {
    section: 'Dynamics',
    name: 'pressure→opacity',
    stroke: 'scurve',
    // Big stamps + strokeOpacity=1 + WIDE spacing. Overlapping stamps average
    // per-stamp opacity to a uniform ribbon, hiding the dynamic. Separating
    // the stamps lets each one's individual alpha read.
    override: compose(sized(20), hardness(0.9), d => ({
      ...d,
      composite: { ...(d.composite ?? {}), strokeOpacity: 1 },
      path: { ...d.path, spacing: { ...d.path.spacing, base: 0.75, minDistance: 2 } },
    })),
    tiles: [0, 0.25, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      mutate: d => ({
        ...d,
        dynamics: {
          ...(d.dynamics ?? {}),
          pressure: { ...(d.dynamics?.pressure ?? {}), opacityInfluence: v },
        },
      }),
    })),
  },
  // Tilt → rotation: tiltX sweeps −1→+1 along the S-curve; with
  // aspectRatio<1 forced via the override, each stamp's tilt-driven rotation
  // reads as a varying orientation along the stroke.
  {
    section: 'Dynamics',
    name: 'tilt-x→rotation',
    stroke: 'scurve',
    override: compose(sized(14), flatten(0.35)),
    tiles: [false, true].map(enabled => ({
      label: enabled ? 'on' : 'off',
      mutate: d => withCurveEnabled(d, 'tilt-x', 'rotation', enabled),
    })),
  },
  // Jitter position/size/opacity: straight constant-pressure line isolates
  // the jitter effect from pressure / path curvature.
  {
    section: 'Dynamics',
    name: 'jitter.position',
    stroke: 'straight',
    override: sized(14),
    tiles: [0, 0.25, 0.5, 1.0, 2.0].map(v => ({
      label: v.toFixed(2),
      mutate: d => withJitter(d, 'position', v),
    })),
  },
  {
    section: 'Dynamics',
    name: 'jitter.size',
    stroke: 'straight',
    override: sized(18),
    tiles: [0, 0.25, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      mutate: d => withJitter(d, 'size', v),
    })),
  },
  // Jitter opacity: per-stamp opacity changes average out when stamps
  // overlap heavily. Wide spacing (big gap between stamps) lets individual
  // per-stamp alpha variation read.
  {
    section: 'Dynamics',
    name: 'jitter.opacity',
    stroke: 'straight',
    override: compose(sized(18), hardness(0.9), d => ({
      ...d,
      path: { ...d.path, spacing: { ...d.path.spacing, base: 0.9, minDistance: 3 } },
      composite: { ...(d.composite ?? {}), strokeOpacity: 1 },
    })),
    tiles: [0, 0.25, 0.5, 0.75, 1.0].map(v => ({
      label: v.toFixed(2),
      mutate: d => withJitter(d, 'opacity', v),
    })),
  },
  // Jitter rotation: flat ellipse + wide spacing so each stamp's random
  // rotation reads individually. Progression: no jitter (aligned stamps) →
  // full random (scattered orientations).
  {
    section: 'Dynamics',
    name: 'jitter.rotation',
    stroke: 'straight',
    override: compose(sized(22), hardness(0.9), flatten(0.35), d => ({
      ...d,
      path: { ...d.path, spacing: { ...d.path.spacing, base: 0.9, minDistance: 4 } },
    })),
    tiles: [0, Math.PI / 8, Math.PI / 4, Math.PI / 2, Math.PI].map(v => ({
      label: `${Math.round((v * 180) / Math.PI)}°`,
      mutate: d => withJitter(d, 'rotation', v),
    })),
  },

  // ----- Starter Brushes ----------------------------------------------------
  // Crayon QA board: pressure response, wax buildup, and stroke-speed
  // behaviour. Each tile tests a specific crayon characteristic.
  {
    section: 'Starter Brushes',
    name: 'crayon',
    stroke: 'pressure-ramp',
    tiles: [
      {
        label: 'light pressure',
        mutate: (d) => ({
          ...d,
          stamp: { ...d.stamp, opacity: 0.3 },
          dynamics: {
            ...d.dynamics,
            pressure: { sizeInfluence: 0.15, opacityInfluence: 0.2 },
          },
        }),
      },
      {
        label: 'medium pressure',
        mutate: (d) => d,
      },
      {
        label: 'heavy pressure',
        mutate: (d) => ({
          ...d,
          stamp: { ...d.stamp, opacity: 1.0 },
          dynamics: {
            ...d.dynamics,
            pressure: { sizeInfluence: 0.5, opacityInfluence: 0.8 },
          },
        }),
      },
      {
        label: 'buildup',
        // 5 overlapping full-cell strokes to show wax buildup
        strokeColors: [
          { r: 0.13, g: 0.13, b: 0.13, a: 1 },
          { r: 0.13, g: 0.13, b: 0.13, a: 1 },
          { r: 0.13, g: 0.13, b: 0.13, a: 1 },
          { r: 0.13, g: 0.13, b: 0.13, a: 1 },
          { r: 0.13, g: 0.13, b: 0.13, a: 1 },
        ],
        mutate: (d) => d,
      },
      {
        label: 'fast stroke',
        mutate: (d) => ({
          ...d,
          stamp: { ...d.stamp, size: 18, opacity: 0.5 },
          path: {
            ...d.path,
            spacing: { base: 0.35, minDistance: 1.5 },
          },
        }),
      },
    ],
  },

  // ----- Composite ----------------------------------------------------------
  // Stroke opacity: S-curve that self-overlaps so you see build-up at low
  // opacity values vs. uniform fill at 1.0.
  {
    section: 'Composite',
    name: 'strokeOpacity',
    stroke: 'scurve',
    override: sized(16),
    tiles: [0.1, 0.3, 0.5, 0.75, 1.0].map(v => ({
      label: `${Math.round(v * 100)}%`,
      mutate: d => ({
        ...d,
        composite: { ...(d.composite ?? {}), strokeOpacity: v },
      }),
    })),
  },
  // Blend mode: straight line over a warm underlay (drawn per-tile before the
  // variant stroke). The renderer implements source-over/multiply/screen/
  // destination-out; 'overlay' is declared in the type but isn't implemented,
  // so it falls back to normal blending — tile labels surface that honestly.
  {
    section: 'Composite',
    name: 'blendMode',
    stroke: 'straight',
    override: sized(16),
    tiles: (
      [
        { mode: 'source-over', label: 'source-over' },
        { mode: 'multiply', label: 'multiply' },
        { mode: 'screen', label: 'screen' },
        { mode: 'overlay', label: 'overlay (stub)' },
        { mode: 'destination-out', label: 'destination-out' },
      ] as const
    ).map(({ mode, label }) => ({
      label,
      underlay: true,
      mutate: (d: BrushDefinition) => ({
        ...d,
        composite: { ...(d.composite ?? {}), blendMode: mode },
      }),
    })),
  },
]

export type VisualTestsPanel = {
  /** Render (or re-render) the full grid for the currently selected base preset. */
  refresh(): void
  /** Change the base preset and re-render. */
  setBasePreset(brushId: string): void
  dispose(): void
}

type WireDeps = {
  readonly workbench: BrushWorkbench
  readonly canvas: HTMLCanvasElement
  readonly labels: HTMLElement
  readonly basePresetSelect: HTMLSelectElement
  readonly replayButton: HTMLButtonElement
  readonly statusEl: HTMLElement
}

export const wireVisualTestsPanel = (deps: WireDeps): VisualTestsPanel => {
  const { workbench, canvas, labels, basePresetSelect, replayButton, statusEl } = deps

  type Diag = DiagCounters
  let diag: Diag = makeDiag()
  const reportDiag = (): void => {
    const totals = `ok=${diag.ok} reg=${diag.failRegister} begin=${diag.failBegin} append=${diag.failAppend} finalize=${diag.failFinalize}`
    const first = diag.errors.slice(0, 3).join(' · ')
    statusEl.textContent = first ? `${totals} — ${first}` : totals
  }

  const renderer = createWebGLRenderer()
  // Hold the wet-sim module reference so the visual-tests panel can call
  // notifyLayerBaked after each bake-per-tile — otherwise the module's
  // CPU-side wetnessMax keeps the onTick pump running for ~80 zero-work
  // rAF frames per tile.
  const wetSimModule = createWetSimulationModule({ renderer })
  const engine = createDrawingEngine({
    renderer,
    modules: [createMaterialsModule(), wetSimModule],
  })
  let layerId: LayerId | null = null
  let wetLayerId: LayerId | null = null
  let initialized = false

  let basePresetId = workbench.getInitialBrushId()

  // Populate preset dropdown.
  const paintPresets = workbench.list().filter(p => p.id !== 'preset-eraser')
  for (const preset of paintPresets) {
    const opt = document.createElement('option')
    opt.value = preset.id
    opt.textContent = `${preset.family ? preset.family + ' · ' : ''}${preset.name}`
    if (preset.id === basePresetId) opt.selected = true
    basePresetSelect.appendChild(opt)
  }

  const gridDims = computeGridDims()

  const initIfNeeded = (): void => {
    if (initialized) return
    renderer.initialize(canvas)

    // Size the canvas element to the grid's document size in CSS pixels; this
    // keeps the rendered strokes at native resolution without DPR blow-up.
    canvas.style.width = `${gridDims.width}px`
    canvas.style.height = `${gridDims.height}px`

    const created = engine.createDocument({
      id: documentId('visual-tests'),
      name: 'Visual tests',
      size: { width: gridDims.width, height: gridDims.height },
      background: { r: 1, g: 1, b: 1, a: 1 },
    })
    if (!created.ok) throw new Error(created.error.message)
    const layer = engine.addLayer({ kind: 'paint_raster', name: 'tiles' })
    if (!layer.ok) throw new Error(layer.error.message)
    layerId = layer.value.layerId
    engine.setActiveLayer(layerId)
    // Second layer for wet-sim rows — Kubelka-Munk deposits go here. Lives
    // above the paint_raster in the layer order so its display texture shows
    // on top of the classic-stamp rows when both are drawn.
    const wetLayer = engine.addLayer({
      kind: 'material_raster',
      name: 'wet-tiles',
      materialFamily: 'watercolor',
      materialParams: { ...DEFAULT_VISUAL_WATERCOLOR_LAYER_PARAMS },
    })
    if (!wetLayer.ok) throw new Error(wetLayer.error.message)
    wetLayerId = wetLayer.value.layerId
    engine.registerBrushAsset({ ref: 'demo-noise', kind: 'texture', source: buildNoiseTexture() })
    engine.registerBrushAsset({ ref: 'demo-star', kind: 'shape', source: buildStarShape() })
    // Paper height-map assets — looked up by paperId in the wet-deposit
    // shader. Phase 3 routes paper textures through the dedicated paper
    // registry, separate from brush assets, because paper is a property
    // of the surface, not of the brush.
    for (const { ref, build } of DEFAULT_PAPER_ASSETS) {
      engine.registerPaperTexture(ref, build())
    }

    engine.setViewportSize({ width: gridDims.width, height: gridDims.height }, 1)
    engine.applyCameraIntent({ kind: 'zoom_to_fit' })
    initialized = true
  }

  const resetLayer = (): void => {
    if (!layerId) return
    const tx = engine.beginTransaction('visual-tests-clear')
    if (!tx.ok) return
    engine.removeLayer(layerId)
    if (wetLayerId) engine.removeLayer(wetLayerId)
    const re = engine.addLayer({ kind: 'paint_raster', name: 'tiles' })
    if (re.ok) {
      layerId = re.value.layerId
      engine.setActiveLayer(layerId)
    }
    const wetRe = engine.addLayer({
      kind: 'material_raster',
      name: 'wet-tiles',
      materialFamily: 'watercolor',
      materialParams: { ...DEFAULT_VISUAL_WATERCOLOR_LAYER_PARAMS },
    })
    if (wetRe.ok) wetLayerId = wetRe.value.layerId
    engine.commitTransaction(tx.value.transactionId)
  }

  const buildLabels = (): void => {
    labels.innerHTML = ''
    let y = PADDING
    let lastSection = ''
    for (const row of ROWS) {
      if (row.section !== lastSection) {
        const heading = document.createElement('div')
        heading.className = 'vt-section'
        heading.textContent = row.section
        heading.style.top = `${y}px`
        heading.style.left = `${PADDING}px`
        labels.appendChild(heading)
        y += SECTION_HEADING_H
        lastSection = row.section
      }

      const rowLabel = document.createElement('div')
      rowLabel.className = 'vt-row-label'
      rowLabel.style.top = `${y}px`
      rowLabel.style.left = `${PADDING}px`
      const nameSpan = document.createElement('span')
      nameSpan.className = 'vt-row-name'
      nameSpan.textContent = row.name
      rowLabel.appendChild(nameSpan)
      // Inline description reminds the reader what the row is actually
      // testing and what the left→right progression should look like.
      // Rendered after the name in a muted sans-serif to keep the name
      // itself scannable. Missing entries just skip — safe during
      // incremental authoring.
      const desc = lookupDescription(row.section, row.name)
      if (desc) {
        const descSpan = document.createElement('span')
        descSpan.className = 'vt-row-desc'
        descSpan.textContent = desc
        rowLabel.appendChild(descSpan)
      }
      labels.appendChild(rowLabel)

      for (let c = 0; c < row.tiles.length; c++) {
        const tile = row.tiles[c]!
        const tx = PADDING + c * TILE_W
        const ty = y + TILE_H
        const tileLabel = document.createElement('div')
        tileLabel.className = 'vt-tile-label'
        tileLabel.textContent = tile.label
        tileLabel.style.top = `${ty}px`
        tileLabel.style.left = `${tx}px`
        tileLabel.style.width = `${TILE_W}px`
        labels.appendChild(tileLabel)
      }
      y += TILE_H + TILE_LABEL_H
    }
  }

  // Drives the async render loop. Bumped every refresh so mid-flight
  // renders can notice a newer request and abort themselves instead of
  // blocking the next one.
  let renderGeneration = 0

  const yieldToBrowser = (): Promise<void> =>
    new Promise(resolve => requestAnimationFrame(() => resolve()))

  const renderGrid = async (): Promise<void> => {
    const myGen = ++renderGeneration
    initIfNeeded()
    resetLayer()
    diag = makeDiag()

    const base = workbench.getOriginal(basePresetId)
    const inkColor = { r: 0.13, g: 0.13, b: 0.13, a: 1 }
    // Underlay color used for the blendMode row so multiply/screen/etc. have
    // something to composite against.
    const underlayColor = { r: 0.85, g: 0.45, b: 0.25, a: 1 }

    statusEl.textContent = `rendering 0/${ROWS.length}…`

    let y = PADDING
    let lastSection = ''
    let rowIdx = 0
    for (const row of ROWS) {
      if (myGen !== renderGeneration) return
      if (row.section !== lastSection) {
        y += SECTION_HEADING_H
        lastSection = row.section
      }

      const rowStroke: StrokePattern = row.stroke ?? 'scurve'
      const rowBase = row.override ? row.override(clone(base)) : base

      for (let c = 0; c < row.tiles.length; c++) {
        const tile = row.tiles[c]!
        const tx = PADDING + c * TILE_W
        const cell = { x: tx, y, w: TILE_W - 6, h: TILE_H }

        if (tile.underlay) {
          // Underlay must be visibly wider than the variant so destination-out
          // leaves a halo (and so multiply / screen have surrounding underlay
          // to read against). Use rowBase (so underlay matches the variant's
          // size override) then bump thickness to 2.0× — large enough to
          // survive the variant's soft-edge falloff.
          drawStrokeInCell({
            engine,
            layerId: layerId!,
            brush: rowBase,
            brushIdOverride: `visual-test-underlay-${rowIdx}-${c}`,
            cell,
            color: underlayColor,
            strokeShape: 'straight',
            thicknessScale: 2.0,
            diag,
            tileTag: `u${rowIdx}.${c}`,
          })
        }

        const variant = tile.mutate(clone(rowBase))
        // Tiles can request multiple colored strokes *overlapping in the same
        // cell* via `strokeColors` — used to visualize pigment mixing (yellow
        // + blue → green). Otherwise `strokesPerTile > 1` splits the cell
        // vertically and draws N identical parallel strokes (used for
        // per-stroke-seed-varying effects).
        const overlappingColors =
          tile.strokeColors && tile.strokeColors.length > 0 ? tile.strokeColors : null
        const strokeCount = overlappingColors ? overlappingColors.length : (row.strokesPerTile ?? 1)
        const targetLayerId =
          tile.targetLayerKind === 'material_raster' && wetLayerId
            ? wetLayerId
            : layerId!
        if (tile.targetLayerKind === 'material_raster' && wetLayerId) {
          const layerParams = watercolorLayerParamsFromBrush(variant)
          const r = engine.setLayerMaterialParams(wetLayerId, layerParams)
          if (!r.ok && diag.errors.length < 10) {
            diag.errors.push(`visual:${row.name}[${c}]:layerParams:${r.error.message}`)
          }
        }
        for (let s = 0; s < strokeCount; s++) {
          const sliceH = cell.h / strokeCount
          const strokeCell =
            overlappingColors || strokeCount === 1
              ? cell
              : { x: cell.x, y: cell.y + s * sliceH, w: cell.w, h: sliceH }
          const strokeColor = overlappingColors ? overlappingColors[s]! : inkColor
          drawStrokeInCell({
            engine,
            layerId: targetLayerId,
            brush: variant,
            brushIdOverride: `visual-test-${rowIdx}-${c}-${s}`,
            cell: strokeCell,
            color: strokeColor,
            strokeShape: rowStroke,
            diag,
            tileTag: `${row.name}[${c}]${strokeCount > 1 ? `/${s}` : ''}`,
          })
          // Bake between strokes within the same tile when requested —
          // lets a tile set up a dry substrate with stroke 0 and then
          // probe it with stroke 1 (rewetting). Skip the bake after the
          // LAST stroke because the outer bake-per-tile already handles
          // that case, and baking twice would discard the second
          // stroke's visible result.
          if (
            tile.bakeBetweenColors
            && s < strokeCount - 1
            && tile.targetLayerKind === 'material_raster'
            && wetLayerId
            && renderer.bakeDryWetLayer
          ) {
            renderer.bakeDryWetLayer(wetLayerId)
            wetSimModule.notifyLayerBaked(wetLayerId)
          }
        }

        // After every watercolor tile, run any requested ticks then bake
        // the wet-sim composite into the layer's RGBA8 and clear the wet
        // state. Two reasons:
        //   1. Without baking, the wet layer accumulates pigment + wetness
        //      from every tile in the row. The async wet-sim tick fires
        //      between tile renders (presentScene → dispatchTick →
        //      onTick → diffusion if wet → scheduleRender → repeat), and
        //      diffusion blurs each tile's grain/edge into uniform mass.
        //      Tiles look identical because they all sample a smeared
        //      shared state.
        //   2. Each tile in a sweep is meant to capture one parameter
        //      value's effect in isolation. Baking turns each tile into
        //      a self-contained snapshot rather than a slice of an
        //      ongoing simulation.
        if (
          tile.targetLayerKind === 'material_raster'
          && wetLayerId
          && renderer.tickWetSimulation
          && renderer.bakeDryWetLayer
        ) {
          // Resolve the FULL numeric watercolor param bag from the
          // variant's material params. An earlier version enumerated a
          // hand-picked subset (bleed, dryingRate, capillaryRadius,
          // wetness, flow) and silently dropped everything else back to
          // WATERCOLOR_DEFAULTS, so any sweep of a per-tick param not in
          // that list (edgeDarkening, backrunStrength, paperScale,
          // cellMode, ...) fed the shader the same default value on
          // every tile and the output was byte-identical across the row.
          //
          const params = resolveWatercolorParams(
            variant.material?.params,
            watercolorLayerParamsFromBrush(variant),
          )
          for (let t = 0; t < (tile.tickCount ?? 0); t++) {
            renderer.tickWetSimulation(wetLayerId, 16, params)
          }
          if (tile.debugWetView && renderer.bakeWetDebugView) {
            // Diagnostic swap: render the chosen sim channel into the layer
            // instead of the K-M composite. Same bake-then-clear semantics
            // as the normal path so the next tile starts clean.
            renderer.bakeWetDebugView(wetLayerId, tile.debugWetView)
          } else {
            renderer.bakeDryWetLayer(wetLayerId)
          }
          wetSimModule.notifyLayerBaked(wetLayerId)
        }
      }
      y += TILE_H + TILE_LABEL_H
      rowIdx++

      // Yield every few rows so the browser can present partial progress
      // and the tab stays responsive. Without this the synchronous render
      // blocks the main thread for seconds on the heavy wet-sim rows (60+
      // ticks per tile), leaving the canvas apparently blank until the
      // whole grid finishes. Requesting a render before each yield lets
      // presentScene paint the rows drawn so far.
      if (rowIdx % 3 === 0) {
        engine.requestRender()
        statusEl.textContent = `rendering ${rowIdx}/${ROWS.length}…`
        await yieldToBrowser()
        if (myGen !== renderGeneration) return
      }
    }

    engine.requestRender()
    reportDiag()
  }

  const refresh = (): void => {
    buildLabels()
    // Fire-and-forget. The async renderGrid uses renderGeneration to bail
    // out if a newer refresh starts mid-flight (e.g. user spams the
    // replay button or toggles base preset).
    void renderGrid()
  }

  basePresetSelect.addEventListener('change', () => {
    basePresetId = basePresetSelect.value
    refresh()
  })
  replayButton.addEventListener('click', () => refresh())

  return {
    refresh,
    setBasePreset: id => {
      basePresetId = id
      basePresetSelect.value = id
      refresh()
    },
    dispose: () => {
      engine.dispose()
    },
  }
}

// ---------------------------------------------------------------------------
// Grid geometry
// ---------------------------------------------------------------------------

const computeGridDims = (): { readonly width: number; readonly height: number } => {
  const width = COLS * TILE_W + PADDING * 2
  let height = PADDING * 2
  let lastSection = ''
  for (const row of ROWS) {
    if (row.section !== lastSection) {
      height += SECTION_HEADING_H
      lastSection = row.section
    }
    height += TILE_H + TILE_LABEL_H
  }
  return { width, height }
}

// ---------------------------------------------------------------------------
// Brush-definition mutation helpers
// ---------------------------------------------------------------------------

const withTextureKind = (d: BrushDefinition, kind: BrushTextureKind): BrushDefinition => {
  if (kind === 'none') {
    const { texture: _omit, ...rest } = d
    void _omit
    return rest
  }
  const existing = d.texture
  const texture: NonNullable<BrushDefinition['texture']> = {
    kind,
    mapping: existing?.mapping ?? 'rolling',
    scale: existing?.scale ?? 1,
    ...(existing?.rotation !== undefined ? { rotation: existing.rotation } : {}),
    ...(existing?.randomRotation !== undefined ? { randomRotation: existing.randomRotation } : {}),
    ...(kind === 'custom' ? { assetRef: 'demo-noise' } : {}),
  }
  return { ...d, texture }
}

const withTextureScale = (d: BrushDefinition, scale: number): BrushDefinition => ({
  ...d,
  texture: {
    kind: d.texture?.kind && d.texture.kind !== 'none' ? d.texture.kind : 'grain',
    mapping: d.texture?.mapping ?? 'rolling',
    scale,
    ...(d.texture?.assetRef ? { assetRef: d.texture.assetRef } : {}),
  },
})

const withJitter = (
  d: BrushDefinition,
  key: 'size' | 'opacity' | 'position' | 'rotation',
  value: number,
): BrushDefinition => ({
  ...d,
  dynamics: {
    ...(d.dynamics ?? {}),
    jitter: { ...(d.dynamics?.jitter ?? {}), [key]: value },
  },
})

const withCurveEnabled = (
  d: BrushDefinition,
  source: BrushDynamicsCurve['source'],
  target: BrushDynamicsCurve['target'],
  enabled: boolean,
): BrushDefinition => {
  const filtered = (d.dynamics?.curves ?? []).filter(
    c => !(c.source === source && c.target === target),
  )
  const curves = enabled ? [...filtered, defaultCurve(source, target)] : filtered
  return { ...d, dynamics: { ...(d.dynamics ?? {}), curves } }
}

const defaultCurve = (
  source: BrushDynamicsCurve['source'],
  target: BrushDynamicsCurve['target'],
): BrushDynamicsCurve => {
  if (target === 'rotation') {
    return {
      source,
      target,
      points: [
        { input: -1, output: -Math.PI / 3 },
        { input: 0, output: 0 },
        { input: 1, output: Math.PI / 3 },
      ],
      combine: 'add',
    }
  }
  if (target === 'scatter') {
    return {
      source,
      target,
      points: [
        { input: 0, output: 0 },
        { input: 1, output: 0.4 },
      ],
      combine: 'add',
    }
  }
  return {
    source,
    target,
    points: [
      { input: 0, output: 0.2 },
      { input: 0.5, output: 0.7 },
      { input: 1, output: 1.1 },
    ],
    combine: 'multiply',
  }
}
