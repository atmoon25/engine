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
  kind: 'slider', id: 'size', label: 'Size', min: 1, max: 120, step: 1,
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
  kind: 'slider', id: 'spacing', label: 'Spacing', min: 0.05, max: 1, step: 0.01,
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
  headline:
    'A baseline watercolor stroke. Confirm the engine renders without errors before tuning anything else.',
  strips: [
    {
      id: 'baseline', label: 'Baseline',
      controls: [sizeControl(28), opacityControl(1)],
    },
  ],
}

// Brush shape / size / spacing — sweep one knob per strip.
labs['brush-shape-size-spacing'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  headline:
    'Each row sweeps one knob: size, spacing, hardness, smoothing. Adjust the slider on '
    + 'the row to lock in the value you want; rows let you compare values at a glance.',
  strips: [
    sweepStrip('size-min', 'Size — small', [sizeControl(8)],
      def => setStampSize(def, 8)),
    sweepStrip('size-default', 'Size — default', [sizeControl(24)],
      def => setStampSize(def, 24)),
    sweepStrip('size-max', 'Size — large', [sizeControl(64)],
      def => setStampSize(def, 64)),
    sweepStrip('spacing-tight', 'Spacing — tight', [spacingControl(0.08)],
      def => setSpacing(def, 0.08)),
    sweepStrip('spacing-loose', 'Spacing — loose', [spacingControl(0.5)],
      def => setSpacing(def, 0.5)),
    sweepStrip('hardness-soft', 'Hardness — soft', [hardnessControl(0.05)],
      def => setHardness(def, 0.05)),
    sweepStrip('hardness-firm', 'Hardness — firm', [hardnessControl(0.95)],
      def => setHardness(def, 0.95)),
    sweepStrip('smoothing-low', 'Smoothing — low', [smoothingControl(0.05)],
      def => setSmoothing(def, 0.05)),
    sweepStrip('smoothing-high', 'Smoothing — high', [smoothingControl(0.95)],
      def => setSmoothing(def, 0.95)),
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
  ],
}

// PaintSource solid colors — three solid colors. Multi-color
// PaintSources are exercised on the Canvas tab.
labs['paintsource-solid-gradient-rainbow'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  headline:
    'V1 lab limitation: PaintSource is supplied at stroke begin and the lab uses one solid color '
    + 'per row. Use the Canvas tab to drive gradient / rainbow PaintSources end-to-end.',
  strips: [
    {
      id: 'red', label: 'Solid red',
      strokeColor: { r: 0.85, g: 0.18, b: 0.18, a: 1 },
      controls: [opacityControl(1)],
    },
    {
      id: 'blue', label: 'Solid blue',
      strokeColor: { r: 0.20, g: 0.40, b: 0.85, a: 1 },
      controls: [opacityControl(1)],
    },
    {
      id: 'green', label: 'Solid green',
      strokeColor: { r: 0.20, g: 0.65, b: 0.30, a: 1 },
      controls: [opacityControl(1)],
    },
  ],
}

// Watercolor material — wet behavior knobs across multiple strips.
labs['watercolor-material'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'straight',
  tickCount: 35,
  headline:
    'Each row is a real watercolor stroke with one knob set to a low / high value. '
    + 'Click "Replay strokes" after adjusting to re-run drying ticks and watch the difference.',
  strips: [
    sweepStrip('flow-low', 'Flow — low',
      [wcParamSlider('flow', 'Flow', 0.2)],
      def => setMaterialParam(def, 'flow', 0.2)),
    sweepStrip('flow-high', 'Flow — high',
      [wcParamSlider('flow', 'Flow', 0.9)],
      def => setMaterialParam(def, 'flow', 0.9)),
    sweepStrip('wetness-low', 'Wetness — low',
      [wcParamSlider('wetness', 'Wetness', 0.2)],
      def => setMaterialParam(def, 'wetness', 0.2)),
    sweepStrip('wetness-high', 'Wetness — high',
      [wcParamSlider('wetness', 'Wetness', 0.95)],
      def => setMaterialParam(def, 'wetness', 0.95)),
    sweepStrip('drying-fast', 'Drying — fast',
      [wcParamSlider('dryingRate', 'Drying rate', 0.9)],
      def => setMaterialParam(def, 'dryingRate', 0.9)),
    sweepStrip('drying-slow', 'Drying — slow',
      [wcParamSlider('dryingRate', 'Drying rate', 0.05)],
      def => setMaterialParam(def, 'dryingRate', 0.05)),
    sweepStrip('edge-low', 'Edge darkening — low',
      [wcParamSlider('edgeDarkening', 'Edge darkening', 0.05)],
      def => setMaterialParam(def, 'edgeDarkening', 0.05)),
    sweepStrip('edge-high', 'Edge darkening — high',
      [wcParamSlider('edgeDarkening', 'Edge darkening', 0.95)],
      def => setMaterialParam(def, 'edgeDarkening', 0.95)),
  ],
}

