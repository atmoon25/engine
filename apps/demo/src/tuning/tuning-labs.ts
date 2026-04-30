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
  'dots', 'speckle',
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
    ...(def.texture?.assetRef !== undefined ? { assetRef: def.texture.assetRef } : {}),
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
labs['setup-baseline'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'scurve',
  tickCount: 25,
  animateDrying: true,
  headline:
    'A baseline watercolor stroke. Click "Replay strokes" to watch drying play out — '
    + 'confirm the engine renders without errors before tuning anything else.',
  strips: [
    {
      id: 'baseline', label: 'Baseline',
      controls: [sizeControl(28), opacityControl(1)],
    },
  ],
}

// Brush size — min / default / max.
// Engine accepts any positive size (no hard cap); the demo uses
// 200 px as the practical upper bound. Strip height is bumped so
// the maximum-size brush actually fits in its preview.
labs['brush-size'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  stripHeight: 220,
  headline:
    'Brush size at minimum (1 px), default (24 px), and maximum (200 px). The number input '
    + 'is uncapped — type a larger value to test beyond the slider.',
  strips: [
    sweepStrip('size-min', 'Size — minimum (1 px)', [sizeControl(1)],
      def => setStampSize(def, 1)),
    sweepStrip('size-default', 'Size — default (24 px)', [sizeControl(24)],
      def => setStampSize(def, 24)),
    sweepStrip('size-max', 'Size — maximum (200 px)', [sizeControl(200)],
      def => setStampSize(def, 200)),
  ],
}

