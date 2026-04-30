/**
 * Engine Tuning Wizard — lab spec registry.
 *
 * One lab spec per step that benefits from a live multi-strip
 * canvas. Steps without a lab fall back to the metadata-only
 * template (mostly Phase 2 interactions and Phase 3 combined tests
 * — those are validated via canvas tab + delegated harnesses).
 *
 * Specs reference brush mutations through small inline functions so
 * each strip's effect is obvious to the reader.
 */

import type {
  BrushDefinition, BrushTextureKind, BrushTextureMapping,
} from '@drawtopia/engine-core'
import type { LabControl, LabStrip, TuningLabSpec } from './lab-types.js'
import {
  linearGradient, linearGradientControls,
  proceduralPattern, proceduralPatternControls,
  radialGradient, radialGradientControls,
  rainbowGradient, rainbowGradientControls,
  solidPaint, solidPaintControls,
} from './lab-paint-sources.js'

// -- helpers ---------------------------------------------------------------

const ALLOWED_TEXTURE_KINDS: readonly BrushTextureKind[] = [
  'none', 'grain', 'paper-grain', 'chalk', 'crayon', 'weave', 'canvas',
  'dots', 'speckle', 'sponge', 'hatch', 'crosshatch', 'custom',
]

const ALLOWED_TEXTURE_MAPPINGS: readonly BrushTextureMapping[] = [
  'document', 'rolling', 'per-stroke', 'per-stamp',
]

const setStampSize = (def: BrushDefinition, value: number): BrushDefinition => ({
  ...def,
  stamp: { ...def.stamp, size: value },
})

const setStampOpacity = (def: BrushDefinition, value: number): BrushDefinition => ({
  ...def,
  stamp: { ...def.stamp, opacity: value },
})

const setHardness = (def: BrushDefinition, value: number): BrushDefinition => ({
  ...def,
  shape: { ...def.shape, hardness: value },
})

const setSpacing = (def: BrushDefinition, value: number): BrushDefinition => ({
  ...def,
  path: {
    ...def.path,
    spacing: { ...def.path.spacing, base: value },
  },
})

const setSmoothing = (def: BrushDefinition, value: number): BrushDefinition => ({
  ...def,
  path: {
    ...def.path,
    smoothing: { ...def.path.smoothing, amount: value },
  },
})

const setTextureKind = (def: BrushDefinition, kind: string): BrushDefinition => {
  const isAllowed = (ALLOWED_TEXTURE_KINDS as readonly string[]).includes(kind)
  if (!isAllowed) return def
  if (kind === 'none') {
    const { texture: _omit, ...rest } = def
    void _omit
    return rest
  }
  const next: BrushDefinition['texture'] = {
    kind: kind as BrushTextureKind,
    mapping: def.texture?.mapping ?? 'per-stroke',
    ...(def.texture?.scale !== undefined ? { scale: def.texture.scale } : {}),
    ...(kind === 'custom'
      ? { assetRef: def.texture?.assetRef ?? 'demo-noise' }
      : def.texture?.assetRef !== undefined ? { assetRef: def.texture.assetRef } : {}),
  }
  return { ...def, texture: next }
}

const setTextureMapping = (def: BrushDefinition, value: string): BrushDefinition => {
  const isAllowed = (ALLOWED_TEXTURE_MAPPINGS as readonly string[]).includes(value)
  if (!isAllowed || !def.texture) return def
  return { ...def, texture: { ...def.texture, mapping: value as BrushTextureMapping } }
}

const setTextureScale = (def: BrushDefinition, value: number): BrushDefinition => {
  if (!def.texture) return def
  return { ...def, texture: { ...def.texture, scale: value } }
}

const setTextureRotation = (def: BrushDefinition, valueDeg: number): BrushDefinition => {
  if (!def.texture) return def
  return { ...def, texture: { ...def.texture, rotation: (valueDeg * Math.PI) / 180 } }
}

const setTextureRandomRotation = (def: BrushDefinition, value: boolean): BrushDefinition => {
  if (!def.texture) return def
  return { ...def, texture: { ...def.texture, randomRotation: value } }
}

const textureScaleControl: LabControl = {
  kind: 'slider', id: 'textureScale', label: 'Texture scale',
  min: 0.05, max: 8, step: 0.05, defaultValue: 1, apply: setTextureScale,
}

const textureMappingControl: LabControl = {
  kind: 'select', id: 'textureMapping', label: 'Texture mapping',
  options: [
    { value: 'document', label: 'Document' },
    { value: 'per-stroke', label: 'Per-stroke' },
    { value: 'per-stamp', label: 'Per-stamp' },
  ],
  defaultValue: 'per-stroke', apply: setTextureMapping,
}

const textureRotationControl: LabControl = {
  kind: 'slider', id: 'textureRotation', label: 'Texture rotation',
  min: 0, max: 360, step: 1, defaultValue: 0, unit: '°', apply: setTextureRotation,
}

const textureRandomRotationControl: LabControl = {
  kind: 'toggle', id: 'textureRandomRotation', label: 'Random rotation',
  defaultValue: false, apply: setTextureRandomRotation,
}

const diagnosticTextureControls = (
  kind: string,
  scale = 0.45,
  mapping: BrushTextureMapping = 'per-stamp',
): readonly LabControl[] => [
  sizeControl(48),
  spacingControl(0.45),
  { ...textureKindFullControl, defaultValue: kind } as LabControl,
  { ...textureScaleControl, defaultValue: scale } as LabControl,
  { ...textureMappingControl, defaultValue: mapping } as LabControl,
  textureRotationControl,
  textureRandomRotationControl,
]

const setMaterialParam = (
  def: BrushDefinition,
  key: string,
  value: number | string | boolean,
): BrushDefinition => {
  if (!def.material) return def
  const params = { ...(def.material.params ?? {}), [key]: value }
  return { ...def, material: { ...def.material, params } }
}

// -- common control factories ---------------------------------------------

const sizeControl = (defaultValue: number): LabControl => ({
  // Engine accepts any positive size; 200 px is the practical
  // demo upper bound (anything beyond reads as a fill, not a stroke).
  // The number input has no max attribute so users can still type
  // higher values to test edge cases.
  kind: 'slider', id: 'size', label: 'Size', min: 1, max: 200, step: 1,
  defaultValue, unit: 'px', apply: setStampSize,
})

const opacityControl = (defaultValue: number): LabControl => ({
  kind: 'slider', id: 'opacity', label: 'Opacity', min: 0, max: 1, step: 0.01,
  defaultValue, apply: setStampOpacity,
})

const hardnessControl = (defaultValue: number): LabControl => ({
  kind: 'slider', id: 'hardness', label: 'Hardness', min: 0, max: 1, step: 0.01,
  defaultValue, apply: setHardness,
})

const spacingControl = (defaultValue: number): LabControl => ({
  // Engine accepts any spacing > 0; 0.01..1.0 covers the practical
  // range (below 0.01 every stamp overlaps; above 1.0 the line
  // turns into a dotted pattern). Number input is uncapped so
  // typing >1.0 still works for stamp-style brushes.
  kind: 'slider', id: 'spacing', label: 'Spacing', min: 0.01, max: 1, step: 0.01,
  defaultValue, apply: setSpacing,
})

const smoothingControl = (defaultValue: number): LabControl => ({
  kind: 'slider', id: 'smoothing', label: 'Smoothing', min: 0, max: 1, step: 0.01,
  defaultValue, apply: setSmoothing,
})

const sweepStrip = (
  id: string,
  label: string,
  controls: readonly LabControl[],
  initial?: (def: BrushDefinition) => BrushDefinition,
): LabStrip => {
  if (initial) {
    return { id, label, controls, initialMutate: initial }
  }
  return { id, label, controls }
}

const wcParamSlider = (id: string, label: string, def: number): LabControl => ({
  kind: 'slider', id, label, min: 0, max: 1, step: 0.01, defaultValue: def,
  apply: (d, v) => setMaterialParam(d, id, v),
})

// -- step → lab specs ------------------------------------------------------

const labs: Record<string, TuningLabSpec> = {}

// Setup / baseline — single strip; sanity check that the engine renders.
// Baseline. Single watercolor stroke proves the wet pipeline works
// end-to-end. The lab is watercolor-only because the paint_raster
// path is exercised by every other (non-watercolor) lab in the
// wizard — making baseline the place where we specifically prove
// material_raster wiring and wet ticks.
labs['setup-baseline'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'scurve',
  tickCount: 25,
  animateDrying: true,
  headline:
    'Baseline watercolor strokes at three sizes. Click "Replay strokes" to watch drying — '
    + 'if any row fails to commit, fails to dry, or shows obvious artifacts, the engine has '
    + 'a setup problem; fix it before tuning anything else.',
  strips: [
    {
      id: 'baseline-small', label: 'Small (size 14)',
      controls: [sizeControl(14), opacityControl(1)],
    },
    {
      id: 'baseline-default', label: 'Default (size 28)',
      controls: [sizeControl(28), opacityControl(1)],
    },
    {
      id: 'baseline-large', label: 'Large (size 56)',
      controls: [sizeControl(56), opacityControl(1)],
    },
  ],
}

// Brush size — min / default / max + pressure-ramp variant.
// Engine accepts any positive size (no hard cap); the demo uses
// 200 px as the practical upper bound. Strip height is bumped so
// the maximum-size brush actually fits in its preview. The pressure-
// ramp row shows how the size knob interacts with brush dynamics
// (light → heavy pressure scales the deposit, not just the stamp).
labs['brush-size'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  stripHeight: 220,
  headline:
    'Brush size at minimum (1 px), default (24 px), and maximum (200 px). Last row uses '
    + 'a pressure-ramp stroke so you see how size interacts with pressure dynamics. The '
    + 'number input is uncapped — type a larger value to test beyond the slider.',
  strips: [
    sweepStrip('size-min', 'Size — minimum (1 px)', [sizeControl(1)],
      def => setStampSize(def, 1)),
    sweepStrip('size-default', 'Size — default (24 px)', [sizeControl(24)],
      def => setStampSize(def, 24)),
    sweepStrip('size-max', 'Size — maximum (200 px)', [sizeControl(200)],
      def => setStampSize(def, 200)),
    {
      id: 'size-pressure-ramp', label: 'Size — pressure ramp (size 80, 0 → max pressure)',
      stroke: 'pressure-ramp',
      initialMutate: def => setStampSize(def, 80),
      controls: [sizeControl(80)],
    },
  ],
}

// Brush spacing — min / default / max + very-loose typed value.
// Engine accepts any spacing > 0; 0.01..1.0 is the visible-on-canvas
// range. Above 1.0 the stamps separate into a dotted pattern; the
// last row is seeded at 2.0 to demonstrate that the number input
// is uncapped. Stroke uses `straight` so individual stamps land in
// even positions (an scurve clusters stamps at the bends and
// confuses the reading).
labs['brush-spacing'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  headline:
    'Stroke spacing at minimum (0.01 = solid), default (0.18), maximum (1.0 = dotted at '
    + 'brush edge), and very loose (2.0 = stamps fully separated). Type any value into the '
    + 'number input to test beyond the slider range.',
  strips: [
    sweepStrip('spacing-min', 'Spacing — minimum (0.01)', [spacingControl(0.01)],
      def => setSpacing(def, 0.01)),
    sweepStrip('spacing-default', 'Spacing — default (0.18)', [spacingControl(0.18)],
      def => setSpacing(def, 0.18)),
    sweepStrip('spacing-max', 'Spacing — maximum (1.0)', [spacingControl(1.0)],
      def => setSpacing(def, 1.0)),
    sweepStrip('spacing-very-loose', 'Spacing — very loose (2.0)', [spacingControl(2.0)],
      def => setSpacing(def, 2.0)),
  ],
}

