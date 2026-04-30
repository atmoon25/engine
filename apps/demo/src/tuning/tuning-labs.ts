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
  horizontalLinearGradient, horizontalRainbow, proceduralPattern,
  radialGradient, verticalLinearGradient,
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
labs['brush-hardness'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  headline:
    'Brush hardness at minimum (0 = fully feathered), default (0.5), and maximum '
    + '(1.0 = crisp edges, no falloff).',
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
    'Each row uses a different texture kind. Adjust scale and mapping to dial in the look. '
    + 'Color should not change across rows — only coverage / mass.',
  strips: [
    sweepStrip('tex-none', 'Texture — none', [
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
    ], def => setTextureKind(def, 'none')),
    sweepStrip('tex-grain', 'Texture — grain', [
      {
        kind: 'slider', id: 'scale', label: 'Scale', min: 0.25, max: 4, step: 0.05,
        defaultValue: 1, apply: setTextureScale,
      },
      {
        kind: 'select', id: 'mapping', label: 'Mapping',
        options: [
          { value: 'document', label: 'Document' },
          { value: 'per-stroke', label: 'Per-stroke' },
          { value: 'per-stamp', label: 'Per-stamp' },
        ],
        defaultValue: 'per-stroke', apply: setTextureMapping,
      },
    ], def => setTextureKind(def, 'grain')),
    sweepStrip('tex-chalk', 'Texture — chalk', [
      {
        kind: 'slider', id: 'scale', label: 'Scale', min: 0.25, max: 4, step: 0.05,
        defaultValue: 1, apply: setTextureScale,
      },
    ], def => setTextureKind(def, 'chalk')),
    sweepStrip('tex-canvas', 'Texture — canvas', [
      {
        kind: 'slider', id: 'scale', label: 'Scale', min: 0.25, max: 4, step: 0.05,
        defaultValue: 1, apply: setTextureScale,
      },
    ], def => setTextureKind(def, 'canvas')),
    {
      id: 'tex-grain-rainbow', label: 'Grain × rainbow PaintSource',
      paintSource: horizontalRainbow(),
      initialMutate: def => setTextureKind(def, 'grain'),
      controls: [
        {
          kind: 'slider', id: 'scale', label: 'Scale', min: 0.25, max: 4, step: 0.05,
          defaultValue: 1, apply: setTextureScale,
        },
      ],
    },
  ],
}