// Brush spacing — min / default / max.
// Engine accepts any spacing > 0; 0.01..1.0 is the practical demo
// range. Below 0.01 stamps overlap completely; above 1.0 the
// stroke reads as a dotted line.
labs['brush-spacing'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  headline:
    'Stroke spacing at minimum (0.01 = solid), default (0.18), and maximum (1.0 = dotted). '
    + 'Type a value above 1.0 to see widely separated stamps.',
  strips: [
    sweepStrip('spacing-min', 'Spacing — minimum (0.01)', [spacingControl(0.01)],
      def => setSpacing(def, 0.01)),
    sweepStrip('spacing-default', 'Spacing — default (0.18)', [spacingControl(0.18)],
      def => setSpacing(def, 0.18)),
    sweepStrip('spacing-max', 'Spacing — maximum (1.0)', [spacingControl(1.0)],
      def => setSpacing(def, 1.0)),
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
  headline:
    'Brush hardness at minimum (0 = fully feathered), default (0.5), and maximum '
    + '(1.0 = crisp edges, no falloff). The straight stroke shows the edge falloff cleanly.',
  strips: [
    sweepStrip('hardness-min', 'Hardness — minimum (0.0)', [hardnessControl(0.0)],
      def => setHardness(def, 0.0)),
    sweepStrip('hardness-default', 'Hardness — default (0.5)', [hardnessControl(0.5)],
      def => setHardness(def, 0.5)),
    sweepStrip('hardness-max', 'Hardness — maximum (1.0)', [hardnessControl(1.0)],
      def => setHardness(def, 1.0)),
  ],
}

// Brush smoothing — minimum / default / maximum.
// Engine convention is [0, 1]: 0 = raw pointer; 1 = maximum lag-
// for-smoothness.
labs['brush-smoothing'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  headline:
    'Path smoothing at minimum (0 = raw pointer), default (0.4), and maximum (1.0 = '
    + 'maximum smoothing, with visible lag).',
  strips: [
    sweepStrip('smoothing-min', 'Smoothing — minimum (0.0)', [smoothingControl(0.0)],
      def => setSmoothing(def, 0.0)),
    sweepStrip('smoothing-default', 'Smoothing — default (0.4)', [smoothingControl(0.4)],
      def => setSmoothing(def, 0.4)),
    sweepStrip('smoothing-max', 'Smoothing — maximum (1.0)', [smoothingControl(1.0)],
      def => setSmoothing(def, 1.0)),
  ],
}

// Brush texture — strip per texture kind, plus mapping + scale.
labs['brush-texture'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  headline:
    'Each row uses a different texture kind, with the actual brush.texture knobs exposed: '
    + 'kind (per row), scale, mapping (document / per-stroke / per-stamp), rotation, and '
    + 'random rotation. Color should not change across rows — only coverage / mass.',
  strips: [
    {
      id: 'tex-none', label: 'No texture (baseline)',
      initialMutate: def => setTextureKind(def, 'none'),
      controls: [
        sizeControl(36),
        {
          kind: 'select', id: 'kind', label: 'Texture kind',
          options: [
            { value: 'none', label: 'None' },
            { value: 'grain', label: 'Grain' },
            { value: 'chalk', label: 'Chalk' },
            { value: 'canvas', label: 'Canvas' },
          ],
          defaultValue: 'none', apply: setTextureKind,
        },
      ],
    },
    {
      id: 'tex-grain', label: 'Grain texture',
      initialMutate: def => setTextureKind(def, 'grain'),
      controls: [
        sizeControl(36),
        textureScaleControl,
        textureMappingControl,
        textureRotationControl,
        textureRandomRotationControl,
      ],
    },
    {
      id: 'tex-chalk', label: 'Chalk texture',
      initialMutate: def => setTextureKind(def, 'chalk'),
      controls: [
        sizeControl(36),
        textureScaleControl,
        textureMappingControl,
        textureRotationControl,
        textureRandomRotationControl,
      ],
    },
    {
      id: 'tex-canvas', label: 'Canvas texture',
      initialMutate: def => setTextureKind(def, 'canvas'),
      controls: [
        sizeControl(36),
        textureScaleControl,
        textureMappingControl,
        textureRotationControl,
      ],
    },
    {
      id: 'tex-grain-rainbow', label: 'Grain × rainbow PaintSource',
      paintSource: rainbowGradient(),
      paintSourceControls: rainbowGradientControls(),
      initialMutate: def => setTextureKind(def, 'grain'),
      controls: [
        sizeControl(36),
        textureScaleControl,
        textureMappingControl,
      ],
    },
  ],
}

// PaintSource — every PaintSource kind with its real tunable
// parameters surfaced. The PaintSource section per row exposes the
// stuff you actually want to tune (gradient stops + extent + repeat,
// radial center / radius, rainbow alpha) instead of just brush size.
labs['paintsource-solid-gradient-rainbow'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  headline:
    'Each row demonstrates a different PaintSource kind. The PaintSource controls under each row '
    + 'expose the actual knobs of that kind — gradient stops & extent, radial center & radius, '
    + 'rainbow alpha, etc.',
  strips: [
    {
      id: 'solid', label: 'Solid color',
      paintSource: solidPaint({ color: '#e63232' }),
      paintSourceControls: solidPaintControls({ color: '#e63232' }),
      controls: [sizeControl(28)],
    },
    {
      id: 'linear-h', label: 'Linear gradient (horizontal)',
      paintSource: linearGradient({
        colorA: '#e63232', colorB: '#326be8', direction: 'horizontal',
      }),
      paintSourceControls: linearGradientControls({
        colorA: '#e63232', colorB: '#326be8', direction: 'horizontal',
      }),
      controls: [sizeControl(28)],
    },
    {
      id: 'linear-v', label: 'Linear gradient (vertical)',
      paintSource: linearGradient({
        colorA: '#f5e833', colorB: '#33c84d', direction: 'vertical',
      }),
      paintSourceControls: linearGradientControls({
        colorA: '#f5e833', colorB: '#33c84d', direction: 'vertical',
      }),
      controls: [sizeControl(28)],
    },
    {
      id: 'radial', label: 'Radial gradient',
      paintSource: radialGradient({ innerColor: '#f5e833', outerColor: '#9e33ed' }),
      paintSourceControls: radialGradientControls({ innerColor: '#f5e833', outerColor: '#9e33ed' }),
      controls: [sizeControl(28)],
    },
    {
      id: 'rainbow', label: 'Rainbow gradient',
      paintSource: rainbowGradient(),
      paintSourceControls: rainbowGradientControls(),
      controls: [sizeControl(28)],
    },
  ],
}

// Watercolor — flow at minimum / default / maximum.
// Engine convention is [0, 1]; default 0.7 (WATERCOLOR_DEFAULTS).
labs['watercolor-flow'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'straight',
  tickCount: 30,
  animateDrying: true,
  headline:
    'Watercolor flow at minimum (0 = no water seeded), default (0.7), and maximum '
    + '(1.0 = max water per stamp). Click "Replay strokes" to re-run drying ticks.',
  strips: [
    sweepStrip('flow-min', 'Flow — minimum (0.0)',
      [wcParamSlider('flow', 'Flow', 0.0)],
      def => setMaterialParam(def, 'flow', 0.0)),
    sweepStrip('flow-default', 'Flow — default (0.7)',
      [wcParamSlider('flow', 'Flow', 0.7)],
      def => setMaterialParam(def, 'flow', 0.7)),
    sweepStrip('flow-max', 'Flow — maximum (1.0)',
      [wcParamSlider('flow', 'Flow', 1.0)],
      def => setMaterialParam(def, 'flow', 1.0)),
  ],
}

// Watercolor — wetness at minimum / default / maximum.
// Engine convention is [0, 1]; default 0.8 (WATERCOLOR_DEFAULTS).
labs['watercolor-wetness'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'straight',
  tickCount: 35,
  animateDrying: true,
  headline:
    'Watercolor wetness at minimum (0 = dry brush), default (0.8), and maximum '
    + '(1.0 = fully wet). Wetness gates diffusion — low rows should stay sharp, '
    + 'high rows spread.',
  strips: [
    sweepStrip('wetness-min', 'Wetness — minimum (0.0)',
      [wcParamSlider('wetness', 'Wetness', 0.0)],
      def => setMaterialParam(def, 'wetness', 0.0)),
    sweepStrip('wetness-default', 'Wetness — default (0.8)',
      [wcParamSlider('wetness', 'Wetness', 0.8)],
      def => setMaterialParam(def, 'wetness', 0.8)),
    sweepStrip('wetness-max', 'Wetness — maximum (1.0)',
      [wcParamSlider('wetness', 'Wetness', 1.0)],
      def => setMaterialParam(def, 'wetness', 1.0)),
  ],
}

// Watercolor — drying *time* progression. Each row uses the SAME
// brush + drying rate, but the lab bakes each row at a different
// wet-sim tick count. The user actually sees the same stroke at
// 0 / 10 / 30 / 80 ticks of drying. Per-row controls let you
// override the drying-rate slider AND the tick count for that row,
// so the comparison is between drying-time stages, not just rates.
labs['watercolor-drying'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'straight',
  // tickCount intentionally omitted at the lab level — strips
  // declare their own tick counts so the lab uses the per-strip
  // bake path and shows a real time progression.
  headline:
    'The same watercolor stroke baked at four progressive drying times (0, 10, 30, 80 ticks). '
    + 'Lower rows have had more wet-sim time to diffuse and dry. Adjust the per-row drying-rate '
    + 'slider to see how the rate interacts with the time budget.',
  strips: [
    {
      id: 'drying-0', label: 'After 0 ticks (wet deposit)',
      tickCount: 0,
      initialMutate: def => setMaterialParam(def, 'dryingRate', 0.3),
      controls: [wcParamSlider('dryingRate', 'Drying rate', 0.3)],
    },
    {
      id: 'drying-10', label: 'After 10 ticks (early diffusion)',
      tickCount: 10,
      initialMutate: def => setMaterialParam(def, 'dryingRate', 0.3),
      controls: [wcParamSlider('dryingRate', 'Drying rate', 0.3)],
    },
    {
      id: 'drying-30', label: 'After 30 ticks (mid-drying)',
      tickCount: 30,
      initialMutate: def => setMaterialParam(def, 'dryingRate', 0.3),
      controls: [wcParamSlider('dryingRate', 'Drying rate', 0.3)],
    },
    {
      id: 'drying-80', label: 'After 80 ticks (fully dried)',
      tickCount: 80,
      initialMutate: def => setMaterialParam(def, 'dryingRate', 0.3),
      controls: [wcParamSlider('dryingRate', 'Drying rate', 0.3)],
    },
  ],
}


// Watercolor — edge darkening at minimum / default / maximum.
// Engine convention is [0, 1]; default 0.1 (WATERCOLOR_DEFAULTS).
labs['watercolor-edge-darkening'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'straight',
  tickCount: 35,
  animateDrying: true,
  headline:
    'Edge darkening at minimum (0 = flat wash), default (0.1), and maximum '
    + '(1.0 = strong rim). Higher values produce a stronger rim around the '
    + 'stroke edge — too high reads as cartoony.',
  strips: [
    sweepStrip('edge-min', 'Edge darkening — minimum (0.0)',
      [wcParamSlider('edgeDarkening', 'Edge darkening', 0.0)],
      def => setMaterialParam(def, 'edgeDarkening', 0.0)),
    sweepStrip('edge-default', 'Edge darkening — default (0.1)',
      [wcParamSlider('edgeDarkening', 'Edge darkening', 0.1)],
      def => setMaterialParam(def, 'edgeDarkening', 0.1)),
    sweepStrip('edge-max', 'Edge darkening — maximum (1.0)',
      [wcParamSlider('edgeDarkening', 'Edge darkening', 1.0)],
      def => setMaterialParam(def, 'edgeDarkening', 1.0)),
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
  tickCount: 30,
  animateDrying: true,
  headline:
    'Each row shows a different paper preset. Per-row controls expose the actual paper '
    + 'material knobs: paperId, paperScale, paperGrainStrength, paperTooth, absorbency. '
    + 'Paper grain stays fixed to the canvas.',
  strips: [
    {
      id: 'paper-hot', label: 'Hot press 140',
      initialMutate: def => setMaterialParam(
        setMaterialParam(def, 'paperId', 'hot-press-140'),
        'paperGrainStrength', 0.4,
      ),
      controls: [
        { ...paperIdControl, defaultValue: 'hot-press-140' },
        paperScaleControl,
        paperGrainStrengthControl(0.4),
        paperToothControl,
        absorbencyControl,
      ],
    },
    {
      id: 'paper-cold', label: 'Cold press 140 (default)',
      initialMutate: def => setMaterialParam(
        setMaterialParam(def, 'paperId', 'cold-press-140'),
        'paperGrainStrength', 0.6,
      ),
      controls: [
        { ...paperIdControl, defaultValue: 'cold-press-140' },
        paperScaleControl,
        paperGrainStrengthControl(0.6),
        paperToothControl,
        absorbencyControl,
      ],
    },
    {
      id: 'paper-rough', label: 'Rough 300',
      initialMutate: def => setMaterialParam(
        setMaterialParam(def, 'paperId', 'rough-300'),
        'paperGrainStrength', 0.95,
      ),
      controls: [
        { ...paperIdControl, defaultValue: 'rough-300' },
        paperScaleControl,
        paperGrainStrengthControl(0.95),
        paperToothControl,
        absorbencyControl,
      ],
    },
    {
      id: 'paper-synthetic', label: 'Synthetic smooth',
      initialMutate: def => setMaterialParam(
        setMaterialParam(def, 'paperId', 'synthetic-smooth'),
        'paperGrainStrength', 0.2,
      ),
      controls: [
        { ...paperIdControl, defaultValue: 'synthetic-smooth' },
        paperScaleControl,
        paperGrainStrengthControl(0.2),
        paperToothControl,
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

labs['eraser-composite-history'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  headline:
    'Each row paints a soft warm-to-cool gradient underlay first, then draws the test stroke on '
    + 'top with the configured blend mode — so multiply / screen / destination-out actually have '
    + 'something to blend against. Tune stamp opacity, strokeOpacity, and blendMode per row.',
  strips: [
    {
      id: 'normal-low', label: 'Normal blend, low opacity',
      underlay: blendUnderlay,
      initialMutate: def => setStampOpacity(setBlendMode(def, 'normal'), 0.2),
      controls: [opacityControl(0.2), strokeOpacityControl(1.0), blendModeControl],
    },
    {
      id: 'multiply', label: 'Multiply (darkens underlay)',
      underlay: blendUnderlay,
      initialMutate: def => setStampOpacity(setBlendMode(def, 'multiply'), 1.0),
      controls: [
        opacityControl(1.0),
        strokeOpacityControl(1.0),
        { ...blendModeControl, defaultValue: 'multiply' },
      ],
    },
    {
      id: 'screen', label: 'Screen (lightens underlay)',
      underlay: blendUnderlay,
      initialMutate: def => setStampOpacity(setBlendMode(def, 'screen'), 1.0),
      controls: [
        opacityControl(1.0),
        strokeOpacityControl(1.0),
        { ...blendModeControl, defaultValue: 'screen' },
      ],
    },
    {
      id: 'erase', label: 'Destination-out (erase)',
      underlay: blendUnderlay,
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
  strokePattern: 'scurve',
  headline:
    'Each row exposes the brush.shape knobs you can tune without uploading a custom tip: '
    + 'aspect ratio, rotation, random rotation. PaintSource controls show how the silhouette '
    + 'combines with color. Custom-tip uploads still happen on the Canvas tab.',
  strips: [
    {
      id: 'round-default', label: 'Round (default)',
      initialMutate: def => setShapeAspect(def, 1),
      controls: [
        sizeControl(40),
        aspectControl,
        shapeRotationControl,
      ],
    },
    {
      id: 'flat', label: 'Flat (aspect 0.3)',
      initialMutate: def => setShapeAspect(setShapeRotation(def, 0), 0.3),
      controls: [
        sizeControl(40),
        { ...aspectControl, defaultValue: 0.3 },
        shapeRotationControl,
      ],
    },
    {
      id: 'tall', label: 'Tall (aspect 2.5, rotated 30°)',
      initialMutate: def => setShapeAspect(setShapeRotation(def, 30), 2.5),
      controls: [
        sizeControl(40),
        { ...aspectControl, defaultValue: 2.5 },
        { ...shapeRotationControl, defaultValue: 30 },
        shapeRandomRotationControl,
      ],
    },
    {
      id: 'rainbow-rotated', label: 'Rotated × rainbow PaintSource',
      paintSource: rainbowGradient(),
      paintSourceControls: rainbowGradientControls(),
      initialMutate: def => setShapeAspect(setShapeRotation(def, 45), 1.5),
      controls: [
        sizeControl(40),
        { ...aspectControl, defaultValue: 1.5 },
        { ...shapeRotationControl, defaultValue: 45 },
      ],
    },
    {
      id: 'random-rotation', label: 'Random rotation per stamp',
      initialMutate: def => setShapeRandomRotation(setShapeAspect(def, 1.8), true),
      controls: [
        sizeControl(28),
        { ...aspectControl, defaultValue: 1.8 },
        { ...shapeRandomRotationControl, defaultValue: true },
      ],
    },
  ],
}

// Pattern PaintSource — every built-in procedural pattern with its
// real tunable parameters: foreground / background colors, pattern-
// local size (dot radius / stripe width / checker square / star
// half-size), tile spacing, rotation, opacity, and repeat mode.
labs['paintsource-pattern-image'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  headline:
    'Each row is a real procedural-pattern PaintSource stroke. The PaintSource controls below '
    + 'each row expose the actual pattern knobs: foreground / background, pattern-local size, '
    + 'tile spacing, rotation, opacity, and repeat. Image PaintSources still require an upload '
    + 'on the Canvas tab.',
  strips: [
    {
      id: 'dots', label: 'Dots',
      paintSource: proceduralPattern('dots', { foreground: '#202020', size: 4, spacing: 14 }),
      paintSourceControls: proceduralPatternControls({
        pattern: 'dots', foreground: '#202020', size: 4, spacing: 14,
        includePatternSelect: false,
      }),
      controls: [sizeControl(36)],
    },
    {
      id: 'stripes', label: 'Stripes',
      paintSource: proceduralPattern('stripes', { foreground: '#326be8', size: 4, spacing: 12 }),
      paintSourceControls: proceduralPatternControls({
        pattern: 'stripes', foreground: '#326be8', size: 4, spacing: 12,
        includePatternSelect: false,
      }),
      controls: [sizeControl(36)],
    },
    {
      id: 'checker', label: 'Checker',
      paintSource: proceduralPattern('checker', { foreground: '#101010', size: 8 }),
      paintSourceControls: proceduralPatternControls({
        pattern: 'checker', foreground: '#101010', size: 8,
        includePatternSelect: false,
      }),
      controls: [sizeControl(36)],
    },
    {
      id: 'stars', label: 'Stars',
      paintSource: proceduralPattern('stars', { foreground: '#f5a533', size: 6, spacing: 22 }),
      paintSourceControls: proceduralPatternControls({
        pattern: 'stars', foreground: '#f5a533', size: 6, spacing: 22,
        includePatternSelect: false,
      }),
      controls: [sizeControl(36)],
    },
    {
      id: 'paper-grain', label: 'Paper-grain',
      paintSource: proceduralPattern('paper-grain', { foreground: '#4d33a6' }),
      paintSourceControls: proceduralPatternControls({
        pattern: 'paper-grain', foreground: '#4d33a6',
        includePatternSelect: false,
      }),
      controls: [sizeControl(36)],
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
  strokePattern: 'straight',
  headline:
    'Same PaintSource sampled three different ways. Document = pinned to canvas; Stroke = flows '
    + 'along stroke direction; Stamp = resets inside each footprint. The PaintSource controls '
    + 'tune the actual rainbow / stripes parameters per row.',
  strips: [
    {
      id: 'rainbow-doc', label: 'Rainbow — document',
      paintSource: rainbowGradient(),
      paintSourceControls: rainbowGradientControls(),
      samplingSpace: 'document',
      controls: [sizeControl(28), spacingControl(0.18)],
    },
    {
      id: 'rainbow-stroke', label: 'Rainbow — stroke',
      paintSource: rainbowGradient(),
      paintSourceControls: rainbowGradientControls(),
      samplingSpace: 'stroke',
      controls: [sizeControl(28), spacingControl(0.18)],
    },
    {
      id: 'rainbow-stamp', label: 'Rainbow — stamp',
      paintSource: rainbowGradient(),
      paintSourceControls: rainbowGradientControls(),
      samplingSpace: 'stamp',
      controls: [sizeControl(28), spacingControl(0.18)],
    },
    {
      id: 'stripes-doc', label: 'Stripes — document',
      paintSource: proceduralPattern('stripes', { foreground: '#326be8', size: 4, spacing: 12 }),
      paintSourceControls: proceduralPatternControls({
        pattern: 'stripes', foreground: '#326be8', size: 4, spacing: 12,
        includePatternSelect: false,
      }),
      samplingSpace: 'document',
      controls: [sizeControl(36), spacingControl(0.18)],
    },
    {
      id: 'stripes-stamp', label: 'Stripes — stamp',
      paintSource: proceduralPattern('stripes', { foreground: '#326be8', size: 4, spacing: 12 }),
      paintSourceControls: proceduralPatternControls({
        pattern: 'stripes', foreground: '#326be8', size: 4, spacing: 12,
        includePatternSelect: false,
      }),
      samplingSpace: 'stamp',
      controls: [sizeControl(36), spacingControl(0.32)],
    },
  ],
}

// Constraints / regions — actual region clipping is canvas-tab
// driven. The lab shows the same stroke with different PaintSources
// so the user can preview what will land inside a region.
labs['constraints-regions'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  headline:
    'V1 lab limitation: region clipping is canvas-tab driven (open Canvas → mask demo or '
    + 'coloring-page mode). These strips show what the unconstrained stroke looks like.',
  strips: [
    sweepStrip('solid-stroke', 'Solid', [sizeControl(28), opacityControl(1)]),
    {
      id: 'rainbow-stroke', label: 'Rainbow PaintSource',
      paintSource: rainbowGradient(),
      paintSourceControls: rainbowGradientControls(),
      controls: [sizeControl(28), opacityControl(1)],
    },
    {
      id: 'pattern-stroke', label: 'Stripes PaintSource',
      paintSource: proceduralPattern('stripes', { foreground: '#326be8', size: 4, spacing: 12 }),
      paintSourceControls: proceduralPatternControls({
        pattern: 'stripes', foreground: '#326be8', size: 4, spacing: 12,
        includePatternSelect: false,
      }),
      controls: [sizeControl(28), opacityControl(1)],
    },
  ],
}

// ---- Phase 2 — interactions ---------------------------------------------

// PaintSource × brush texture — the "color stays put, texture
// modulates coverage" check. Three rows: solid + grain (baseline),
// rainbow + grain (color survives), rainbow + chalk (different
// texture, same conclusion).
labs['paintsource-plus-brush-texture'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  headline:
    'PaintSource controls color, brush texture controls coverage. Look across rows: '
    + 'rainbow variation should survive grain / chalk holes; texture should not re-tint the rainbow.',
  strips: [
    sweepStrip('solid-grain', 'Solid + grain',
      [{
        kind: 'slider', id: 'scale', label: 'Texture scale', min: 0.25, max: 4, step: 0.05,
        defaultValue: 1, apply: setTextureScale,
      }],
      def => setTextureKind(def, 'grain')),
    {
      id: 'rainbow-grain', label: 'Rainbow + grain',
      paintSource: rainbowGradient(),
      initialMutate: def => setTextureKind(def, 'grain'),
      controls: [{
        kind: 'slider', id: 'scale', label: 'Texture scale', min: 0.25, max: 4, step: 0.05,
        defaultValue: 1, apply: setTextureScale,
      }],
    },
    {
      id: 'rainbow-chalk', label: 'Rainbow + chalk',
      paintSource: rainbowGradient(),
      initialMutate: def => setTextureKind(def, 'chalk'),
      controls: [{
        kind: 'slider', id: 'scale', label: 'Texture scale', min: 0.25, max: 4, step: 0.05,
        defaultValue: 1, apply: setTextureScale,
      }],
    },
    {
      id: 'rainbow-canvas', label: 'Rainbow + canvas',
      paintSource: rainbowGradient(),
      initialMutate: def => setTextureKind(def, 'canvas'),
      controls: [{
        kind: 'slider', id: 'scale', label: 'Texture scale', min: 0.25, max: 4, step: 0.05,
        defaultValue: 1, apply: setTextureScale,
      }],
    },
  ],
}

// PaintSource × sampling space — three rainbow strokes at three
// different sampling spaces, plus a stamp-space stripe row. Same
// surface area as the sampling-spaces step but framed as the
// dynamic-PaintSource interaction confidence check.
labs['paintsource-plus-sampling-space'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  headline:
    'Same dynamic PaintSource sampled three ways. Document = pinned to canvas; Stroke = follows '
    + 'the path; Stamp = resets per dab. Visibly distinct rows mean the wiring is intact.',
  strips: [
    {
      id: 'rainbow-doc', label: 'Rainbow — document',
      paintSource: rainbowGradient(), samplingSpace: 'document',
      controls: [sizeControl(32)],
    },
    {
      id: 'rainbow-stroke', label: 'Rainbow — stroke',
      paintSource: rainbowGradient(), samplingSpace: 'stroke',
      controls: [sizeControl(32)],
    },
    {
      id: 'rainbow-stamp', label: 'Rainbow — stamp',
      paintSource: rainbowGradient(), samplingSpace: 'stamp',
      controls: [sizeControl(32)],
    },
    {
      id: 'stripes-stamp', label: 'Stripes — stamp',
      paintSource: proceduralPattern('stripes', { foreground: '#326be8', size: 4, spacing: 12 }),
      samplingSpace: 'stamp',
      controls: [sizeControl(36), spacingControl(0.32)],
    },
  ],
}

// Watercolor × PaintSource — does pigment variation survive the
// deposit? Rows: solid wc baseline, rainbow wc, vertical-gradient
// wc, radial wc. All on the watercolor layer with animated drying.
labs['watercolor-plus-paintsource'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'straight',
  tickCount: 30,
  animateDrying: true,
  headline:
    'Watercolor consumes PaintSource as pigment. Rainbow / gradient should still vary after the '
    + 'wet-sim ticks. If a row collapses to one color, the deposit fell back to a representative color.',
  strips: [
    {
      id: 'solid-baseline', label: 'Solid (baseline)',
      strokeColor: { r: 0.30, g: 0.20, b: 0.65, a: 1 },
      controls: [sizeControl(32), opacityControl(1)],
    },
    {
      id: 'wc-rainbow', label: 'Rainbow watercolor',
      paintSource: rainbowGradient(),
      controls: [sizeControl(32), opacityControl(1)],
    },
    {
      id: 'wc-vgrad', label: 'Vertical gradient watercolor',
      paintSource: linearGradient({ colorA: '#f5e833', colorB: '#33c84d', direction: 'vertical' }),
      controls: [sizeControl(32), opacityControl(1)],
    },
    {
      id: 'wc-radial', label: 'Radial gradient watercolor',
      paintSource: radialGradient({ innerColor: '#f5e833', outerColor: '#9e33ed' }),
      controls: [sizeControl(36), opacityControl(1)],
    },
  ],
}

// Watercolor × brush texture × paper — three rows showing brush
// texture and paper grain interacting. Both effects should remain
// visually distinct.
labs['watercolor-plus-brush-texture-plus-paper'] = {
  basePresetId: 'preset-watercolor-grain',
  layer: 'watercolor',
  strokePattern: 'straight',
  tickCount: 30,
  animateDrying: true,
  headline:
    'Watercolor brush with grain texture, on light / medium / heavy paper grain. Brush grain '
    + 'follows the stroke; paper grain stays document-fixed. Both should be visible without conflating.',
  strips: [
    sweepStrip('paper-light', 'Paper grain — light',
      [{
        kind: 'slider', id: 'paperGrain', label: 'Paper grain', min: 0, max: 1, step: 0.01,
        defaultValue: 0.2, apply: (d, v) => setMaterialParam(d, 'paperGrainStrength', v),
      }],
      def => setMaterialParam(def, 'paperGrainStrength', 0.2)),
    sweepStrip('paper-medium', 'Paper grain — medium',
      [{
        kind: 'slider', id: 'paperGrain', label: 'Paper grain', min: 0, max: 1, step: 0.01,
        defaultValue: 0.6, apply: (d, v) => setMaterialParam(d, 'paperGrainStrength', v),
      }],
      def => setMaterialParam(def, 'paperGrainStrength', 0.6)),
    sweepStrip('paper-heavy', 'Paper grain — heavy',
      [{
        kind: 'slider', id: 'paperGrain', label: 'Paper grain', min: 0, max: 1, step: 0.01,
        defaultValue: 0.95, apply: (d, v) => setMaterialParam(d, 'paperGrainStrength', v),
      }],
      def => setMaterialParam(def, 'paperGrainStrength', 0.95)),
  ],
}

// Constraints + fill + brush — lab can't drive fills, but it can
// show what the strokes that go INTO a region look like across
// PaintSource kinds. Use the canvas tab for region clipping.
labs['constraints-plus-fill-plus-brush'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  headline:
    'Strokes that would enter a region under different PaintSources. Fill / region clipping is '
    + 'canvas-tab driven (mask demo, coloring page). These rows preview what lands inside the region.',
  strips: [
    sweepStrip('solid', 'Solid', [sizeControl(28)]),
    {
      id: 'rainbow', label: 'Rainbow',
      paintSource: rainbowGradient(), controls: [sizeControl(28)],
    },
    {
      id: 'pattern-dots', label: 'Dots pattern',
      paintSource: proceduralPattern('dots', { foreground: '#202020', size: 4, spacing: 14 }),
      controls: [sizeControl(32)],
    },
  ],
}

// Preview / final / pen-up stability — same stroke compared at the
// raw-deposit moment (what the user sees mid-stroke, before any
// wet-sim ticks) versus a fully-settled final commit. If the
// macro shape, color, and edges differ between the two rows, that's
// the pen-up "pop" the user is hunting for.
labs['preview-final-pen-up'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'pressure-ramp',
  // No global tickCount — strips declare their own so the lab uses
  // the per-strip bake path and compares 0 ticks vs settled.
  headline:
    'Same pressure-ramp stroke at the raw-deposit moment vs. fully-settled final commit. If '
    + 'shape / color / edges differ between rows, that\'s pen-up "pop". Repeat for rainbow + '
    + 'gradient PaintSources to confirm color survives the bake.',
  strips: [
    {
      id: 'preview-solid', label: 'Solid — preview (0 ticks)',
      tickCount: 0,
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'final-solid', label: 'Solid — final commit (35 ticks)',
      tickCount: 35,
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'preview-rainbow', label: 'Rainbow — preview (0 ticks)',
      tickCount: 0,
      paintSource: rainbowGradient(),
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'final-rainbow', label: 'Rainbow — final commit (35 ticks)',
      tickCount: 35,
      paintSource: rainbowGradient(),
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'preview-gradient', label: 'Gradient — preview (0 ticks)',
      tickCount: 0,
      paintSource: linearGradient({ colorA: '#e63232', colorB: '#33c84d' }),
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'final-gradient', label: 'Gradient — final commit (35 ticks)',
      tickCount: 35,
      paintSource: linearGradient({ colorA: '#e63232', colorB: '#33c84d' }),
      controls: [sizeControl(40), opacityControl(1)],
    },
  ],
}

// ---- Phase 3 — combined / boss-fight labs --------------------------------

// Rainbow watercolor on rough paper grain. The classic boss row.
labs['combined-rainbow-watercolor-rough-paper-step'] = {
  basePresetId: 'preset-watercolor-grain',
  layer: 'watercolor',
  strokePattern: 'straight',
  tickCount: 40,
  animateDrying: true,
  headline:
    'Rainbow PaintSource (stroke sampling) on a watercolor brush with grain texture, on rough paper. '
    + 'Color should vary along the stroke; brush grain breaks up coverage; paper grain settles pigment.',
  strips: [
    {
      id: 'doc-rainbow', label: 'Rainbow — document',
      paintSource: rainbowGradient(), samplingSpace: 'document',
      initialMutate: def => setMaterialParam(def, 'paperGrainStrength', 0.85),
      controls: [sizeControl(48), opacityControl(1)],
    },
    {
      id: 'stroke-rainbow', label: 'Rainbow — stroke',
      paintSource: rainbowGradient(), samplingSpace: 'stroke',
      initialMutate: def => setMaterialParam(def, 'paperGrainStrength', 0.85),
      controls: [sizeControl(48), opacityControl(1)],
    },
    {
      id: 'stamp-rainbow', label: 'Rainbow — stamp',
      paintSource: rainbowGradient(), samplingSpace: 'stamp',
      initialMutate: def => setMaterialParam(def, 'paperGrainStrength', 0.85),
      controls: [sizeControl(48), opacityControl(1)],
    },
  ],
}

// Two-tone stamp watercolor — vertical gradient sampled per stamp,
// custom-tip uploads still happen on the canvas tab.
labs['combined-two-tone-stamp-watercolor-custom-tip-step'] = {
  basePresetId: 'preset-watercolor-two-tone',
  layer: 'watercolor',
  strokePattern: 'straight',
  tickCount: 35,
  animateDrying: true,
  headline:
    'Two-tone PaintSource (vertical gradient) sampled per stamp on a watercolor brush. '
    + 'Each footprint should show two colors; custom tip uploads still happen on the Canvas tab.',
  strips: [
    {
      id: 'two-tone-stamp', label: 'Two-tone — stamp',
      paintSource: linearGradient({ colorA: '#e63232', colorB: '#f5e833', direction: 'vertical' }),
      samplingSpace: 'stamp',
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'two-tone-doc', label: 'Two-tone — document (compare)',
      paintSource: linearGradient({ colorA: '#e63232', colorB: '#f5e833', direction: 'vertical' }),
      samplingSpace: 'document',
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'three-tone-stamp', label: 'Three-tone — stamp',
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
      controls: [sizeControl(40), opacityControl(1)],
    },
  ],
}

// Region fill + constrained brush — lab can't drive fills, but
// shows the underlying strokes the user will paint inside a region.
labs['combined-region-fill-constrained-brush-step'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  headline:
    'Lab limitation: region clipping + bucket fills require the Canvas tab. Use these strokes as '
    + 'the brush "type" you will then paint into your region with mask / coloring-page mode on.',
  strips: [
    sweepStrip('solid', 'Solid', [sizeControl(28)]),
    {
      id: 'pattern', label: 'Stripes pattern',
      paintSource: proceduralPattern('stripes', { foreground: '#326be8', size: 4, spacing: 12 }),
      controls: [sizeControl(28)],
    },
    {
      id: 'rainbow', label: 'Rainbow',
      paintSource: rainbowGradient(),
      controls: [sizeControl(28)],
    },
  ],
}

// Document pattern + document brush texture — both fields anchored
// to canvas. Two parallel strokes should align identically.
labs['combined-document-pattern-document-texture-step'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  headline:
    'Document-fixed pattern PaintSource × document-fixed brush texture. Pattern + texture stay '
    + 'pinned to canvas across rows; the brush punches holes through both fields.',
  strips: [
    {
      id: 'doc-pattern-grain', label: 'Stripes (doc) × grain',
      paintSource: proceduralPattern('stripes', { foreground: '#326be8', size: 4, spacing: 12 }),
      initialMutate: def => setTextureKind(def, 'grain'),
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'doc-pattern-canvas', label: 'Dots (doc) × canvas',
      paintSource: proceduralPattern('dots', { foreground: '#9e33ed', size: 5, spacing: 16 }),
      initialMutate: def => setTextureKind(def, 'canvas'),
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'doc-checker-grain', label: 'Checker (doc) × grain',
      paintSource: proceduralPattern('checker', { foreground: '#101010', size: 8 }),
      initialMutate: def => setTextureKind(def, 'grain'),
      controls: [sizeControl(40), opacityControl(1)],
    },
  ],
}

// Stroke rainbow + per-stroke texture — color flows along stroke,
// texture follows stroke continuity.
labs['combined-stroke-rainbow-per-stroke-texture-step'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  headline:
    'Rainbow PaintSource sampled in stroke space, paired with a per-stroke brush texture. '
    + 'Color flows along the stroke; texture should follow stroke continuity (no append-batch seams).',
  strips: [
    {
      id: 'rainbow-grain', label: 'Rainbow + grain (stroke)',
      paintSource: rainbowGradient(), samplingSpace: 'stroke',
      initialMutate: def => setTextureKind(def, 'grain'),
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'rainbow-chalk', label: 'Rainbow + chalk (stroke)',
      paintSource: rainbowGradient(), samplingSpace: 'stroke',
      initialMutate: def => setTextureKind(def, 'chalk'),
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'rainbow-crayon', label: 'Rainbow + crayon (stroke)',
      paintSource: rainbowGradient(), samplingSpace: 'stroke',
      initialMutate: def => setTextureKind(def, 'crayon'),
      controls: [sizeControl(40), opacityControl(1)],
    },
  ],
}

// Max complexity boss fight — every system at once.
labs['combined-boss-fight-step'] = {
  basePresetId: 'preset-watercolor-grain',
  layer: 'watercolor',
  strokePattern: 'scurve',
  tickCount: 45,
  animateDrying: true,
  headline:
    'Every system at once: watercolor brush + grain texture + rough paper + dynamic PaintSource. '
    + 'Click "Replay strokes" to watch drying. Region constraint + custom tip still need the Canvas tab.',
  strips: [
    {
      id: 'rainbow-stroke', label: 'Rainbow (stroke) on rough paper',
      paintSource: rainbowGradient(), samplingSpace: 'stroke',
      initialMutate: def => setMaterialParam(def, 'paperGrainStrength', 0.95),
      controls: [sizeControl(48), opacityControl(1)],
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
      initialMutate: def => setMaterialParam(def, 'paperGrainStrength', 0.95),
      controls: [sizeControl(48), opacityControl(1)],
    },
    {
      id: 'radial-doc', label: 'Radial gradient (document) on rough paper',
      paintSource: radialGradient({ innerColor: '#f5e833', outerColor: '#9e33ed' }),
      samplingSpace: 'document',
      initialMutate: def => setMaterialParam(def, 'paperGrainStrength', 0.95),
      controls: [sizeControl(56), opacityControl(1)],
    },
  ],
}

export const TUNING_LABS: Readonly<Record<string, TuningLabSpec>> = labs

export const getTuningLab = (stepId: string): TuningLabSpec | undefined =>
  labs[stepId]