// Brush hardness — minimum / default / maximum.
// Engine convention is [0, 1]: 0 = fully feathered, 1 = no falloff.
// Uses a straight stroke pattern so the edge falloff is the easiest
// thing to see — a curving / variable-pressure stroke distracts from
// the edge profile that hardness is actually controlling.
labs['brush-hardness'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  stripHeight: 140,
  headline:
    'Brush hardness at minimum (0 = fully feathered), default (0.5), and maximum '
    + '(1.0 = crisp edges, no falloff). The straight stroke shows the edge falloff '
    + 'along the long edge; the bottom rows use a single dab so you can see the '
    + 'radial falloff profile of a single stamp at three hardness values.',
  strips: [
    sweepStrip('hardness-min-stroke', 'Hardness 0.0 — stroke', [hardnessControl(0.0)],
      def => setHardness(def, 0.0)),
    sweepStrip('hardness-default-stroke', 'Hardness 0.5 — stroke', [hardnessControl(0.5)],
      def => setHardness(def, 0.5)),
    sweepStrip('hardness-max-stroke', 'Hardness 1.0 — stroke', [hardnessControl(1.0)],
      def => setHardness(def, 1.0)),
    {
      id: 'hardness-min-stamp', label: 'Hardness 0.0 — single stamp',
      stroke: 'single-stamp',
      initialMutate: def => setHardness(setStampSize(def, 100), 0.0),
      controls: [sizeControl(100), hardnessControl(0.0)],
    },
    {
      id: 'hardness-default-stamp', label: 'Hardness 0.5 — single stamp',
      stroke: 'single-stamp',
      initialMutate: def => setHardness(setStampSize(def, 100), 0.5),
      controls: [sizeControl(100), hardnessControl(0.5)],
    },
    {
      id: 'hardness-max-stamp', label: 'Hardness 1.0 — single stamp',
      stroke: 'single-stamp',
      initialMutate: def => setHardness(setStampSize(def, 100), 1.0),
      controls: [sizeControl(100), hardnessControl(1.0)],
    },
  ],
}

// Brush smoothing — minimum / default / maximum + smoothing mode.
// Smoothing's job is to clean up jittery pointer input, so the lab
// uses a `jagged` stroke pattern (sharp triangle wave) — that's
// where smoothing's effect is most dramatic. The last row exposes
// the smoothing MODE (none / ema / catmull / bezier / hybrid) since
// changing modes is at least as impactful as changing the amount.
const setSmoothingMode = (def: BrushDefinition, value: string): BrushDefinition => ({
  ...def,
  path: {
    ...def.path,
    smoothing: { ...def.path.smoothing, mode: value as 'none' | 'ema' | 'catmull' | 'bezier' | 'hybrid' },
  },
})

const smoothingModeControl: LabControl = {
  kind: 'select', id: 'smoothingMode', label: 'Smoothing mode',
  options: [
    { value: 'none', label: 'None (raw)' },
    { value: 'ema', label: 'EMA' },
    { value: 'catmull', label: 'Catmull-Rom' },
    { value: 'bezier', label: 'Bezier' },
    { value: 'hybrid', label: 'Hybrid' },
  ],
  defaultValue: 'ema', apply: setSmoothingMode,
}

labs['brush-smoothing'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'jagged',
  headline:
    'Path smoothing tested on a JAGGED input pattern (sharp triangle wave). Min (0) follows '
    + 'every input bump; max (1.0) integrates them out at the cost of latency. The bottom '
    + 'rows compare the five smoothing modes (none / ema / catmull / bezier / hybrid) at the '
    + 'same amount.',
  strips: [
    sweepStrip('smoothing-min', 'EMA, amount 0.0 (raw)',
      [smoothingControl(0.0), smoothingModeControl],
      def => setSmoothing(def, 0.0)),
    sweepStrip('smoothing-default', 'EMA, amount 0.4 (default)',
      [smoothingControl(0.4), smoothingModeControl],
      def => setSmoothing(def, 0.4)),
    sweepStrip('smoothing-max', 'EMA, amount 1.0 (max)',
      [smoothingControl(1.0), smoothingModeControl],
      def => setSmoothing(def, 1.0)),
    {
      id: 'smoothing-mode-catmull', label: 'Catmull-Rom mode (amount 0.6)',
      initialMutate: def => setSmoothingMode(setSmoothing(def, 0.6), 'catmull'),
      controls: [
        smoothingControl(0.6),
        { ...smoothingModeControl, defaultValue: 'catmull' },
      ],
    },
    {
      id: 'smoothing-mode-bezier', label: 'Bezier mode (amount 0.6)',
      initialMutate: def => setSmoothingMode(setSmoothing(def, 0.6), 'bezier'),
      controls: [
        smoothingControl(0.6),
        { ...smoothingModeControl, defaultValue: 'bezier' },
      ],
    },
    {
      id: 'smoothing-mode-hybrid', label: 'Hybrid mode (amount 0.6)',
      initialMutate: def => setSmoothingMode(setSmoothing(def, 0.6), 'hybrid'),
      controls: [
        smoothingControl(0.6),
        { ...smoothingModeControl, defaultValue: 'hybrid' },
      ],
    },
  ],
}

// Brush texture — one strip per built-in texture kind, with the
// real brush.texture knobs exposed: kind, scale, mapping, rotation,
// random rotation. Last two rows are cross-cuts: a scale sweep on
// a single kind to show how scale changes the same texture, and a
// PaintSource × texture row to confirm color and coverage stay
// separate.
const textureKindFullControl: LabControl = {
  kind: 'select', id: 'kind', label: 'Texture kind',
  options: [
    { value: 'none', label: 'None' },
    { value: 'grain', label: 'Grain' },
    { value: 'paper-grain', label: 'Paper grain' },
    { value: 'chalk', label: 'Chalk' },
    { value: 'crayon', label: 'Crayon' },
    { value: 'canvas', label: 'Canvas' },
    { value: 'weave', label: 'Weave' },
    { value: 'dots', label: 'Dots' },
    { value: 'speckle', label: 'Speckle' },
    { value: 'sponge', label: 'Sponge' },
    { value: 'hatch', label: 'Hatch' },
    { value: 'crosshatch', label: 'Crosshatch' },
    { value: 'custom', label: 'Custom noise' },
  ],
  defaultValue: 'none', apply: setTextureKind,
}

const textureKindStrip = (kind: string, label: string): LabStrip => ({
  id: `tex-${kind}`, label,
  initialMutate: def => setTextureKind(def, kind),
  controls: diagnosticTextureControls(kind),
})

labs['brush-texture'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  headline:
    'Each row uses a different texture kind, with the actual brush.texture knobs exposed: '
    + 'kind, scale, mapping (document / per-stroke / per-stamp), rotation, and random '
    + 'rotation. Color should not change across rows — only coverage / mass. Bottom rows '
    + 'sweep scale on a single kind and combine with rainbow PaintSource.',
  strips: [
    {
      id: 'tex-none', label: 'No texture (baseline)',
      initialMutate: def => setTextureKind(def, 'none'),
      controls: [
        sizeControl(48),
        spacingControl(0.45),
        { ...textureKindFullControl, defaultValue: 'none' },
      ],
    },
    textureKindStrip('grain', 'Grain'),
    textureKindStrip('paper-grain', 'Paper grain'),
    textureKindStrip('chalk', 'Chalk'),
    textureKindStrip('crayon', 'Crayon'),
    textureKindStrip('canvas', 'Canvas'),
    textureKindStrip('weave', 'Weave'),
    textureKindStrip('dots', 'Dots'),
    textureKindStrip('speckle', 'Speckle'),
    textureKindStrip('sponge', 'Sponge'),
    textureKindStrip('hatch', 'Hatch'),
    textureKindStrip('crosshatch', 'Crosshatch'),
    textureKindStrip('custom', 'Custom noise'),
    // Scale-sweep row — same kind, three scales, so the user can
    // see how scale changes the look without having to dial it on
    // every strip individually.
    {
      id: 'tex-scale-sweep', label: 'Grain — small scale (0.5)',
      initialMutate: def => ({
        ...setTextureKind(def, 'grain'),
        texture: { ...setTextureKind(def, 'grain').texture!, scale: 0.5 },
      }),
      controls: [
        sizeControl(48),
        spacingControl(0.45),
        { ...textureScaleControl, defaultValue: 0.5 },
        { ...textureMappingControl, defaultValue: 'per-stamp' },
      ],
    },
    {
      id: 'tex-scale-large', label: 'Grain — large scale (2.5)',
      initialMutate: def => ({
        ...setTextureKind(def, 'grain'),
        texture: { ...setTextureKind(def, 'grain').texture!, scale: 2.5 },
      }),
      controls: [
        sizeControl(48),
        spacingControl(0.45),
        { ...textureScaleControl, defaultValue: 2.5 },
        { ...textureMappingControl, defaultValue: 'per-stamp' },
      ],
    },
    // PaintSource × texture — confirms color and coverage stay
    // separate (texture punches holes in coverage; PaintSource
    // controls visible color).
    {
      id: 'tex-grain-rainbow', label: 'Grain × rainbow PaintSource',
      paintSource: rainbowGradient(),
      initialMutate: def => setTextureKind(def, 'grain'),
      controls: [
        sizeControl(48),
        spacingControl(0.45),
        { ...textureScaleControl, defaultValue: 0.45 },
        { ...textureMappingControl, defaultValue: 'per-stamp' },
      ],
    },
  ],
}

// PaintSource — every PaintSource kind with its real tunable
// parameters surfaced. Brushes are wider here (size 60+) so the
// gradient extent and radial gradient shape are visible inside the
// stroke band, not just smeared along its length. Rainbow uses
// size 80 since it needs vertical room to show the color sweep.
labs['paintsource-solid-gradient-rainbow'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  stripHeight: 140,
  headline:
    'Each row demonstrates a different PaintSource kind, drawn with a wide brush so the '
    + 'gradient extent / radial shape / rainbow sweep are fully visible inside the stroke '
    + 'band. Tune the PaintSource controls under each row to dial in the look.',
  strips: [
    {
      id: 'solid', label: 'Solid color (size 60)',
      paintSource: solidPaint({ color: '#e63232' }),
      paintSourceControls: solidPaintControls({ color: '#e63232' }),
      initialMutate: def => setHardness(setStampSize(def, 60), 0.7),
      controls: [sizeControl(60), hardnessControl(0.7)],
    },
    {
      id: 'linear-h', label: 'Linear gradient — horizontal (size 80)',
      paintSource: linearGradient({
        colorA: '#e63232', colorB: '#326be8', direction: 'horizontal',
      }),
      paintSourceControls: linearGradientControls({
        colorA: '#e63232', colorB: '#326be8', direction: 'horizontal',
      }),
      initialMutate: def => setStampSize(def, 80),
      controls: [sizeControl(80)],
    },
    {
      id: 'linear-v', label: 'Linear gradient — vertical (size 100)',
      paintSource: linearGradient({
        colorA: '#f5e833', colorB: '#33c84d', direction: 'vertical',
      }),
      paintSourceControls: linearGradientControls({
        colorA: '#f5e833', colorB: '#33c84d', direction: 'vertical',
      }),
      initialMutate: def => setStampSize(def, 100),
      controls: [sizeControl(100)],
    },
    {
      id: 'linear-d', label: 'Linear gradient — diagonal (size 100)',
      paintSource: linearGradient({
        colorA: '#9e33ed', colorB: '#f5a533', direction: 'diagonal',
      }),
      paintSourceControls: linearGradientControls({
        colorA: '#9e33ed', colorB: '#f5a533', direction: 'diagonal',
      }),
      initialMutate: def => setStampSize(def, 100),
      controls: [sizeControl(100)],
    },
    {
      id: 'radial', label: 'Radial gradient (size 100)',
      paintSource: radialGradient({ innerColor: '#f5e833', outerColor: '#9e33ed' }),
      paintSourceControls: radialGradientControls({ innerColor: '#f5e833', outerColor: '#9e33ed' }),
      initialMutate: def => setStampSize(def, 100),
      controls: [sizeControl(100)],
    },
    {
      id: 'rainbow', label: 'Rainbow gradient (size 80)',
      paintSource: rainbowGradient(),
      paintSourceControls: rainbowGradientControls(),
      initialMutate: def => setStampSize(def, 80),
      controls: [sizeControl(80)],
    },
  ],
}