// PaintSource — real solid / linear / radial / rainbow PaintSources
// rendered as live engine strokes. The canvas tab is where multi-
// color PaintSources are also exercised, but every kind is visible
// here so the user can pick and tune in one place.
labs['paintsource-solid-gradient-rainbow'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  headline:
    'Each row uses a different PaintSource kind: solid, horizontal gradient, vertical gradient, '
    + 'radial, and rainbow. Color should be stable for solids; gradients should show smooth variation; '
    + 'rainbow should not collapse to one tone.',
  strips: [
    {
      id: 'solid-red', label: 'Solid red',
      strokeColor: { r: 0.85, g: 0.18, b: 0.18, a: 1 },
      controls: [sizeControl(28), opacityControl(1)],
    },
    {
      id: 'linear-h', label: 'Linear gradient (horizontal)',
      paintSource: horizontalLinearGradient([
        { offset: 0, color: { r: 0.92, g: 0.18, b: 0.18, a: 1 } },
        { offset: 1, color: { r: 0.20, g: 0.42, b: 0.92, a: 1 } },
      ]),
      controls: [sizeControl(28), opacityControl(1)],
    },
    {
      id: 'linear-v', label: 'Linear gradient (vertical)',
      paintSource: verticalLinearGradient(
        { r: 0.96, g: 0.91, b: 0.20, a: 1 },
        { r: 0.20, g: 0.78, b: 0.30, a: 1 },
      ),
      controls: [sizeControl(28), opacityControl(1)],
    },
    {
      id: 'radial', label: 'Radial gradient',
      paintSource: radialGradient(
        { r: 0.96, g: 0.91, b: 0.20, a: 1 },
        { r: 0.62, g: 0.20, b: 0.92, a: 1 },
      ),
      controls: [sizeControl(28), opacityControl(1)],
    },
    {
      id: 'rainbow', label: 'Rainbow gradient',
      paintSource: horizontalRainbow(),
      controls: [sizeControl(28), opacityControl(1)],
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

// Watercolor — drying rate at minimum / default / maximum.
// Engine convention is [0, 1]; default 0.3 (WATERCOLOR_DEFAULTS).
labs['watercolor-drying'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'straight',
  tickCount: 35,
  animateDrying: true,
  headline:
    'Drying rate at minimum (0 = never dries), default (0.3), and maximum '
    + '(1.0 = dries every tick). Slow drying lets pigment migrate; fast drying '
    + 'locks the deposit. Click "Replay strokes" to re-tick.',
  strips: [
    sweepStrip('drying-min', 'Drying rate — minimum (0.0)',
      [wcParamSlider('dryingRate', 'Drying rate', 0.0)],
      def => setMaterialParam(def, 'dryingRate', 0.0)),
    sweepStrip('drying-default', 'Drying rate — default (0.3)',
      [wcParamSlider('dryingRate', 'Drying rate', 0.3)],
      def => setMaterialParam(def, 'dryingRate', 0.3)),
    sweepStrip('drying-max', 'Drying rate — maximum (1.0)',
      [wcParamSlider('dryingRate', 'Drying rate', 1.0)],
      def => setMaterialParam(def, 'dryingRate', 1.0)),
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
labs['paper-surface'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'straight',
  tickCount: 30,
  animateDrying: true,
  headline:
    'Paper grain strength at minimum (0 = flat paper), default (0.5), and maximum '
    + '(1.0 = full paper texture). Look for visibly different grain settling; paper grain '
    + 'stays fixed to the canvas.',
  strips: [
    sweepStrip('paper-min', 'Paper grain — minimum (0.0)',
      [wcParamSlider('paperGrainStrength', 'Paper grain', 0.0)],
      def => setMaterialParam(def, 'paperGrainStrength', 0.0)),
    sweepStrip('paper-default', 'Paper grain — default (0.5)',
      [wcParamSlider('paperGrainStrength', 'Paper grain', 0.5)],
      def => setMaterialParam(def, 'paperGrainStrength', 0.5)),
    sweepStrip('paper-max', 'Paper grain — maximum (1.0)',
      [wcParamSlider('paperGrainStrength', 'Paper grain', 1.0)],
      def => setMaterialParam(def, 'paperGrainStrength', 1.0)),
  ],
}

// Eraser / composite / history — opacity at minimum / default / maximum.
// Engine convention is [0, 1].
labs['eraser-composite-history'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  headline:
    'V1 lab limitation: erase mode requires another stroke layer. The lab shows opacity '
    + 'progression; use the Canvas tab to exercise eraser + undo/redo end-to-end.',
  strips: [
    sweepStrip('opacity-min', 'Opacity — minimum (0.0 = invisible)', [opacityControl(0.0)],
      def => setStampOpacity(def, 0.0)),
    sweepStrip('opacity-default', 'Opacity — default (0.5)', [opacityControl(0.5)],
      def => setStampOpacity(def, 0.5)),
    sweepStrip('opacity-max', 'Opacity — maximum (1.0)', [opacityControl(1.0)],
      def => setStampOpacity(def, 1.0)),
  ],
}

// Custom tip — show how brush silhouette + PaintSource layer
// together. The shape comes from the round brush (custom tip
// uploads still happen on the canvas tab) but PaintSource demos
// here let the user feel how alpha + paint stack.
labs['custom-tip'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  headline:
    'Custom tip uploads happen on the Canvas tab. Here you can see how the default round '
    + 'silhouette combines with PaintSource — alpha-modulated coverage + paint-driven color.',
  strips: [
    sweepStrip('round-solid', 'Round + solid', [sizeControl(40), opacityControl(1)]),
    {
      id: 'round-rainbow', label: 'Round + rainbow',
      paintSource: horizontalRainbow(),
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'round-stripes', label: 'Round + stripes',
      paintSource: proceduralPattern('stripes', { r: 0.20, g: 0.42, b: 0.92, a: 1 }, 4, 12),
      controls: [sizeControl(40), opacityControl(1)],
    },
  ],
}

// Pattern PaintSource — every built-in procedural pattern as a live
// stroke. Image-pattern PaintSources still need an image upload
// (canvas tab) but procedural patterns work purely from settings.
labs['paintsource-pattern-image'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  headline:
    'Each row is a real procedural-pattern PaintSource stroke. Patterns are document-fixed — '
    + 'the brush coverage punches through the pattern field. Image PaintSources still require an '
    + 'upload on the Canvas tab.',
  strips: [
    {
      id: 'dots', label: 'Dots',
      paintSource: proceduralPattern('dots', { r: 0.16, g: 0.16, b: 0.16, a: 1 }, 4, 14),
      controls: [sizeControl(36), opacityControl(1)],
    },
    {
      id: 'stripes', label: 'Stripes',
      paintSource: proceduralPattern('stripes', { r: 0.20, g: 0.42, b: 0.92, a: 1 }, 4, 12),
      controls: [sizeControl(36), opacityControl(1)],
    },
    {
      id: 'checker', label: 'Checker',
      paintSource: proceduralPattern('checker', { r: 0.10, g: 0.10, b: 0.10, a: 1 }, 8),
      controls: [sizeControl(36), opacityControl(1)],
    },
    {
      id: 'stars', label: 'Stars',
      paintSource: proceduralPattern('stars', { r: 0.96, g: 0.65, b: 0.18, a: 1 }, 6, 22),
      controls: [sizeControl(36), opacityControl(1)],
    },
    {
      id: 'paper-grain', label: 'Paper-grain',
      paintSource: proceduralPattern('paper-grain', { r: 0.30, g: 0.20, b: 0.65, a: 1 }),
      controls: [sizeControl(36), opacityControl(1)],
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
    + 'along stroke direction; Stamp = resets inside each footprint. Look for visibly distinct rows.',
  strips: [
    {
      id: 'rainbow-doc', label: 'Rainbow — document',
      paintSource: horizontalRainbow(),
      samplingSpace: 'document',
      controls: [sizeControl(28), spacingControl(0.18)],
    },
    {
      id: 'rainbow-stroke', label: 'Rainbow — stroke',
      paintSource: horizontalRainbow(),
      samplingSpace: 'stroke',
      controls: [sizeControl(28), spacingControl(0.18)],
    },
    {
      id: 'rainbow-stamp', label: 'Rainbow — stamp',
      paintSource: horizontalRainbow(),
      samplingSpace: 'stamp',
      controls: [sizeControl(28), spacingControl(0.18)],
    },
    {
      id: 'stripes-doc', label: 'Stripes — document',
      paintSource: proceduralPattern('stripes', { r: 0.20, g: 0.42, b: 0.92, a: 1 }, 4, 12),
      samplingSpace: 'document',
      controls: [sizeControl(36), spacingControl(0.18)],
    },
    {
      id: 'stripes-stamp', label: 'Stripes — stamp',
      paintSource: proceduralPattern('stripes', { r: 0.20, g: 0.42, b: 0.92, a: 1 }, 4, 12),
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
      paintSource: horizontalRainbow(),
      controls: [sizeControl(28), opacityControl(1)],
    },
    {
      id: 'pattern-stroke', label: 'Stripes PaintSource',
      paintSource: proceduralPattern('stripes', { r: 0.20, g: 0.42, b: 0.92, a: 1 }, 4, 12),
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
      paintSource: horizontalRainbow(),
      initialMutate: def => setTextureKind(def, 'grain'),
      controls: [{
        kind: 'slider', id: 'scale', label: 'Texture scale', min: 0.25, max: 4, step: 0.05,
        defaultValue: 1, apply: setTextureScale,
      }],
    },
    {
      id: 'rainbow-chalk', label: 'Rainbow + chalk',
      paintSource: horizontalRainbow(),
      initialMutate: def => setTextureKind(def, 'chalk'),
      controls: [{
        kind: 'slider', id: 'scale', label: 'Texture scale', min: 0.25, max: 4, step: 0.05,
        defaultValue: 1, apply: setTextureScale,
      }],
    },
    {
      id: 'rainbow-canvas', label: 'Rainbow + canvas',
      paintSource: horizontalRainbow(),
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
      paintSource: horizontalRainbow(), samplingSpace: 'document',
      controls: [sizeControl(32)],
    },
    {
      id: 'rainbow-stroke', label: 'Rainbow — stroke',
      paintSource: horizontalRainbow(), samplingSpace: 'stroke',
      controls: [sizeControl(32)],
    },
    {
      id: 'rainbow-stamp', label: 'Rainbow — stamp',
      paintSource: horizontalRainbow(), samplingSpace: 'stamp',
      controls: [sizeControl(32)],
    },
    {
      id: 'stripes-stamp', label: 'Stripes — stamp',
      paintSource: proceduralPattern('stripes', { r: 0.20, g: 0.42, b: 0.92, a: 1 }, 4, 12),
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
      paintSource: horizontalRainbow(),
      controls: [sizeControl(32), opacityControl(1)],
    },
    {
      id: 'wc-vgrad', label: 'Vertical gradient watercolor',
      paintSource: verticalLinearGradient(
        { r: 0.96, g: 0.91, b: 0.20, a: 1 },
        { r: 0.20, g: 0.78, b: 0.30, a: 1 },
      ),
      controls: [sizeControl(32), opacityControl(1)],
    },
    {
      id: 'wc-radial', label: 'Radial gradient watercolor',
      paintSource: radialGradient(
        { r: 0.96, g: 0.91, b: 0.20, a: 1 },
        { r: 0.62, g: 0.20, b: 0.92, a: 1 },
      ),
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
      paintSource: horizontalRainbow(), controls: [sizeControl(28)],
    },
    {
      id: 'pattern-dots', label: 'Dots pattern',
      paintSource: proceduralPattern('dots', { r: 0.16, g: 0.16, b: 0.16, a: 1 }, 4, 14),
      controls: [sizeControl(32)],
    },
  ],
}

// Preview / final / pen-up stability — same stroke at different
// sizes / opacities. The replay button is the key UX: clicking it
// re-runs strokes and ticks so the user can spot pen-up "pop".
labs['preview-final-pen-up'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'pressure-ramp',
  tickCount: 30,
  animateDrying: true,
  headline:
    'Pressure-ramp watercolor strokes. Click "Replay strokes" — the final committed result should '
    + 'match what was visible mid-stroke. Pen-up "pop" means the bake recolors the stroke.',
  strips: [
    {
      id: 'small', label: 'Small',
      controls: [sizeControl(16), opacityControl(1)],
    },
    {
      id: 'medium', label: 'Medium',
      controls: [sizeControl(32), opacityControl(1)],
    },
    {
      id: 'large', label: 'Large',
      controls: [sizeControl(56), opacityControl(1)],
    },
    {
      id: 'rainbow', label: 'Rainbow (large)',
      paintSource: horizontalRainbow(),
      controls: [sizeControl(48), opacityControl(1)],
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
      paintSource: horizontalRainbow(), samplingSpace: 'document',
      initialMutate: def => setMaterialParam(def, 'paperGrainStrength', 0.85),
      controls: [sizeControl(48), opacityControl(1)],
    },
    {
      id: 'stroke-rainbow', label: 'Rainbow — stroke',
      paintSource: horizontalRainbow(), samplingSpace: 'stroke',
      initialMutate: def => setMaterialParam(def, 'paperGrainStrength', 0.85),
      controls: [sizeControl(48), opacityControl(1)],
    },
    {
      id: 'stamp-rainbow', label: 'Rainbow — stamp',
      paintSource: horizontalRainbow(), samplingSpace: 'stamp',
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
      paintSource: verticalLinearGradient(
        { r: 0.92, g: 0.18, b: 0.18, a: 1 },
        { r: 0.96, g: 0.91, b: 0.20, a: 1 },
      ),
      samplingSpace: 'stamp',
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'two-tone-doc', label: 'Two-tone — document (compare)',
      paintSource: verticalLinearGradient(
        { r: 0.92, g: 0.18, b: 0.18, a: 1 },
        { r: 0.96, g: 0.91, b: 0.20, a: 1 },
      ),
      samplingSpace: 'document',
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'three-tone-stamp', label: 'Three-tone — stamp',
      paintSource: () => ({
        kind: 'linear-gradient',
        from: { x: 0, y: 0 }, to: { x: 0, y: 1 },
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
      paintSource: proceduralPattern('stripes', { r: 0.20, g: 0.42, b: 0.92, a: 1 }, 4, 12),
      controls: [sizeControl(28)],
    },
    {
      id: 'rainbow', label: 'Rainbow',
      paintSource: horizontalRainbow(),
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
      paintSource: proceduralPattern('stripes', { r: 0.20, g: 0.42, b: 0.92, a: 1 }, 4, 12),
      initialMutate: def => setTextureKind(def, 'grain'),
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'doc-pattern-canvas', label: 'Dots (doc) × canvas',
      paintSource: proceduralPattern('dots', { r: 0.62, g: 0.20, b: 0.92, a: 1 }, 5, 16),
      initialMutate: def => setTextureKind(def, 'canvas'),
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'doc-checker-grain', label: 'Checker (doc) × grain',
      paintSource: proceduralPattern('checker', { r: 0.10, g: 0.10, b: 0.10, a: 1 }, 8),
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
      paintSource: horizontalRainbow(), samplingSpace: 'stroke',
      initialMutate: def => setTextureKind(def, 'grain'),
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'rainbow-chalk', label: 'Rainbow + chalk (stroke)',
      paintSource: horizontalRainbow(), samplingSpace: 'stroke',
      initialMutate: def => setTextureKind(def, 'chalk'),
      controls: [sizeControl(40), opacityControl(1)],
    },
    {
      id: 'rainbow-crayon', label: 'Rainbow + crayon (stroke)',
      paintSource: horizontalRainbow(), samplingSpace: 'stroke',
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
      paintSource: horizontalRainbow(), samplingSpace: 'stroke',
      initialMutate: def => setMaterialParam(def, 'paperGrainStrength', 0.95),
      controls: [sizeControl(48), opacityControl(1)],
    },
    {
      id: 'three-tone-stamp', label: 'Three-tone (stamp) on rough paper',
      paintSource: () => ({
        kind: 'linear-gradient',
        from: { x: 0, y: 0 }, to: { x: 0, y: 1 },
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
      paintSource: radialGradient(
        { r: 0.96, g: 0.91, b: 0.20, a: 1 },
        { r: 0.62, g: 0.20, b: 0.92, a: 1 },
      ),
      samplingSpace: 'document',
      initialMutate: def => setMaterialParam(def, 'paperGrainStrength', 0.95),
      controls: [sizeControl(56), opacityControl(1)],
    },
  ],
}

export const TUNING_LABS: Readonly<Record<string, TuningLabSpec>> = labs

export const getTuningLab = (stepId: string): TuningLabSpec | undefined =>
  labs[stepId]