// Paper / surface — strip per paper preset, on a single watercolor brush.
labs['paper-surface'] = {
  basePresetId: 'preset-watercolor-round',
  layer: 'watercolor',
  strokePattern: 'straight',
  tickCount: 30,
  headline:
    'Each row uses a different paper preset (via paperGrainStrength steps). Look for visibly '
    + 'different grain settling; paper grain stays fixed to the canvas, not the stroke.',
  strips: [
    sweepStrip('paper-light', 'Paper grain — light',
      [wcParamSlider('paperGrainStrength', 'Paper grain', 0.2)],
      def => setMaterialParam(def, 'paperGrainStrength', 0.2)),
    sweepStrip('paper-medium', 'Paper grain — medium',
      [wcParamSlider('paperGrainStrength', 'Paper grain', 0.6)],
      def => setMaterialParam(def, 'paperGrainStrength', 0.6)),
    sweepStrip('paper-heavy', 'Paper grain — heavy',
      [wcParamSlider('paperGrainStrength', 'Paper grain', 0.95)],
      def => setMaterialParam(def, 'paperGrainStrength', 0.95)),
  ],
}

// Eraser / composite / history — opacity progression.
labs['eraser-composite-history'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  headline:
    'V1 lab limitation: erase mode requires another stroke layer. The lab shows opacity '
    + 'progression; use the Canvas tab to exercise eraser + undo/redo end-to-end.',
  strips: [
    sweepStrip('opacity-low', 'Opacity — low', [opacityControl(0.2)],
      def => setStampOpacity(def, 0.2)),
    sweepStrip('opacity-mid', 'Opacity — mid', [opacityControl(0.6)],
      def => setStampOpacity(def, 0.6)),
    sweepStrip('opacity-high', 'Opacity — high', [opacityControl(1)],
      def => setStampOpacity(def, 1)),
  ],
}

// Custom tip — placeholder lab using shape.kind variations.
labs['custom-tip'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  headline:
    'V1 lab limitation: custom tip uploads happen on the Canvas tab. The lab shows the '
    + 'baseline round brush so you can compare it side-by-side with a custom tip in the canvas.',
  strips: [
    sweepStrip('round-baseline', 'Round (baseline)', [sizeControl(36)]),
  ],
}

// Pattern / image PaintSource — solid color rows; the canvas tab is the
// real surface for image / pattern PaintSources.
labs['paintsource-pattern-image'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  headline:
    'V1 lab limitation: pattern / image PaintSources are exercised on the Canvas tab. '
    + 'These rows show the underlying brush coverage — color is replaced by the PaintSource.',
  strips: [
    sweepStrip('coverage-1', 'Coverage row 1', [sizeControl(20)]),
    sweepStrip('coverage-2', 'Coverage row 2', [sizeControl(40)]),
  ],
}

// Sampling spaces — same caveat as pattern lab.
labs['sampling-spaces'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'straight',
  headline:
    'V1 lab limitation: sampling space affects PaintSources, which the Canvas tab drives. '
    + 'Adjust spacing here to feel how stamp density interacts with stamp-space sampling.',
  strips: [
    sweepStrip('spacing-tight', 'Stamp density — tight', [spacingControl(0.08)],
      def => setSpacing(def, 0.08)),
    sweepStrip('spacing-default', 'Stamp density — default', [spacingControl(0.18)],
      def => setSpacing(def, 0.18)),
    sweepStrip('spacing-loose', 'Stamp density — loose', [spacingControl(0.4)],
      def => setSpacing(def, 0.4)),
  ],
}

// Constraints / regions — paint_raster lab; strokes always paint
// without constraint here. The Canvas tab is the place to drive
// region-locked strokes.
labs['constraints-regions'] = {
  basePresetId: 'preset-acrylic-round',
  layer: 'paint_raster',
  strokePattern: 'scurve',
  headline:
    'V1 lab limitation: constraint / region clipping is canvas-tab driven. The lab shows '
    + 'the raw stroke — open the Canvas tab and toggle the mask demo to see clipping.',
  strips: [
    sweepStrip('default-stroke', 'Unconstrained stroke', [sizeControl(28)]),
  ],
}

export const TUNING_LABS: Readonly<Record<string, TuningLabSpec>> = labs

export const getTuningLab = (stepId: string): TuningLabSpec | undefined =>
  labs[stepId]