// Watercolor — flow at near-zero / default / maximum + wide-brush
// pooling row. Engine [0, 1]; default 0.7 (WATERCOLOR_DEFAULTS). At
// flow=0 the wet sim has no water to move, so the deposit looks
// like a dry brush — start the slider at 0.05 to keep a visible
// reference. The wide row uses a 90 px brush so pooling at high
// flow is actually visible.
labs['watercolor-flow'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'straight',
  tickCount: 30,
  animateDrying: true,
  headline:
    'Watercolor flow controls how much water each stamp seeds. Min (0.05) reads as a dry '
    + 'brush; default (0.7) is the engine baseline; max (1.0) pools and spreads the most. '
    + 'Wide-brush row at the bottom makes pooling at high flow visible. Click "Replay '
    + 'strokes" to re-run drying.',
  strips: [
    sweepStrip('flow-min', 'Flow — near-min (0.05, dry brush)',
      [wcParamSlider('flow', 'Flow', 0.05)],
      def => setMaterialParam(def, 'flow', 0.05)),
    sweepStrip('flow-default', 'Flow — default (0.7)',
      [wcParamSlider('flow', 'Flow', 0.7)],
      def => setMaterialParam(def, 'flow', 0.7)),
    sweepStrip('flow-max', 'Flow — maximum (1.0)',
      [wcParamSlider('flow', 'Flow', 1.0)],
      def => setMaterialParam(def, 'flow', 1.0)),
    {
      id: 'flow-wide-pooling', label: 'Flow 1.0, wide brush (size 90) — pooling',
      initialMutate: def => setStampSize(setMaterialParam(def, 'flow', 1.0), 90),
      controls: [
        sizeControl(90),
        wcParamSlider('flow', 'Flow', 1.0),
      ],
    },
  ],
}

// Watercolor — wetness at near-zero / default / maximum + a
// single-stamp bloom row. Wetness gates diffusion. The single-
// stamp row is the cleanest reading: a single big dab at max
// wetness shows the radial bloom without the confusion of stroke
// motion. Engine [0, 1]; default 0.8 (WATERCOLOR_DEFAULTS).
labs['watercolor-wetness'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'straight',
  tickCount: 35,
  animateDrying: true,
  headline:
    'Wetness gates the wet sim. Low (0.05) keeps the stroke sharp; default (0.8) is the '
    + 'engine baseline; max (1.0) bleeds the most. Bottom row is a single dab at max '
    + 'wetness — the radial bloom is the clearest read of how wetness diffuses pigment.',
  strips: [
    sweepStrip('wetness-min', 'Wetness — near-min (0.05)',
      [wcParamSlider('wetness', 'Wetness', 0.05)],
      def => setMaterialParam(def, 'wetness', 0.05)),
    sweepStrip('wetness-default', 'Wetness — default (0.8)',
      [wcParamSlider('wetness', 'Wetness', 0.8)],
      def => setMaterialParam(def, 'wetness', 0.8)),
    sweepStrip('wetness-max', 'Wetness — maximum (1.0)',
      [wcParamSlider('wetness', 'Wetness', 1.0)],
      def => setMaterialParam(def, 'wetness', 1.0)),
    {
      // No per-strip tickCount — keep the global 35-tick animation
      // active for all strips. A single big stamp at max wetness
      // and 35 ticks is plenty to show a clear radial bloom.
      id: 'wetness-bloom', label: 'Wetness 1.0 — single-stamp bloom',
      stroke: 'single-stamp',
      initialMutate: def => setStampSize(setMaterialParam(def, 'wetness', 1.0), 70),
      controls: [
        sizeControl(70),
        wcParamSlider('wetness', 'Wetness', 1.0),
      ],
    },
  ],
}

// Watercolor — two-axis drying comparison.
//
// Top group: same brush + rate (0.3) baked at 0 / 10 / 30 / 80 ticks
// — shows the SAME deposit at progressive drying times so you can
// see what each tick budget actually buys.
//
// Bottom group: same brush + tick budget (35) at three different
// dryingRate values (0.0 / 0.3 / 1.0) — shows how rate compounds
// with time. Together the two groups triangulate the parameter
// (low rate × few ticks ≈ high rate × many ticks).
//
// strokePattern is `single-stamp` so each row shows ONE deposit's
// drying state; that reads more cleanly than a strip-long stroke
// where pigment migration is mixed up with stroke direction.
labs['watercolor-drying'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'single-stamp',
  // tickCount intentionally omitted at the lab level — strips
  // declare their own tick counts so the lab uses the per-strip
  // bake path and shows a real time progression. animateDrying is
  // disabled in per-strip mode by design.
  headline:
    'Two-axis drying view. Top rows: same brush + rate baked at 0 / 10 / 30 / 80 ticks '
    + '(time progression). Bottom rows: same tick budget (35) at rate 0.0 / 0.3 / 1.0 '
    + '(rate progression). Use a single-stamp pattern so each row shows one dab\'s drying '
    + 'state without stroke-motion artifacts.',
  strips: [
    {
      id: 'drying-0', label: 'Time 0 ticks · rate 0.3 (raw deposit)',
      tickCount: 0,
      initialMutate: def => setStampSize(setMaterialParam(def, 'dryingRate', 0.3), 80),
      controls: [sizeControl(80), wcParamSlider('dryingRate', 'Drying rate', 0.3)],
    },
    {
      id: 'drying-10', label: 'Time 10 ticks · rate 0.3 (early diffusion)',
      tickCount: 10,
      initialMutate: def => setStampSize(setMaterialParam(def, 'dryingRate', 0.3), 80),
      controls: [sizeControl(80), wcParamSlider('dryingRate', 'Drying rate', 0.3)],
    },
    {
      id: 'drying-30', label: 'Time 30 ticks · rate 0.3 (mid drying)',
      tickCount: 30,
      initialMutate: def => setStampSize(setMaterialParam(def, 'dryingRate', 0.3), 80),
      controls: [sizeControl(80), wcParamSlider('dryingRate', 'Drying rate', 0.3)],
    },
    {
      id: 'drying-80', label: 'Time 80 ticks · rate 0.3 (fully dried)',
      tickCount: 80,
      initialMutate: def => setStampSize(setMaterialParam(def, 'dryingRate', 0.3), 80),
      controls: [sizeControl(80), wcParamSlider('dryingRate', 'Drying rate', 0.3)],
    },
    {
      id: 'rate-0', label: 'Time 35 ticks · rate 0.0 (never dries)',
      tickCount: 35,
      initialMutate: def => setStampSize(setMaterialParam(def, 'dryingRate', 0.0), 80),
      controls: [sizeControl(80), wcParamSlider('dryingRate', 'Drying rate', 0.0)],
    },
    {
      id: 'rate-default', label: 'Time 35 ticks · rate 0.3 (default)',
      tickCount: 35,
      initialMutate: def => setStampSize(setMaterialParam(def, 'dryingRate', 0.3), 80),
      controls: [sizeControl(80), wcParamSlider('dryingRate', 'Drying rate', 0.3)],
    },
    {
      id: 'rate-1', label: 'Time 35 ticks · rate 1.0 (dries every tick)',
      tickCount: 35,
      initialMutate: def => setStampSize(setMaterialParam(def, 'dryingRate', 1.0), 80),
      controls: [sizeControl(80), wcParamSlider('dryingRate', 'Drying rate', 1.0)],
    },
  ],
}


// Watercolor — edge darkening + companion rim knobs (rimWidth /
// rimIntensity). Edge darkening is what creates the rim; rimWidth
// and rimIntensity tune the band's crispness and ceiling. The lab
// uses a wide brush (size 80) so the rim has room to render
// without colliding with the opposite edge.
const rimWidthControl = (defaultValue: number): LabControl => ({
  kind: 'slider', id: 'rimWidth', label: 'Rim width',
  min: 0, max: 1, step: 0.01, defaultValue,
  apply: (def, v) => setMaterialParam(def, 'rimWidth', v),
})
const rimIntensityControl = (defaultValue: number): LabControl => ({
  kind: 'slider', id: 'rimIntensity', label: 'Rim intensity',
  min: 0, max: 2, step: 0.01, defaultValue,
  apply: (def, v) => setMaterialParam(def, 'rimIntensity', v),
})

const edgeDarkeningDiagnosticBase = (def: BrushDefinition): BrushDefinition => {
  let next = setStampSize(def, 80)
  next = setMaterialParam(next, 'pigmentLoad', 0.45)
  next = setMaterialParam(next, 'flow', 0.5)
  next = setMaterialParam(next, 'paperGrainStrength', 0)
  next = setMaterialParam(next, 'dryingRate', 0.3)
  return next
}

labs['watercolor-edge-darkening'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'straight',
  tickCount: 60,
  animateDrying: true,
  headline:
    'Edge darkening creates the rim around a stroke. The lab pairs three edgeDarkening '
    + 'values with two companion knobs (rimWidth, rimIntensity) so you can tune the rim '
    + 'character — crisp narrow band vs. softer wider band — not just its strength. Wide '
    + 'brushes give the rim room to render.',
  strips: [
    {
      id: 'edge-min', label: 'edgeDarkening 0.0 (flat wash)',
      initialMutate: def => setMaterialParam(edgeDarkeningDiagnosticBase(def), 'edgeDarkening', 0.0),
      controls: [
        sizeControl(80),
        wcParamSlider('edgeDarkening', 'Edge darkening', 0.0),
        rimWidthControl(0.18),
        rimIntensityControl(1.0),
      ],
    },
    {
      id: 'edge-default', label: 'edgeDarkening 0.1 (default)',
      initialMutate: def => setMaterialParam(edgeDarkeningDiagnosticBase(def), 'edgeDarkening', 0.1),
      controls: [
        sizeControl(80),
        wcParamSlider('edgeDarkening', 'Edge darkening', 0.1),
        rimWidthControl(0.18),
        rimIntensityControl(1.0),
      ],
    },
    {
      id: 'edge-max', label: 'edgeDarkening 1.0, rimIntensity 2.0 (strong rim)',
      initialMutate: def => setMaterialParam(
        setMaterialParam(edgeDarkeningDiagnosticBase(def), 'edgeDarkening', 1.0),
        'rimIntensity', 2.0,
      ),
      controls: [
        sizeControl(80),
        wcParamSlider('edgeDarkening', 'Edge darkening', 1.0),
        rimWidthControl(0.12),
        rimIntensityControl(2.0),
      ],
    },
    {
      id: 'edge-narrow-rim', label: 'edgeDarkening 0.8, narrow rimWidth (0.05)',
      initialMutate: def => setMaterialParam(
        setMaterialParam(
          setMaterialParam(edgeDarkeningDiagnosticBase(def), 'edgeDarkening', 0.8),
          'rimWidth', 0.05,
        ),
        'rimIntensity', 1.8,
      ),
      controls: [
        sizeControl(80),
        wcParamSlider('edgeDarkening', 'Edge darkening', 0.8),
        rimWidthControl(0.05),
        rimIntensityControl(1.8),
      ],
    },
    {
      id: 'edge-wide-rim', label: 'edgeDarkening 0.6, wide rimWidth (0.4)',
      initialMutate: def => setMaterialParam(
        setMaterialParam(edgeDarkeningDiagnosticBase(def), 'edgeDarkening', 0.6),
        'rimWidth', 0.4,
      ),
      controls: [
        sizeControl(80),
        wcParamSlider('edgeDarkening', 'Edge darkening', 0.6),
        rimWidthControl(0.4),
        rimIntensityControl(1.0),
      ],
    },
  ],
}

// Paper / surface — paper grain at minimum / default / maximum.
// Engine convention is [0, 1]; default 0.5 (WATERCOLOR_DEFAULTS).
// Paper / surface — exposes the actual paper material knobs
// (paperId, paperScale, absorbency, paperTooth) per row, with each
// row seeded to a different paper preset so you can compare them
// while tuning each one. Brush.size + opacity are NOT the right
// thing to tune here; paper is the property under test.
const paperIdControl: LabControl = {
  kind: 'select', id: 'paperId', label: 'Paper id',
  options: [
    { value: 'cold-press-140', label: 'Cold press 140' },
    { value: 'hot-press-140', label: 'Hot press 140' },
    { value: 'rough-300', label: 'Rough 300' },
    { value: 'synthetic-smooth', label: 'Synthetic smooth' },
  ],
  defaultValue: 'cold-press-140',
  apply: (def, v) => setMaterialParam(def, 'paperId', v),
}

const paperScaleControl: LabControl = {
  kind: 'slider', id: 'paperScale', label: 'Paper scale',
  min: 0.25, max: 4, step: 0.05, defaultValue: 1,
  apply: (def, v) => setMaterialParam(def, 'paperScale', v),
}

const paperGrainStrengthControl = (defaultValue: number): LabControl => ({
  kind: 'slider', id: 'paperGrainStrength', label: 'Grain strength',
  min: 0, max: 1, step: 0.01, defaultValue,
  apply: (def, v) => setMaterialParam(def, 'paperGrainStrength', v),
})

const paperToothControl: LabControl = {
  kind: 'slider', id: 'paperTooth', label: 'Paper tooth',
  min: 0, max: 1, step: 0.01, defaultValue: 0,
  apply: (def, v) => setMaterialParam(def, 'paperTooth', v),
}

const absorbencyControl: LabControl = {
  kind: 'slider', id: 'absorbency', label: 'Absorbency',
  min: 0, max: 1, step: 0.01, defaultValue: 0.5,
  apply: (def, v) => setMaterialParam(def, 'absorbency', v),
}

labs['paper-surface'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'straight',
  stripHeight: 130,
  tickCount: 30,
  animateDrying: true,
  headline:
    'Each row shows a different paper preset on a wide brush so the grain has room to read. '
    + 'Per-row controls expose the real paper knobs: paperId, paperScale, paperGrainStrength, '
    + 'paperTooth, absorbency. The bottom row uses a curving stroke on rough paper — paper '
    + 'grain should stay fixed to the canvas (not follow the stroke); if it follows, the '
    + 'mapping wiring is broken.',
  strips: [
    {
      id: 'paper-hot', label: 'Hot press 140 (smoothest)',
      initialMutate: def => setStampSize(
        setMaterialParam(setMaterialParam(def, 'paperId', 'hot-press-140'), 'paperGrainStrength', 0.4),
        70,
      ),
      controls: [
        sizeControl(70),
        { ...paperIdControl, defaultValue: 'hot-press-140' },
        paperScaleControl,
        paperGrainStrengthControl(0.4),
        paperToothControl,
        absorbencyControl,
      ],
    },
    {
      id: 'paper-cold', label: 'Cold press 140 (default)',
      initialMutate: def => setStampSize(
        setMaterialParam(setMaterialParam(def, 'paperId', 'cold-press-140'), 'paperGrainStrength', 0.6),
        70,
      ),
      controls: [
        sizeControl(70),
        { ...paperIdControl, defaultValue: 'cold-press-140' },
        paperScaleControl,
        paperGrainStrengthControl(0.6),
        paperToothControl,
        absorbencyControl,
      ],
    },
    {
      id: 'paper-rough', label: 'Rough 300 (heaviest grain)',
      initialMutate: def => setStampSize(
        setMaterialParam(setMaterialParam(def, 'paperId', 'rough-300'), 'paperGrainStrength', 0.95),
        70,
      ),
      controls: [
        sizeControl(70),
        { ...paperIdControl, defaultValue: 'rough-300' },
        paperScaleControl,
        paperGrainStrengthControl(0.95),
        paperToothControl,
        absorbencyControl,
      ],
    },
    {
      id: 'paper-synthetic', label: 'Synthetic smooth',
      initialMutate: def => setStampSize(
        setMaterialParam(setMaterialParam(def, 'paperId', 'synthetic-smooth'), 'paperGrainStrength', 0.2),
        70,
      ),
      controls: [
        sizeControl(70),
        { ...paperIdControl, defaultValue: 'synthetic-smooth' },
        paperScaleControl,
        paperGrainStrengthControl(0.2),
        paperToothControl,
        absorbencyControl,
      ],
    },
    {
      id: 'paper-rough-scurve', label: 'Rough 300, curving stroke (grain should stay fixed)',
      stroke: 'scurve',
      initialMutate: def => setStampSize(
        setMaterialParam(setMaterialParam(def, 'paperId', 'rough-300'), 'paperGrainStrength', 0.95),
        70,
      ),
      controls: [
        sizeControl(70),
        { ...paperIdControl, defaultValue: 'rough-300' },
        paperScaleControl,
        paperGrainStrengthControl(0.95),
      ],
    },
    {
      id: 'paper-tooth-channel', label: 'Cold press, paperTooth 0.7 (channelized flow)',
      initialMutate: def => setStampSize(
        setMaterialParam(
          setMaterialParam(setMaterialParam(def, 'paperId', 'cold-press-140'), 'paperTooth', 0.7),
          'paperGrainStrength', 0.6,
        ),
        70,
      ),
      controls: [
        sizeControl(70),
        { ...paperIdControl, defaultValue: 'cold-press-140' },
        paperGrainStrengthControl(0.6),
        { ...paperToothControl, defaultValue: 0.7 },
        absorbencyControl,
      ],
    },
  ],
}

// Eraser / composite / history — opacity at minimum / default / maximum.
// Engine convention is [0, 1].
// Eraser / composite — exposes brush.stamp.opacity, brush.composite.
// strokeOpacity, and brush.composite.blendMode per row. Real
// erase-mode strokes still require the Canvas tab.
const setStrokeOpacity = (def: BrushDefinition, value: number): BrushDefinition => ({
  ...def,
  composite: { ...(def.composite ?? {}), strokeOpacity: value },
})

const setBlendMode = (def: BrushDefinition, value: string): BrushDefinition => ({
  ...def,
  composite: { ...(def.composite ?? {}), blendMode: value },
})

const blendModeControl: LabControl = {
  kind: 'select', id: 'blendMode', label: 'Blend mode',
  options: [
    { value: 'normal', label: 'Normal' },
    { value: 'multiply', label: 'Multiply' },
    { value: 'screen', label: 'Screen' },
    { value: 'darken', label: 'Darken' },
    { value: 'lighten', label: 'Lighten' },
    { value: 'destination-out', label: 'Destination-out (erase)' },
  ],
  defaultValue: 'normal', apply: setBlendMode,
}

const strokeOpacityControl = (defaultValue: number): LabControl => ({
  kind: 'slider', id: 'strokeOpacity', label: 'Stroke opacity',
  min: 0, max: 1, step: 0.01, defaultValue, apply: setStrokeOpacity,
})

// Each row paints an UNDERLAY stroke first (a wide soft warm wash)
// then draws the test stroke on top with the configured blend mode
// — so the user actually sees how multiply / screen / destination-
// out interact with existing pixels. Without the underlay every row
// would look identical because there's nothing to blend against.
const blendUnderlay = {
  // Soft horizontal gradient under every blend strip so the test
  // stroke has color to interact with. Uses a very wide brush so
  // the underlay covers the whole strip, not just a thin line.
  paint: (rect: { x: number; y: number; width: number; height: number }) => ({
    kind: 'linear-gradient' as const,
    from: { x: rect.x, y: rect.y + rect.height / 2 },
    to: { x: rect.x + rect.width, y: rect.y + rect.height / 2 },
    stops: [
      { offset: 0, color: { r: 0.95, g: 0.85, b: 0.55, a: 1 } },
      { offset: 1, color: { r: 0.55, g: 0.85, b: 0.95, a: 1 } },
    ],
  }),
  brushMutate: (def: BrushDefinition): BrushDefinition =>
    setStampSize(setHardness(setStampOpacity(def, 1.0), 0.3), 90),
  strokeShape: 'straight' as const,
}

// Stripes underlay — the test stroke sits on top of vertical
// stripes so multiply / darken visibly remap each color band
// independently. Useful contrast against the gradient underlay.
const stripesUnderlay: import('./lab-types.js').LabUnderlay = {
  paint: () => ({
    kind: 'procedural-pattern',
    pattern: 'stripes',
    foreground: { r: 0.95, g: 0.85, b: 0.55, a: 1 },
    background: { r: 0.55, g: 0.85, b: 0.95, a: 1 },
    size: 14,
    spacing: 28,
    opacity: 1,
  }),
  brushMutate: (def: BrushDefinition): BrushDefinition =>
    setStampSize(setHardness(setStampOpacity(def, 1.0), 0.3), 90),
  strokeShape: 'straight' as const,
}

// Solid mid-gray underlay — for darken / lighten where you want a
// neutral substrate to compare each blend's clamp behavior.
const solidGrayUnderlay: import('./lab-types.js').LabUnderlay = {
  paint: () => ({ kind: 'solid', color: { r: 0.65, g: 0.65, b: 0.7, a: 1 } }),
  brushMutate: (def: BrushDefinition): BrushDefinition =>
    setStampSize(setHardness(setStampOpacity(def, 1.0), 0.2), 90),
  strokeShape: 'straight' as const,
}

labs['eraser-composite-history'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  stripHeight: 120,
  headline:
    'Each row paints an underlay first (gradient / stripes / mid-gray), then draws the test '
    + 'stroke on top with the configured blend mode — so multiply / screen / darken / lighten / '
    + 'destination-out actually have something to blend against. Tune stamp opacity, strokeOpacity, '
    + 'and blendMode per row.',
  strips: [
    {
      id: 'normal-low', label: 'Normal blend, low opacity (over gradient)',
      underlay: blendUnderlay,
      initialMutate: def => setStampOpacity(setBlendMode(def, 'normal'), 0.2),
      controls: [opacityControl(0.2), strokeOpacityControl(1.0), blendModeControl],
    },
    {
      id: 'normal-stroke-opacity', label: 'Normal blend, strokeOpacity 0.4 (over gradient)',
      underlay: blendUnderlay,
      initialMutate: def => setStrokeOpacity(setStampOpacity(setBlendMode(def, 'normal'), 1.0), 0.4),
      controls: [opacityControl(1.0), strokeOpacityControl(0.4), blendModeControl],
    },
    {
      id: 'multiply-gradient', label: 'Multiply (darkens underlay) — gradient',
      underlay: blendUnderlay,
      initialMutate: def => setStampOpacity(setBlendMode(def, 'multiply'), 1.0),
      controls: [
        opacityControl(1.0),
        strokeOpacityControl(1.0),
        { ...blendModeControl, defaultValue: 'multiply' },
      ],
    },
    {
      id: 'multiply-stripes', label: 'Multiply on stripes pattern',
      underlay: stripesUnderlay,
      initialMutate: def => setStampOpacity(setBlendMode(def, 'multiply'), 1.0),
      controls: [
        opacityControl(1.0),
        strokeOpacityControl(1.0),
        { ...blendModeControl, defaultValue: 'multiply' },
      ],
    },
    {
      id: 'screen', label: 'Screen (lightens underlay) — gradient',
      underlay: blendUnderlay,
      initialMutate: def => setStampOpacity(setBlendMode(def, 'screen'), 1.0),
      controls: [
        opacityControl(1.0),
        strokeOpacityControl(1.0),
        { ...blendModeControl, defaultValue: 'screen' },
      ],
    },
    {
      id: 'darken', label: 'Darken (channel-min) — gray',
      underlay: solidGrayUnderlay,
      initialMutate: def => setStampOpacity(setBlendMode(def, 'darken'), 1.0),
      controls: [
        opacityControl(1.0),
        strokeOpacityControl(1.0),
        { ...blendModeControl, defaultValue: 'darken' },
      ],
    },
    {
      id: 'lighten', label: 'Lighten (channel-max) — gray',
      underlay: solidGrayUnderlay,
      initialMutate: def => setStampOpacity(setBlendMode(def, 'lighten'), 1.0),
      controls: [
        opacityControl(1.0),
        strokeOpacityControl(1.0),
        { ...blendModeControl, defaultValue: 'lighten' },
      ],
    },
    {
      id: 'erase', label: 'Destination-out (erase) — gradient',
      underlay: blendUnderlay,
      initialMutate: def => setStampOpacity(setBlendMode(def, 'destination-out'), 1.0),
      controls: [
        opacityControl(1.0),
        strokeOpacityControl(1.0),
        { ...blendModeControl, defaultValue: 'destination-out' },
      ],
    },
    {
      id: 'erase-pattern', label: 'Destination-out on stripes (erase pattern)',
      underlay: stripesUnderlay,
      initialMutate: def => setStampOpacity(setBlendMode(def, 'destination-out'), 1.0),
      controls: [
        opacityControl(1.0),
        strokeOpacityControl(1.0),
        { ...blendModeControl, defaultValue: 'destination-out' },
      ],
    },
  ],
}

// Custom tip — show how brush silhouette + PaintSource layer
// together. The shape comes from the round brush (custom tip
// uploads still happen on the canvas tab) but PaintSource demos
// here let the user feel how alpha + paint stack.
// Custom tip / shape — exposes brush.shape knobs (aspect ratio,
// rotation, random rotation). Custom tip *uploads* still happen on
// the Canvas tab, but shape rotation / aspect are tunable here.
const setShapeAspect = (def: BrushDefinition, value: number): BrushDefinition => ({
  ...def, shape: { ...def.shape, aspectRatio: value },
})
const setShapeRotation = (def: BrushDefinition, valueDeg: number): BrushDefinition => ({
  ...def, shape: { ...def.shape, rotation: (valueDeg * Math.PI) / 180 },
})
const setShapeRandomRotation = (def: BrushDefinition, value: boolean): BrushDefinition => ({
  ...def, shape: { ...def.shape, randomRotation: value },
})
const setCustomTip = (def: BrushDefinition): BrushDefinition => ({
  ...def,
  shape: { ...def.shape, kind: 'custom', assetRef: 'demo-star' },
})

const aspectControl: LabControl = {
  kind: 'slider', id: 'aspect', label: 'Aspect ratio',
  min: 0.1, max: 4, step: 0.05, defaultValue: 1, apply: setShapeAspect,
}
const shapeRotationControl: LabControl = {
  kind: 'slider', id: 'shapeRotation', label: 'Tip rotation',
  min: 0, max: 360, step: 1, defaultValue: 0, unit: '°', apply: setShapeRotation,
}
const shapeRandomRotationControl: LabControl = {
  kind: 'toggle', id: 'shapeRandomRotation', label: 'Random rotation',
  defaultValue: false, apply: setShapeRandomRotation,
}

labs['custom-tip'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  stripHeight: 130,
  headline:
    'Each row exposes the brush.shape knobs (aspect ratio, rotation, random rotation). The '
    + 'top single-stamp row shows the tip silhouette in isolation — best read of how rotation '
    + 'and aspect combine. The stroke rows below use a straight pattern so the rotation '
    + 'is unambiguously visible (a curving stroke would re-orient via path tangent and obscure '
    + 'the static rotation knob). Custom-tip uploads still happen on the Canvas tab.',
  strips: [
    {
      id: 'silhouette-tall', label: 'Custom star — tall single stamp (aspect 0.3, 0°)',
      stroke: 'single-stamp',
      initialMutate: def => setShapeAspect(setShapeRotation(setStampSize(setCustomTip(def), 48), 0), 0.3),
      controls: [
        sizeControl(48),
        { ...aspectControl, defaultValue: 0.3 },
        shapeRotationControl,
      ],
    },
    {
      id: 'silhouette-flat', label: 'Custom star — flat single stamp (aspect 2.5, 0°)',
      stroke: 'single-stamp',
      initialMutate: def => setShapeAspect(setShapeRotation(setStampSize(setCustomTip(def), 48), 0), 2.5),
      controls: [
        sizeControl(48),
        { ...aspectControl, defaultValue: 2.5 },
        shapeRotationControl,
      ],
    },
    {
      id: 'silhouette-rotated', label: 'Custom star — flat + 45° rotation',
      stroke: 'single-stamp',
      initialMutate: def => setShapeAspect(setShapeRotation(setStampSize(setCustomTip(def), 48), 45), 2.5),
      controls: [
        sizeControl(48),
        { ...aspectControl, defaultValue: 2.5 },
        { ...shapeRotationControl, defaultValue: 45 },
      ],
    },
    {
      id: 'round-default', label: 'Custom star stroke (aspect 1)',
      initialMutate: def => setShapeAspect(setCustomTip(def), 1),
      controls: [sizeControl(40), aspectControl, shapeRotationControl],
    },
    {
      id: 'tall-stroke', label: 'Custom star tall stroke (aspect 0.3)',
      initialMutate: def => setShapeAspect(setShapeRotation(setCustomTip(def), 0), 0.3),
      controls: [
        sizeControl(40),
        { ...aspectControl, defaultValue: 0.3 },
        shapeRotationControl,
      ],
    },
    {
      id: 'flat-rotated-stroke', label: 'Custom star flat stroke (aspect 2.5, rotated 30°)',
      initialMutate: def => setShapeAspect(setShapeRotation(setCustomTip(def), 30), 2.5),
      controls: [
        sizeControl(40),
        { ...aspectControl, defaultValue: 2.5 },
        { ...shapeRotationControl, defaultValue: 30 },
      ],
    },
    {
      id: 'rainbow-rotated', label: 'Custom star rotated × rainbow PaintSource',
      paintSource: rainbowGradient(),
      paintSourceControls: rainbowGradientControls(),
      initialMutate: def => setShapeAspect(setShapeRotation(setCustomTip(def), 45), 1.5),
      controls: [
        sizeControl(40),
        { ...aspectControl, defaultValue: 1.5 },
        { ...shapeRotationControl, defaultValue: 45 },
      ],
    },
    {
      // Random rotation reads best with loose spacing so each
      // individual stamp is visible.
      id: 'random-rotation', label: 'Random rotation per stamp (loose spacing)',
      initialMutate: def => setSpacing(
        setShapeRandomRotation(setShapeAspect(setCustomTip(def), 1.8), true),
        0.5,
      ),
      controls: [
        sizeControl(36),
        { ...aspectControl, defaultValue: 1.8 },
        { ...shapeRandomRotationControl, defaultValue: true },
        { ...spacingControl(0.5) },
      ],
    },
  ],
}

// Pattern PaintSource — every built-in procedural pattern with its
// real tunable parameters: foreground / background colors, pattern-
// local size, tile spacing, rotation, opacity, and repeat mode.
// Brushes are wider here so the pattern's tile structure has room to
// be visible inside the stroke band, not just smeared along its
// length. The bottom row uses a curving stroke on the same pattern
// so the user can confirm the pattern stays document-fixed (not
// stroke-following).
labs['paintsource-pattern-image'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  stripHeight: 130,
  headline:
    'Each row is a real procedural-pattern PaintSource stroke on a wide brush so the tile '
    + 'structure is visible. PaintSource controls below each row expose pattern foreground / '
    + 'background, pattern-local size, tile spacing, rotation, opacity, and repeat. Image '
    + 'PaintSources still require an upload on the Canvas tab.\n\n'
    + 'Note: paper-grain ignores size and spacing — the controls render but have no effect '
    + 'on that pattern. Stars use spacing for tile period.',
  strips: [
    {
      id: 'dots', label: 'Dots — wide brush (size 80)',
      paintSource: proceduralPattern('dots', { foreground: '#202020', size: 5, spacing: 18 }),
      paintSourceControls: proceduralPatternControls({
        pattern: 'dots', foreground: '#202020', size: 5, spacing: 18,
        includePatternSelect: false,
      }),
      initialMutate: def => setStampSize(def, 80),
      controls: [sizeControl(80)],
    },
    {
      id: 'stripes', label: 'Stripes — wide brush',
      paintSource: proceduralPattern('stripes', { foreground: '#326be8', size: 6, spacing: 16 }),
      paintSourceControls: proceduralPatternControls({
        pattern: 'stripes', foreground: '#326be8', size: 6, spacing: 16,
        includePatternSelect: false,
      }),
      initialMutate: def => setStampSize(def, 80),
      controls: [sizeControl(80)],
    },
    {
      id: 'checker', label: 'Checker — wide brush',
      paintSource: proceduralPattern('checker', { foreground: '#101010', size: 10 }),
      paintSourceControls: proceduralPatternControls({
        pattern: 'checker', foreground: '#101010', size: 10,
        includePatternSelect: false,
      }),
      initialMutate: def => setStampSize(def, 80),
      controls: [sizeControl(80)],
    },
    {
      id: 'stars', label: 'Stars — wide brush',
      paintSource: proceduralPattern('stars', { foreground: '#f5a533', size: 8, spacing: 26 }),
      paintSourceControls: proceduralPatternControls({
        pattern: 'stars', foreground: '#f5a533', size: 8, spacing: 26,
        includePatternSelect: false,
      }),
      initialMutate: def => setStampSize(def, 80),
      controls: [sizeControl(80)],
    },
    {
      id: 'paper-grain', label: 'Paper-grain (size + spacing ignored)',
      paintSource: proceduralPattern('paper-grain', { foreground: '#4d33a6' }),
      paintSourceControls: proceduralPatternControls({
        pattern: 'paper-grain', foreground: '#4d33a6',
        includePatternSelect: false,
      }),
      initialMutate: def => setStampSize(def, 80),
      controls: [sizeControl(80)],
    },
    {
      id: 'stripes-scurve', label: 'Stripes — curving stroke (pattern stays document-fixed)',
      stroke: 'scurve',
      paintSource: proceduralPattern('stripes', { foreground: '#326be8', size: 6, spacing: 16, angle: 30 }),
      paintSourceControls: proceduralPatternControls({
        pattern: 'stripes', foreground: '#326be8', size: 6, spacing: 16, angle: 30,
        includePatternSelect: false,
      }),
      initialMutate: def => setStampSize(def, 80),
      controls: [sizeControl(80)],
    },
  ],
}

// Sampling spaces — same rainbow PaintSource rendered three ways
// (document / stroke / stamp). The visual signature differs per
// mode: document is canvas-fixed, stroke flows along the stroke,
// stamp resets each footprint. Plus a stripes pattern in stamp
// space so the per-stamp reset is obvious.
labs['sampling-spaces'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  stripHeight: 130,
  headline:
    'Same PaintSource sampled three different ways: Document (pinned to canvas), Stroke '
    + '(flows along stroke direction), Stamp (resets inside each footprint). Brushes are wider '
    + 'so the per-stamp variation in stamp-space rows is visible. The bottom row is a single '
    + 'big dab in stamp space — the gradient inside one footprint is the cleanest read of how '
    + 'stamp sampling works.',
  strips: [
    {
      id: 'rainbow-doc', label: 'Rainbow — document (canvas-fixed)',
      paintSource: rainbowGradient(),
      paintSourceControls: rainbowGradientControls(),
      samplingSpace: 'document',
      initialMutate: def => setStampSize(def, 70),
      controls: [sizeControl(70), spacingControl(0.18)],
    },
    {
      id: 'rainbow-stroke', label: 'Rainbow — stroke (flows with path)',
      paintSource: rainbowGradient(),
      paintSourceControls: rainbowGradientControls(),
      samplingSpace: 'stroke',
      initialMutate: def => setStampSize(def, 70),
      controls: [sizeControl(70), spacingControl(0.18)],
    },
    {
      id: 'rainbow-stamp', label: 'Rainbow — stamp (resets per dab)',
      paintSource: rainbowGradient(),
      paintSourceControls: rainbowGradientControls(),
      samplingSpace: 'stamp',
      initialMutate: def => setStampSize(def, 70),
      controls: [sizeControl(70), spacingControl(0.4)],
    },
    {
      id: 'rainbow-stamp-single', label: 'Rainbow — stamp · single dab (gradient inside one footprint)',
      stroke: 'single-stamp',
      paintSource: rainbowGradient(),
      paintSourceControls: rainbowGradientControls(),
      samplingSpace: 'stamp',
      initialMutate: def => setStampSize(def, 110),
      controls: [sizeControl(110)],
    },
    {
      id: 'stripes-doc', label: 'Stripes — document',
      paintSource: proceduralPattern('stripes', { foreground: '#326be8', size: 6, spacing: 16 }),
      paintSourceControls: proceduralPatternControls({
        pattern: 'stripes', foreground: '#326be8', size: 6, spacing: 16,
        includePatternSelect: false,
      }),
      samplingSpace: 'document',
      initialMutate: def => setStampSize(def, 70),
      controls: [sizeControl(70), spacingControl(0.18)],
    },
    {
      id: 'stripes-stamp', label: 'Stripes — stamp (pattern resets each dab)',
      paintSource: proceduralPattern('stripes', { foreground: '#326be8', size: 6, spacing: 16 }),
      paintSourceControls: proceduralPatternControls({
        pattern: 'stripes', foreground: '#326be8', size: 6, spacing: 16,
        includePatternSelect: false,
      }),
      samplingSpace: 'stamp',
      initialMutate: def => setStampSize(def, 70),
      controls: [sizeControl(70), spacingControl(0.45)],
    },
  ],
}

// Constraints / regions — actual region clipping is canvas-tab
// driven. The lab paints a vertical-stripes underlay across the
// strip so the user has a visual reference for "where a region
// boundary would fall" — when this lab gains real constraint
// support, the test stroke will respect the boundary; today the
// stroke simply runs over the marker.
const regionBoundaryUnderlay: import('./lab-types.js').LabUnderlay = {
  paint: () => ({
    kind: 'procedural-pattern',
    pattern: 'stripes',
    foreground: { r: 0.85, g: 0.85, b: 0.85, a: 1 },
    background: { r: 0.97, g: 0.97, b: 0.97, a: 1 },
    size: 1,
    spacing: 240,
    angle: Math.PI / 2,
    opacity: 1,
  }),
  brushMutate: (def: BrushDefinition): BrushDefinition =>
    setStampSize(setHardness(setStampOpacity(def, 1.0), 0.6), 110),
  strokeShape: 'straight' as const,
}

labs['constraints-regions'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  stripHeight: 130,
  headline:
    'V1 lab limitation: real region clipping happens on the Canvas tab (mask demo, coloring '
    + 'page). These strips paint a faint two-band underlay so you have a visible reference for '
    + 'where a region boundary would fall — preview what each PaintSource would look like '
    + 'inside vs. outside that boundary.',
  strips: [
    {
      id: 'solid-stroke', label: 'Solid (boundary marker behind)',
      underlay: regionBoundaryUnderlay,
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'rainbow-stroke', label: 'Rainbow PaintSource (boundary marker behind)',
      paintSource: rainbowGradient(),
      paintSourceControls: rainbowGradientControls(),
      underlay: regionBoundaryUnderlay,
      initialMutate: def => setStampSize(def, 60),
      controls: [sizeControl(60), opacityControl(1)],
    },
    {
      id: 'pattern-stroke', label: 'Stripes PaintSource (boundary marker behind)',
      paintSource: proceduralPattern('stripes', { foreground: '#326be8', size: 5, spacing: 14 }),
      paintSourceControls: proceduralPatternControls({
        pattern: 'stripes', foreground: '#326be8', size: 5, spacing: 14,
        includePatternSelect: false,
      }),
      underlay: regionBoundaryUnderlay,
      initialMutate: def => setStampSize(def, 60),
      controls: [sizeControl(60), opacityControl(1)],
    },
    {
      id: 'rainbow-stroke-sample', label: 'Rainbow + stroke sampling (would land inside a region)',
      paintSource: rainbowGradient(),
      paintSourceControls: rainbowGradientControls(),
      samplingSpace: 'stroke',
      underlay: regionBoundaryUnderlay,
      initialMutate: def => setStampSize(def, 60),
      controls: [sizeControl(60), opacityControl(1)],
    },
  ],
}

// ---- Phase 2 — interactions ---------------------------------------------

// PaintSource × brush texture — the "color stays put, texture
// modulates coverage" check. Each row exposes texture scale +
// mapping (document / per-stroke / per-stamp) so the user can
// confirm that flipping the mapping changes only the spatial layout
// of the texture, not the color. Final row uses pressure-ramp to
// confirm pressure dynamics layer cleanly on top.
const paintSourceTextureBrush = (
  def: BrushDefinition,
  kind: string,
  size: number,
): BrushDefinition => setTextureScale(
  setSpacing(setStampSize(setTextureKind(def, kind), size), 0.45),
  0.45,
)

const paintSourceTextureControls = (size: number): readonly LabControl[] => [
  sizeControl(size),
  spacingControl(0.45),
  { ...textureScaleControl, defaultValue: 0.45 },
  { ...textureMappingControl, defaultValue: 'per-stamp' },
]

labs['paintsource-plus-brush-texture'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  stripHeight: 120,
  headline:
    'PaintSource controls color, brush texture controls coverage. Tune each row\'s texture '
    + 'scale + mapping; rainbow should survive grain / chalk / canvas holes without re-tinting. '
    + 'Final row uses pressure-ramp to confirm pressure dynamics + texture + rainbow layer cleanly.',
  strips: [
    sweepStrip('solid-grain', 'Solid + grain',
      paintSourceTextureControls(60),
      def => paintSourceTextureBrush(def, 'grain', 60)),
    {
      id: 'rainbow-grain', label: 'Rainbow + grain',
      paintSource: rainbowGradient(),
      initialMutate: def => paintSourceTextureBrush(def, 'grain', 60),
      controls: paintSourceTextureControls(60),
    },
    {
      id: 'rainbow-chalk', label: 'Rainbow + chalk',
      paintSource: rainbowGradient(),
      initialMutate: def => paintSourceTextureBrush(def, 'chalk', 60),
      controls: paintSourceTextureControls(60),
    },
    {
      id: 'rainbow-canvas', label: 'Rainbow + canvas',
      paintSource: rainbowGradient(),
      initialMutate: def => paintSourceTextureBrush(def, 'canvas', 60),
      controls: paintSourceTextureControls(60),
    },
    {
      id: 'rainbow-grain-pressure', label: 'Rainbow + grain — pressure ramp',
      stroke: 'pressure-ramp',
      paintSource: rainbowGradient(),
      initialMutate: def => paintSourceTextureBrush(def, 'grain', 80),
      controls: paintSourceTextureControls(80),
    },
  ],
}

// PaintSource × sampling space — wider brush for stamp-space rows
// + single-stamp variant so the per-dab pattern is unambiguous.
labs['paintsource-plus-sampling-space'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  stripHeight: 130,
  headline:
    'Same dynamic PaintSource sampled three ways. Document = pinned to canvas (curving stroke '
    + 'should stay on the same color field); Stroke = flows along the path; Stamp = resets per '
    + 'dab. Single-dab row at the bottom shows the gradient inside ONE footprint — the cleanest '
    + 'read of stamp sampling.',
  strips: [
    {
      id: 'rainbow-doc', label: 'Rainbow — document (curving stroke)',
      paintSource: rainbowGradient(), samplingSpace: 'document',
      initialMutate: def => setStampSize(def, 70),
      controls: [sizeControl(70)],
    },
    {
      id: 'rainbow-stroke', label: 'Rainbow — stroke (flows with path)',
      paintSource: rainbowGradient(), samplingSpace: 'stroke',
      initialMutate: def => setStampSize(def, 70),
      controls: [sizeControl(70)],
    },
    {
      id: 'rainbow-stamp', label: 'Rainbow — stamp (resets per dab, loose spacing)',
      paintSource: rainbowGradient(), samplingSpace: 'stamp',
      initialMutate: def => setSpacing(setStampSize(def, 70), 0.5),
      controls: [sizeControl(70), spacingControl(0.5)],
    },
    {
      id: 'rainbow-stamp-single', label: 'Rainbow — stamp · single dab (gradient inside one footprint)',
      stroke: 'single-stamp',
      paintSource: rainbowGradient(), samplingSpace: 'stamp',
      initialMutate: def => setStampSize(def, 110),
      controls: [sizeControl(110)],
    },
    {
      id: 'stripes-stamp', label: 'Stripes — stamp',
      paintSource: proceduralPattern('stripes', { foreground: '#326be8', size: 6, spacing: 16 }),
      samplingSpace: 'stamp',
      initialMutate: def => setStampSize(def, 70),
      controls: [sizeControl(70), spacingControl(0.45)],
    },
  ],
}

// Watercolor × PaintSource — does pigment variation survive the
// deposit + wet ticks? Brushes are wider (size 60+) so the gradient
// extent is visible after the sim has had a chance to migrate
// pigment. Final row is pressure-ramp so the user sees gradient +
// pressure dynamics layer cleanly in watercolor.
labs['watercolor-plus-paintsource'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'straight',
  stripHeight: 130,
  tickCount: 30,
  animateDrying: true,
  headline:
    'Watercolor consumes PaintSource as pigment. After the wet sim ticks, rainbow / gradient '
    + 'rows should still vary — if any row collapses to one color, the deposit fell back to a '
    + 'representative color and the per-pixel pigment path is broken. Pressure-ramp row at the '
    + 'bottom confirms gradient + pressure layer cleanly.',
  strips: [
    {
      id: 'solid-baseline', label: 'Solid (baseline, size 60)',
      strokeColor: { r: 0.30, g: 0.20, b: 0.65, a: 1 },
      initialMutate: def => setStampSize(def, 60),
      controls: [sizeControl(60), opacityControl(1)],
    },
    {
      id: 'wc-rainbow', label: 'Rainbow watercolor (size 70)',
      paintSource: rainbowGradient(),
      initialMutate: def => setStampSize(def, 70),
      controls: [sizeControl(70), opacityControl(1)],
    },
    {
      id: 'wc-vgrad', label: 'Vertical gradient watercolor (size 90)',
      paintSource: linearGradient({ colorA: '#f5e833', colorB: '#33c84d', direction: 'vertical' }),
      initialMutate: def => setStampSize(def, 90),
      controls: [sizeControl(90), opacityControl(1)],
    },
    {
      id: 'wc-radial', label: 'Radial gradient watercolor (size 90)',
      paintSource: radialGradient({ innerColor: '#f5e833', outerColor: '#9e33ed' }),
      initialMutate: def => setStampSize(def, 90),
      controls: [sizeControl(90), opacityControl(1)],
    },
    {
      id: 'wc-rainbow-pressure', label: 'Rainbow watercolor — pressure ramp',
      stroke: 'pressure-ramp',
      paintSource: rainbowGradient(),
      initialMutate: def => setStampSize(def, 80),
      controls: [sizeControl(80), opacityControl(1)],
    },
  ],
}

// Watercolor × brush texture × paper — paper grain levels + a row
// per paper preset so the user sees both axes (strength slider and
// preset choice) interacting with the brush's grain texture.
labs['watercolor-plus-brush-texture-plus-paper'] = {
  basePresetId: 'preset-watercolor-grain',
  layer: 'watercolor',
  strokePattern: 'straight',
  stripHeight: 130,
  tickCount: 30,
  animateDrying: true,
  headline:
    'Watercolor brush with grain texture on different paper presets. Brush grain follows '
    + 'the stroke; paper grain stays document-fixed. Top three rows vary paper grain '
    + 'STRENGTH on cold press; bottom three vary the paper PRESET so you can compare hot '
    + 'press / cold press / rough side-by-side at the same strength.',
  strips: [
    {
      id: 'cold-light', label: 'Cold press · paperGrain 0.2 (light)',
      initialMutate: def => setStampSize(setMaterialParam(setMaterialParam(def, 'paperId', 'cold-press-140'), 'paperGrainStrength', 0.2), 70),
      controls: [sizeControl(70), paperGrainStrengthControl(0.2)],
    },
    {
      id: 'cold-medium', label: 'Cold press · paperGrain 0.6 (medium)',
      initialMutate: def => setStampSize(setMaterialParam(setMaterialParam(def, 'paperId', 'cold-press-140'), 'paperGrainStrength', 0.6), 70),
      controls: [sizeControl(70), paperGrainStrengthControl(0.6)],
    },
    {
      id: 'cold-heavy', label: 'Cold press · paperGrain 0.95 (heavy)',
      initialMutate: def => setStampSize(setMaterialParam(setMaterialParam(def, 'paperId', 'cold-press-140'), 'paperGrainStrength', 0.95), 70),
      controls: [sizeControl(70), paperGrainStrengthControl(0.95)],
    },
    {
      id: 'hot-press-paper', label: 'Hot press 140 · paperGrain 0.6',
      initialMutate: def => setStampSize(setMaterialParam(setMaterialParam(def, 'paperId', 'hot-press-140'), 'paperGrainStrength', 0.6), 70),
      controls: [
        sizeControl(70),
        { ...paperIdControl, defaultValue: 'hot-press-140' },
        paperGrainStrengthControl(0.6),
      ],
    },
    {
      id: 'rough-paper', label: 'Rough 300 · paperGrain 0.6',
      initialMutate: def => setStampSize(setMaterialParam(setMaterialParam(def, 'paperId', 'rough-300'), 'paperGrainStrength', 0.6), 70),
      controls: [
        sizeControl(70),
        { ...paperIdControl, defaultValue: 'rough-300' },
        paperGrainStrengthControl(0.6),
      ],
    },
    {
      id: 'synthetic-paper', label: 'Synthetic smooth · paperGrain 0.6',
      initialMutate: def => setStampSize(setMaterialParam(setMaterialParam(def, 'paperId', 'synthetic-smooth'), 'paperGrainStrength', 0.6), 70),
      controls: [
        sizeControl(70),
        { ...paperIdControl, defaultValue: 'synthetic-smooth' },
        paperGrainStrengthControl(0.6),
      ],
    },
  ],
}

// Constraints + fill + brush — lab can't drive fills directly but
// it CAN simulate the "wide flat fill" look with a single big
// straight stroke at low spacing. Combined with the boundary-marker
// underlay (used by `constraints-regions`) the rows preview both
// stroke and "fill-like" deposits per PaintSource.
labs['constraints-plus-fill-plus-brush'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  stripHeight: 130,
  headline:
    'Strokes and fill-like deposits under different PaintSources, with a faint boundary '
    + 'marker behind each row. Fill / region clipping is canvas-tab driven (mask demo, '
    + 'coloring page); these rows preview what stroke vs. fill content would land inside the '
    + 'region. Wide-stroke rows simulate the look of a region fill.',
  strips: [
    {
      id: 'solid-stroke', label: 'Solid · stroke (boundary marker)',
      underlay: regionBoundaryUnderlay,
      controls: [sizeControl(40)],
    },
    {
      id: 'rainbow-stroke', label: 'Rainbow · stroke (boundary marker)',
      paintSource: rainbowGradient(),
      paintSourceControls: rainbowGradientControls(),
      underlay: regionBoundaryUnderlay,
      initialMutate: def => setStampSize(def, 60),
      controls: [sizeControl(60)],
    },
    {
      id: 'dots-stroke', label: 'Dots pattern · stroke',
      paintSource: proceduralPattern('dots', { foreground: '#202020', size: 5, spacing: 16 }),
      underlay: regionBoundaryUnderlay,
      initialMutate: def => setStampSize(def, 60),
      controls: [sizeControl(60)],
    },
    {
      id: 'rainbow-fill-like', label: 'Rainbow · fill-like (wide brush, tight spacing)',
      stroke: 'straight',
      paintSource: rainbowGradient(),
      paintSourceControls: rainbowGradientControls(),
      underlay: regionBoundaryUnderlay,
      initialMutate: def => setSpacing(setStampSize(def, 110), 0.04),
      controls: [sizeControl(110), spacingControl(0.04)],
    },
    {
      id: 'pattern-fill-like', label: 'Stripes · fill-like (wide brush, tight spacing)',
      stroke: 'straight',
      paintSource: proceduralPattern('stripes', { foreground: '#326be8', size: 6, spacing: 16 }),
      underlay: regionBoundaryUnderlay,
      initialMutate: def => setSpacing(setStampSize(def, 110), 0.04),
      controls: [sizeControl(110), spacingControl(0.04)],
    },
  ],
}

// Preview / final / pen-up stability — paired rows compare the raw
// deposit (0 ticks) against the fully-settled final (35 ticks). If
// the pair differs in shape / color / edges, that's the pen-up
// "pop". Tests four PaintSource conditions: solid, rainbow,
// gradient, and rainbow-with-grain-texture (where representative-
// color collapse most often shows up).
labs['preview-final-pen-up'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'pressure-ramp',
  stripHeight: 120,
  // No global tickCount — strips declare their own so the lab uses
  // the per-strip bake path and compares 0 ticks vs settled.
  headline:
    'Paired rows compare a stroke at the raw-deposit moment (0 ticks) vs. its fully-settled '
    + 'final commit (35 ticks). If a pair differs in shape / color / edges, that\'s pen-up '
    + '"pop". The textured pair (last two rows) is where representative-color collapse most '
    + 'often appears — same brush + grain texture should look the same before and after the bake.',
  strips: [
    {
      id: 'preview-solid', label: 'Solid — preview (0 ticks)',
      tickCount: 0,
      initialMutate: def => setStampSize(def, 50),
      controls: [sizeControl(50), opacityControl(1)],
    },
    {
      id: 'final-solid', label: 'Solid — final (35 ticks)',
      tickCount: 35,
      initialMutate: def => setStampSize(def, 50),
      controls: [sizeControl(50), opacityControl(1)],
    },
    {
      id: 'preview-rainbow', label: 'Rainbow — preview (0 ticks)',
      tickCount: 0,
      paintSource: rainbowGradient(),
      initialMutate: def => setStampSize(def, 60),
      controls: [sizeControl(60), opacityControl(1)],
    },
    {
      id: 'final-rainbow', label: 'Rainbow — final (35 ticks)',
      tickCount: 35,
      paintSource: rainbowGradient(),
      initialMutate: def => setStampSize(def, 60),
      controls: [sizeControl(60), opacityControl(1)],
    },
    {
      id: 'preview-gradient', label: 'Gradient — preview (0 ticks)',
      tickCount: 0,
      paintSource: linearGradient({ colorA: '#e63232', colorB: '#33c84d' }),
      initialMutate: def => setStampSize(def, 60),
      controls: [sizeControl(60), opacityControl(1)],
    },
    {
      id: 'final-gradient', label: 'Gradient — final (35 ticks)',
      tickCount: 35,
      paintSource: linearGradient({ colorA: '#e63232', colorB: '#33c84d' }),
      initialMutate: def => setStampSize(def, 60),
      controls: [sizeControl(60), opacityControl(1)],
    },
    {
      id: 'preview-grain-rainbow', label: 'Rainbow + grain texture — preview (0 ticks)',
      tickCount: 0,
      paintSource: rainbowGradient(),
      initialMutate: def => setStampSize(setTextureKind(def, 'grain'), 60),
      controls: [sizeControl(60), opacityControl(1), textureScaleControl],
    },
    {
      id: 'final-grain-rainbow', label: 'Rainbow + grain texture — final (35 ticks)',
      tickCount: 35,
      paintSource: rainbowGradient(),
      initialMutate: def => setStampSize(setTextureKind(def, 'grain'), 60),
      controls: [sizeControl(60), opacityControl(1), textureScaleControl],
    },
  ],
}

// ---- Phase 3 — combined / boss-fight labs --------------------------------

// Rainbow watercolor on rough paper grain — the classic boss row.
// Adds a pressure-ramp variant so the user sees how pressure
// dynamics layer on top of every other system. Stripheight bumped
// so the wide brush has room to read.
labs['combined-rainbow-watercolor-rough-paper-step'] = {
  basePresetId: 'preset-watercolor-grain',
  layer: 'watercolor',
  strokePattern: 'straight',
  stripHeight: 130,
  tickCount: 40,
  animateDrying: true,
  headline:
    'Rainbow PaintSource at three sampling spaces on a watercolor grain brush, on rough paper '
    + '(grain strength 0.85). Color should vary along the stroke per its sampling space; brush '
    + 'grain breaks up coverage; paper grain settles pigment. Final row layers pressure dynamics '
    + 'on top of all of the above to confirm pressure + rainbow + grain + paper compose cleanly.',
  strips: [
    {
      id: 'doc-rainbow', label: 'Rainbow — document (canvas-fixed colors)',
      paintSource: rainbowGradient(), samplingSpace: 'document',
      initialMutate: def => setStampSize(setMaterialParam(def, 'paperGrainStrength', 0.85), 60),
      controls: [sizeControl(60), opacityControl(1)],
    },
    {
      id: 'stroke-rainbow', label: 'Rainbow — stroke (flows along path)',
      paintSource: rainbowGradient(), samplingSpace: 'stroke',
      initialMutate: def => setStampSize(setMaterialParam(def, 'paperGrainStrength', 0.85), 60),
      controls: [sizeControl(60), opacityControl(1)],
    },
    {
      id: 'stamp-rainbow', label: 'Rainbow — stamp (color resets per dab)',
      paintSource: rainbowGradient(), samplingSpace: 'stamp',
      initialMutate: def => setStampSize(setMaterialParam(def, 'paperGrainStrength', 0.85), 60),
      controls: [sizeControl(60), opacityControl(1)],
    },
    {
      id: 'pressure-rainbow', label: 'Rainbow — stroke · pressure ramp (everything at once)',
      stroke: 'pressure-ramp',
      paintSource: rainbowGradient(), samplingSpace: 'stroke',
      initialMutate: def => setStampSize(setMaterialParam(def, 'paperGrainStrength', 0.85), 80),
      controls: [sizeControl(80), opacityControl(1)],
    },
  ],
}

// Two-tone stamp watercolor — vertical gradient sampled per stamp +
// per stroke + at a single dab so the per-dab gradient is
// unambiguous. Custom-tip uploads still happen on the Canvas tab,
// but aspect / rotation are exposed here.
labs['combined-two-tone-stamp-watercolor-custom-tip-step'] = {
  basePresetId: 'preset-watercolor-two-tone',
  layer: 'watercolor',
  strokePattern: 'straight',
  stripHeight: 130,
  tickCount: 35,
  animateDrying: true,
  headline:
    'Two-tone PaintSource (vertical gradient) tested across sampling spaces on a watercolor '
    + 'brush. Stamp sampling = both colors visible inside each footprint; document sampling = '
    + 'colors fixed to canvas; single-dab row = the unambiguous read of stamp sampling. Aspect '
    + '/ rotation rows show how a custom-tip silhouette would interact.',
  strips: [
    {
      id: 'two-tone-stamp', label: 'Two-tone — stamp (each dab shows both colors)',
      paintSource: linearGradient({ colorA: '#e63232', colorB: '#f5e833', direction: 'vertical' }),
      samplingSpace: 'stamp',
      initialMutate: def => setStampSize(setCustomTip(def), 60),
      controls: [sizeControl(60), opacityControl(1)],
    },
    {
      id: 'two-tone-doc', label: 'Two-tone — document (colors fixed to canvas)',
      paintSource: linearGradient({ colorA: '#e63232', colorB: '#f5e833', direction: 'vertical' }),
      samplingSpace: 'document',
      initialMutate: def => setStampSize(setCustomTip(def), 60),
      controls: [sizeControl(60), opacityControl(1)],
    },
    {
      id: 'two-tone-stamp-single', label: 'Two-tone — stamp · single dab',
      stroke: 'single-stamp',
      paintSource: linearGradient({ colorA: '#e63232', colorB: '#f5e833', direction: 'vertical' }),
      samplingSpace: 'stamp',
      initialMutate: def => setStampSize(setCustomTip(def), 110),
      controls: [sizeControl(110), opacityControl(1)],
    },
    {
      id: 'two-tone-aspect', label: 'Two-tone — stamp · tall aspect (0.5)',
      paintSource: linearGradient({ colorA: '#e63232', colorB: '#f5e833', direction: 'vertical' }),
      samplingSpace: 'stamp',
      initialMutate: def => setShapeAspect(setStampSize(setCustomTip(def), 60), 0.5),
      controls: [
        sizeControl(60),
        { ...aspectControl, defaultValue: 0.5 },
        shapeRotationControl,
      ],
    },
    {
      // Three-tone: vertical 3-stop gradient. Builds the gradient
      // explicitly because the linearGradient factory is 2-stop;
      // the resulting paintSource has no defaultControls so the
      // strip shows just the brush controls.
      id: 'three-tone-stamp', label: 'Three-tone — stamp · vertical (size 80)',
      paintSource: (rect) => ({
        kind: 'linear-gradient',
        from: { x: rect.x + rect.width / 2, y: rect.y + 4 },
        to: { x: rect.x + rect.width / 2, y: rect.y + rect.height - 4 },
        stops: [
          { offset: 0.00, color: { r: 0.92, g: 0.18, b: 0.18, a: 1 } },
          { offset: 0.50, color: { r: 0.96, g: 0.91, b: 0.20, a: 1 } },
          { offset: 1.00, color: { r: 0.20, g: 0.42, b: 0.92, a: 1 } },
        ],
      }),
      samplingSpace: 'stamp',
      initialMutate: def => setStampSize(setCustomTip(def), 80),
      controls: [sizeControl(80), opacityControl(1)],
    },
  ],
}

// Region fill + constrained brush — same approach as
// constraints-plus-fill-plus-brush: boundary-marker underlay so the
// user has a visual reference for where a region edge would fall,
// plus stroke + fill-like rows per PaintSource.
labs['combined-region-fill-constrained-brush-step'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  stripHeight: 130,
  headline:
    'Region clipping + bucket fills require the Canvas tab. These rows preview stroke vs. '
    + 'fill-like deposits each PaintSource would land inside a region, with a faint two-band '
    + 'boundary marker behind so you can see "would this clip cleanly here?"',
  strips: [
    {
      id: 'solid', label: 'Solid · stroke',
      underlay: regionBoundaryUnderlay,
      controls: [sizeControl(40)],
    },
    {
      id: 'pattern-stroke', label: 'Stripes · stroke',
      paintSource: proceduralPattern('stripes', { foreground: '#326be8', size: 6, spacing: 16 }),
      underlay: regionBoundaryUnderlay,
      initialMutate: def => setStampSize(def, 60),
      controls: [sizeControl(60)],
    },
    {
      id: 'rainbow-stroke', label: 'Rainbow · stroke',
      paintSource: rainbowGradient(),
      underlay: regionBoundaryUnderlay,
      initialMutate: def => setStampSize(def, 60),
      controls: [sizeControl(60)],
    },
    {
      id: 'rainbow-fill-like', label: 'Rainbow · fill-like (wide brush, tight spacing)',
      stroke: 'straight',
      paintSource: rainbowGradient(),
      underlay: regionBoundaryUnderlay,
      initialMutate: def => setSpacing(setStampSize(def, 110), 0.04),
      controls: [sizeControl(110), spacingControl(0.04)],
    },
  ],
}

// Document pattern + document brush texture — both anchored to
// canvas. Per-strip texture mapping control lets the user flip
// between document / per-stroke / per-stamp and see the difference
// directly. Wider brushes so the pattern + texture have room to read.
const documentTextureControls = (
  size: number,
  mapping: BrushTextureMapping,
): readonly LabControl[] => [
  sizeControl(size),
  { ...textureMappingControl, defaultValue: mapping },
  { ...textureScaleControl, defaultValue: 0.45 },
]

labs['combined-document-pattern-document-texture-step'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  stripHeight: 130,
  headline:
    'Document-fixed pattern PaintSource × brush texture. Each row defaults to texture mapping '
    + '"document" so both fields stay pinned to canvas. Flip the texture-mapping control to '
    + 'per-stroke / per-stamp to see the difference. Wider brushes give the pattern + texture '
    + 'room to read.',
  strips: [
    {
      id: 'doc-pattern-grain', label: 'Stripes (doc) × grain (doc)',
      paintSource: proceduralPattern('stripes', { foreground: '#326be8', size: 6, spacing: 16 }),
      initialMutate: def => ({
        ...setStampSize(setTextureKind(def, 'grain'), 70),
        texture: { ...setTextureKind(def, 'grain').texture!, mapping: 'document', scale: 0.45 },
      }),
      controls: documentTextureControls(70, 'document'),
    },
    {
      id: 'doc-pattern-canvas', label: 'Dots (doc) × canvas (doc)',
      paintSource: proceduralPattern('dots', { foreground: '#9e33ed', size: 6, spacing: 18 }),
      initialMutate: def => ({
        ...setStampSize(setTextureKind(def, 'canvas'), 70),
        texture: { ...setTextureKind(def, 'canvas').texture!, mapping: 'document', scale: 0.45 },
      }),
      controls: documentTextureControls(70, 'document'),
    },
    {
      id: 'doc-checker-grain', label: 'Checker (doc) × grain (doc)',
      paintSource: proceduralPattern('checker', { foreground: '#101010', size: 10 }),
      initialMutate: def => ({
        ...setStampSize(setTextureKind(def, 'grain'), 70),
        texture: { ...setTextureKind(def, 'grain').texture!, mapping: 'document', scale: 0.45 },
      }),
      controls: documentTextureControls(70, 'document'),
    },
    {
      id: 'doc-checker-grain-perstroke', label: 'Checker (doc) × grain (per-stroke) — compare',
      paintSource: proceduralPattern('checker', { foreground: '#101010', size: 10 }),
      initialMutate: def => ({
        ...setStampSize(setTextureKind(def, 'grain'), 70),
        texture: { ...setTextureKind(def, 'grain').texture!, mapping: 'per-stroke', scale: 0.45 },
      }),
      controls: documentTextureControls(70, 'per-stroke'),
    },
  ],
}

// Stroke rainbow + per-stroke texture — color and coverage both
// follow stroke continuity. Texture mapping is exposed per-strip
// (defaults to per-stroke) so the user can flip to document /
// per-stamp and see the change. Bottom rows compare a stroke-
// vs-document sampled rainbow against the same texture, and add a
// pressure-ramp to confirm the whole stack composes.
const strokeRainbowTextureControls = (
  size: number,
  mapping: BrushTextureMapping,
): readonly LabControl[] => [
  sizeControl(size),
  { ...textureMappingControl, defaultValue: mapping },
  { ...textureScaleControl, defaultValue: 0.45 },
]

labs['combined-stroke-rainbow-per-stroke-texture-step'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  stripHeight: 130,
  headline:
    'Rainbow PaintSource sampled in stroke space, paired with a per-stroke brush texture. '
    + 'Color flows along the stroke; texture follows stroke continuity. Compare to the bottom '
    + 'document-sampling row — rainbow should look distinctly different. Pressure-ramp row '
    + 'confirms pressure dynamics layer in cleanly.',
  strips: [
    {
      id: 'rainbow-grain', label: 'Rainbow stroke × grain (per-stroke)',
      paintSource: rainbowGradient(), samplingSpace: 'stroke',
      initialMutate: def => ({
        ...setStampSize(setTextureKind(def, 'grain'), 60),
        texture: { ...setTextureKind(def, 'grain').texture!, mapping: 'per-stroke', scale: 0.45 },
      }),
      controls: strokeRainbowTextureControls(60, 'per-stroke'),
    },
    {
      id: 'rainbow-chalk', label: 'Rainbow stroke × chalk (per-stroke)',
      paintSource: rainbowGradient(), samplingSpace: 'stroke',
      initialMutate: def => ({
        ...setStampSize(setTextureKind(def, 'chalk'), 60),
        texture: { ...setTextureKind(def, 'chalk').texture!, mapping: 'per-stroke', scale: 0.45 },
      }),
      controls: strokeRainbowTextureControls(60, 'per-stroke'),
    },
    {
      id: 'rainbow-crayon', label: 'Rainbow stroke × crayon (per-stroke)',
      paintSource: rainbowGradient(), samplingSpace: 'stroke',
      initialMutate: def => ({
        ...setStampSize(setTextureKind(def, 'crayon'), 60),
        texture: { ...setTextureKind(def, 'crayon').texture!, mapping: 'per-stroke', scale: 0.45 },
      }),
      controls: strokeRainbowTextureControls(60, 'per-stroke'),
    },
    {
      id: 'rainbow-document-compare', label: 'Rainbow document × grain (document) — compare',
      paintSource: rainbowGradient(), samplingSpace: 'document',
      initialMutate: def => ({
        ...setStampSize(setTextureKind(def, 'grain'), 60),
        texture: { ...setTextureKind(def, 'grain').texture!, mapping: 'document', scale: 0.45 },
      }),
      controls: strokeRainbowTextureControls(60, 'document'),
    },
    {
      id: 'rainbow-grain-pressure', label: 'Rainbow stroke × grain · pressure ramp',
      stroke: 'pressure-ramp',
      paintSource: rainbowGradient(), samplingSpace: 'stroke',
      initialMutate: def => ({
        ...setStampSize(setTextureKind(def, 'grain'), 80),
        texture: { ...setTextureKind(def, 'grain').texture!, mapping: 'per-stroke', scale: 0.45 },
      }),
      controls: strokeRainbowTextureControls(80, 'per-stroke'),
    },
  ],
}

// Max complexity boss fight — every system at once. Adds a
// pressure-ramp row to layer pressure dynamics on top, and a
// single-stamp diagnostic so the user can see what one footprint
// looks like with everything active (the cleanest read for spotting
// representative-color collapse, pigment fallback, etc.).
labs['combined-boss-fight-step'] = {
  basePresetId: 'preset-watercolor-grain',
  layer: 'watercolor',
  strokePattern: 'scurve',
  stripHeight: 140,
  tickCount: 45,
  animateDrying: true,
  headline:
    'Every system at once: watercolor brush + grain texture + rough paper (grain 0.95) + '
    + 'dynamic PaintSource. Top three rows vary sampling space. Pressure-ramp row layers '
    + 'pressure dynamics on top. Single-stamp row at the bottom is a diagnostic — one big '
    + 'footprint with all systems active is the cleanest read of representative-color '
    + 'collapse, pigment fallback, or paper bleed-through.',
  strips: [
    {
      id: 'rainbow-stroke', label: 'Rainbow (stroke) on rough paper',
      paintSource: rainbowGradient(), samplingSpace: 'stroke',
      initialMutate: def => setStampSize(setCustomTip(setMaterialParam(def, 'paperGrainStrength', 0.95)), 70),
      controls: [sizeControl(70), opacityControl(1)],
    },
    {
      id: 'three-tone-stamp', label: 'Three-tone (stamp) on rough paper',
      paintSource: (rect) => ({
        kind: 'linear-gradient',
        from: { x: rect.x + rect.width / 2, y: rect.y + 4 },
        to: { x: rect.x + rect.width / 2, y: rect.y + rect.height - 4 },
        stops: [
          { offset: 0.00, color: { r: 0.92, g: 0.18, b: 0.18, a: 1 } },
          { offset: 0.50, color: { r: 0.96, g: 0.91, b: 0.20, a: 1 } },
          { offset: 1.00, color: { r: 0.20, g: 0.42, b: 0.92, a: 1 } },
        ],
      }),
      samplingSpace: 'stamp',
      initialMutate: def => setStampSize(setCustomTip(setMaterialParam(def, 'paperGrainStrength', 0.95)), 70),
      controls: [sizeControl(70), opacityControl(1)],
    },
    {
      id: 'radial-doc', label: 'Radial gradient (document) on rough paper',
      paintSource: radialGradient({ innerColor: '#f5e833', outerColor: '#9e33ed' }),
      samplingSpace: 'document',
      initialMutate: def => setStampSize(setCustomTip(setMaterialParam(def, 'paperGrainStrength', 0.95)), 90),
      controls: [sizeControl(90), opacityControl(1)],
    },
    {
      id: 'rainbow-pressure', label: 'Rainbow (stroke) · pressure ramp · rough paper',
      stroke: 'pressure-ramp',
      paintSource: rainbowGradient(), samplingSpace: 'stroke',
      initialMutate: def => setStampSize(setCustomTip(setMaterialParam(def, 'paperGrainStrength', 0.95)), 90),
      controls: [sizeControl(90), opacityControl(1)],
    },
    {
      id: 'boss-single-stamp', label: 'Single-stamp diagnostic — everything in one footprint',
      stroke: 'single-stamp',
      paintSource: rainbowGradient(), samplingSpace: 'stamp',
      initialMutate: def => setStampSize(setCustomTip(setMaterialParam(def, 'paperGrainStrength', 0.95)), 130),
      controls: [sizeControl(130), opacityControl(1)],
    },
  ],
}

export const TUNING_LABS: Readonly<Record<string, TuningLabSpec>> = labs

export const getTuningLab = (stepId: string): TuningLabSpec | undefined =>
  labs[stepId]
