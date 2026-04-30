/**
 * Phase 1 — Individual systems. Tune one stage of the pipeline at a
 * time so the user can isolate behavior before stacking systems in
 * later phases.
 */

import type { TuningStep } from './tuning-types.js'

export const STEPS_PHASE_INDIVIDUAL: readonly TuningStep[] = [
  {
    id: 'setup-baseline',
    phase: 'individual',
    title: 'Setup / Baseline',
    stage: 'composite',
    summary:
      'Pick a baseline brush, paint type, layer family, and replay pattern. Establish the canvas for the rest of the wizard.',
    whyItMatters:
      'Every later step interprets results relative to this baseline. A confused baseline makes later regressions ambiguous.',
    whatToLookFor: [
      'A normal stroke renders without noticeable artifacts',
      'Undo/redo restores cleanly',
      'Layer family and paper type match the intent',
    ],
    idealResult: [
      'A short freehand stroke on the active layer that commits as one history entry',
      'Status bar reflects the chosen brush',
    ],
    commonProblems: [
      'Wrong layer family quietly disables watercolor behavior',
      'Old preview tiles linger from a previous tab',
    ],
    controlGroups: [
      {
        id: 'baseline',
        title: 'Baseline',
        description: 'Pick the starting brush, paint, and layer for the rest of the wizard.',
        controls: [
          {
            kind: 'select',
            id: 'baselineBrushFamily',
            label: 'Brush family',
            options: [
              { value: 'pencil', label: 'Pencil' },
              { value: 'marker', label: 'Marker' },
              { value: 'watercolor', label: 'Watercolor' },
              { value: 'acrylic', label: 'Acrylic' },
              { value: 'eraser', label: 'Eraser' },
            ],
            defaultValue: 'watercolor',
          },
          {
            kind: 'select',
            id: 'baselinePaintType',
            label: 'PaintSource type',
            options: [
              { value: 'solid', label: 'Solid color' },
              { value: 'linearGradient', label: 'Linear gradient' },
              { value: 'rainbowGradient', label: 'Rainbow gradient' },
              { value: 'pattern', label: 'Pattern' },
              { value: 'imageTexture', label: 'Image texture' },
            ],
            defaultValue: 'solid',
          },
          {
            kind: 'select',
            id: 'baselineLayerFamily',
            label: 'Layer family',
            options: [
              { value: 'paint_raster', label: 'paint_raster (normal)' },
              { value: 'material_raster:watercolor', label: 'material_raster (watercolor)' },
            ],
            defaultValue: 'material_raster:watercolor',
          },
          {
            kind: 'select',
            id: 'baselinePaper',
            label: 'Paper type (watercolor only)',
            options: [
              { value: 'cold-press-140', label: 'Cold press 140' },
              { value: 'hot-press', label: 'Hot press' },
              { value: 'rough', label: 'Rough' },
              { value: 'none', label: 'No paper texture' },
            ],
            defaultValue: 'cold-press-140',
          },
          {
            kind: 'select',
            id: 'baselineReplayPattern',
            label: 'Replay pattern',
            options: [
              { value: 'sweep-horizontal', label: 'Horizontal sweep' },
              { value: 'curved-arc', label: 'Curved arc' },
              { value: 'pressure-ramp', label: 'Pressure ramp' },
              { value: 'spiral', label: 'Spiral' },
            ],
            defaultValue: 'sweep-horizontal',
          },
        ],
      },
    ],
    scenarios: ['focus-baseline-stroke'],
    qaChecks: [
      { id: 'baseline-draw', label: 'Can draw a basic stroke' },
      { id: 'baseline-undo', label: 'Undo / redo works' },
      { id: 'baseline-export', label: 'Export will capture the selected baseline' },
    ],
    debugOverlays: [
      { id: 'stroke-path', label: 'Stroke path', wired: false, description: 'Path the engine sampled along the stroke.' },
      { id: 'stamp-centers', label: 'Stamp centers', wired: false },
    ],
  },
  {
    id: 'brush-size',
    phase: 'individual',
    title: 'Brush — size',
    stage: 'coverage',
    summary: 'Tune brush size at small / default / large.',
    whyItMatters:
      'Size is the most-tuned knob. Establishing a clear small / default / large feel here informs every later step.',
    whatToLookFor: [
      'Predictable scaling across sizes',
      'No coverage gaps at small sizes',
      'No banding / aliasing at large sizes',
    ],
    idealResult: ['Each size feels right for the brush family.'],
    commonProblems: [
      'Small sizes go invisible',
      'Large sizes lose stamp continuity',
    ],
    controlGroups: [],
    scenarios: ['focus-baseline-stroke'],
    qaChecks: [
      { id: 'size-small-visible', label: 'Small size renders cleanly' },
      { id: 'size-large-continuous', label: 'Large size stays continuous' },
    ],
    debugOverlays: [
      { id: 'stamp-centers', label: 'Stamp centers', wired: false },
      { id: 'coverage-alpha', label: 'Coverage alpha', wired: false },
    ],
  },
  {
    id: 'brush-spacing',
    phase: 'individual',
    title: 'Brush — spacing',
    stage: 'coverage',
    summary: 'Tune stroke spacing at tight / default / loose.',
    whyItMatters:
      'Spacing controls how often a stamp lands along the path. Too wide reads as a dotted line; too tight wastes GPU time.',
    whatToLookFor: [
      'Continuous stroke at default',
      'Tight spacing = solid coverage',
      'Loose spacing = visible stamps',
    ],
    idealResult: ['Default spacing produces a continuous stroke; loose / tight read distinct.'],
    commonProblems: [
      'Default too loose — visible stamps under fast strokes',
      'Default too tight — wastes GPU on overlap',
    ],
    controlGroups: [],
    scenarios: ['focus-baseline-stroke'],
    qaChecks: [
      { id: 'spacing-default-continuous', label: 'Default spacing is continuous' },
      { id: 'spacing-loose-stamps-visible', label: 'Loose spacing shows individual stamps' },
    ],
    debugOverlays: [
      { id: 'stamp-centers', label: 'Stamp centers', wired: false },
      { id: 'stroke-path', label: 'Stroke path', wired: false },
    ],
  },
  {
    id: 'brush-hardness',
    phase: 'individual',
    title: 'Brush — hardness',
    stage: 'coverage',
    summary: 'Tune brush hardness at soft / default / firm.',
    whyItMatters:
      'Hardness controls the falloff of a stamp footprint — too soft reads as a smudge, too firm shows hard pixel edges.',
    whatToLookFor: [
      'Soft = feathered edges',
      'Firm = crisp edges',
      'No halos at extremes',
    ],
    idealResult: ['Soft and firm read as visibly different but neither produces halos.'],
    commonProblems: [
      'Soft strokes look hazy',
      'Firm strokes show stairstepping',
    ],
    controlGroups: [],
    scenarios: ['focus-baseline-stroke'],
    qaChecks: [
      { id: 'hardness-soft-feathered', label: 'Soft hardness feathers cleanly' },
      { id: 'hardness-firm-crisp', label: 'Firm hardness stays crisp' },
    ],
    debugOverlays: [
      { id: 'coverage-alpha', label: 'Coverage alpha', wired: false },
    ],
  },
  {
    id: 'brush-smoothing',
    phase: 'individual',
    title: 'Brush — smoothing',
    stage: 'coverage',
    summary: 'Tune path smoothing at low / default / high.',
    whyItMatters:
      'Smoothing trades input fidelity for stroke quality. Too high feels laggy; too low shows pointer jitter.',
    whatToLookFor: [
      'Low smoothing follows pointer jitter',
      'High smoothing produces smooth but lagging strokes',
      'Default feels responsive',
    ],
    idealResult: ['Default smoothing balances responsiveness with smoothness.'],
    commonProblems: [
      'High smoothing introduces visible lag',
      'Low smoothing shows pointer jitter as bumps',
    ],
    controlGroups: [],
    scenarios: ['focus-baseline-stroke'],
    qaChecks: [
      { id: 'smoothing-default-responsive', label: 'Default smoothing feels responsive' },
      { id: 'smoothing-high-smooth', label: 'High smoothing is smooth without obvious lag' },
    ],
    debugOverlays: [
      { id: 'stroke-path', label: 'Stroke path', wired: false },
    ],
  },
  {
    id: 'brush-texture',
    phase: 'individual',
    title: 'Brush texture',
    stage: 'coverage',
    summary:
      'Brush texture modulates coverage / mass — never color. Tune scale, mapping, and strength so the texture feels like part of the brush rather than a tint.',
    whyItMatters:
      'Brush texture and PaintSource sit on the same pipeline boundary; any leakage tints the wrong system. Catching that here prevents downstream confusion.',
    whatToLookFor: [
      'Texture punches transparent holes or attenuates mass',
      'Color (PaintSource) does not shift inside the texture',
      'Mapping (document / per-stroke / per-stamp) is intuitive',
    ],
    idealResult: [
      'Stroke shows brush grain breaking up coverage',
      'Switching mapping changes only the spatial layout, not the hue',
    ],
    commonProblems: [
      'Texture appears to recolor the stroke',
      'Silent fallback when an unsupported mapping is selected',
      'Per-stamp texture phase resets visibly between dabs',
    ],
    controlGroups: [
      {
        id: 'brush-texture',
        title: 'Brush texture controls',
        controls: [
          {
            kind: 'select',
            id: 'textureKind',
            label: 'Texture kind',
            options: [
              { value: 'none', label: 'None' },
              { value: 'grain', label: 'Grain' },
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
            defaultValue: 'grain',
          },
          {
            kind: 'select',
            id: 'textureMapping',
            label: 'Mapping',
            options: [
              { value: 'document', label: 'Document' },
              { value: 'per-stroke', label: 'Per-stroke' },
              { value: 'per-stamp', label: 'Per-stamp' },
              { value: 'rolling', label: 'Rolling (PaintSource: rejected)' },
            ],
            defaultValue: 'per-stroke',
          },
          { kind: 'slider', id: 'textureScale', label: 'Scale', min: 0.1, max: 4, step: 0.1, defaultValue: 1 },
          { kind: 'slider', id: 'textureStrength', label: 'Strength', min: 0, max: 1, step: 0.01, defaultValue: 1 },
        ],
      },
    ],
    scenarios: ['focus-textured-rainbow', 'interaction-document-texture-alignment', 'interaction-rolling-rejected'],
    qaChecks: [
      { id: 'texture-breakup', label: 'Texture visibly breaks up coverage' },
      { id: 'texture-no-recolor', label: 'Texture does not recolor the stroke' },
      { id: 'texture-mapping-clear', label: 'Document / per-stroke / per-stamp behavior is understandable' },
      { id: 'texture-no-silent-fallback', label: 'No silent fallback on unsupported combos' },
    ],
    debugOverlays: [
      { id: 'brush-texture-alpha', label: 'Brush texture alpha', wired: false },
      { id: 'coverage-alpha', label: 'Coverage alpha', wired: false },
      { id: 'stamp-centers', label: 'Stamp centers', wired: false },
    ],
  },
  {
    id: 'custom-tip',
    phase: 'individual',
    title: 'Custom tip',
    stage: 'coverage',
    summary:
      'Custom tip controls the brush silhouette via an alpha asset. Confirms tip is honored without altering PaintSource color.',
    whyItMatters:
      'Custom tip alpha must combine with PaintSource and brush texture without recoloring or silently disappearing.',
    whatToLookFor: [
      'Tip silhouette is respected through the whole stroke',
      'Tip is stable; no wobble across stamps',
      'PaintSource color is unaffected by tip alpha',
    ],
    idealResult: [
      'Footprint matches the asset shape; PaintSource fills the masked area',
    ],
    commonProblems: [
      'Custom tip silently falls back to a round brush',
      'Tip alpha leaks into composite as gray fringe',
    ],
    controlGroups: [
      {
        id: 'custom-tip',
        title: 'Custom tip',
        description: 'Tip asset selection. Live wiring is read-only here; pick a tip and validate visually.',
        controls: [
          {
            kind: 'select',
            id: 'customTipAsset',
            label: 'Tip asset',
            options: [
              { value: 'default-round', label: 'Default round' },
              { value: 'star', label: 'Star' },
              { value: 'half-mask', label: 'Left-half mask' },
              { value: 'custom-upload', label: 'Custom (upload via Brush settings)' },
            ],
            defaultValue: 'default-round',
            wired: false,
          },
        ],
      },
    ],
    scenarios: ['focus-custom-tip-solid'],
    qaChecks: [
      { id: 'tip-silhouette', label: 'Tip silhouette is respected' },
      { id: 'tip-stable', label: 'Tip is stable during stroke' },
      { id: 'tip-no-recolor', label: 'Custom tip does not change PaintSource color' },
    ],
    debugOverlays: [
      { id: 'custom-tip-alpha', label: 'Custom tip alpha', wired: false },
      { id: 'coverage-alpha', label: 'Coverage alpha', wired: false },
    ],
  },
  {
    id: 'paintsource-solid-gradient-rainbow',
    phase: 'individual',
    title: 'PaintSource — solid / gradient / rainbow',
    stage: 'paintSource',
    summary:
      'PaintSource owns visible color. Verify the basic kinds (solid, linear, radial, rainbow) before stacking with sampling spaces or materials.',
    whyItMatters:
      'Color collapse is the most common PaintSource bug. Catching it here saves debugging in every later combined test.',
    whatToLookFor: [
      'Solid stays uniformly its color',
      'Gradient shows visible variation',
      'Rainbow does not collapse to a single tone',
    ],
    idealResult: [
      'Each kind looks like itself; preview matches final',
    ],
    commonProblems: [
      'Representative color fallback flattens the rainbow',
      'Pen-up "pop" recolors the stroke',
    ],
    controlGroups: [
      {
        id: 'paint-source',
        title: 'PaintSource',
        controls: [
          {
            kind: 'select',
            id: 'paintSourceKind',
            label: 'Kind',
            options: [
              { value: 'solid', label: 'Solid' },
              { value: 'linearGradient', label: 'Linear gradient' },
              { value: 'radialGradient', label: 'Radial gradient' },
              { value: 'rainbowGradient', label: 'Rainbow gradient' },
            ],
            defaultValue: 'solid',
          },
          { kind: 'color', id: 'paintColorA', label: 'Color A', defaultValue: '#ff3333' },
          { kind: 'color', id: 'paintColorB', label: 'Color B', defaultValue: '#3366ff' },
          {
            kind: 'select',
            id: 'gradientDirection',
            label: 'Gradient direction',
            options: [
              { value: 'horizontal', label: 'Horizontal' },
              { value: 'vertical', label: 'Vertical' },
              { value: 'diagonal', label: 'Diagonal' },
              { value: 'radial', label: 'Radial' },
            ],
            defaultValue: 'horizontal',
          },
        ],
      },
    ],
    scenarios: ['focus-solid-red', 'focus-rainbow-document'],
    qaChecks: [
      { id: 'ps-solid-stable', label: 'Solid color is stable' },
      { id: 'ps-gradient-variation', label: 'Gradient shows variation' },
      { id: 'ps-rainbow-no-collapse', label: 'Rainbow does not collapse to one color' },
      { id: 'ps-preview-final', label: 'Preview / final match' },
    ],
    debugOverlays: [
      { id: 'paint-source-sample', label: 'PaintSource sample', wired: false },
      { id: 'preview-final-comparison', label: 'Preview / final comparison', wired: false },
    ],
  },
  {
    id: 'paintsource-pattern-image',
    phase: 'individual',
    title: 'PaintSource — pattern / image',
    stage: 'paintSource',
    summary:
      'Patterns and image assets flow through coverage. Verify visible content and that missing assets reject loudly.',
    whyItMatters:
      'Image PaintSources are the most common boundary case for sampling-space confusion. Verifying here saves time in combined tests.',
    whatToLookFor: [
      'Pattern / image visible through coverage',
      'No representative-color collapse',
      'Missing asset rejects with a clear message',
    ],
    idealResult: [
      'Pattern / image shows its content; sampling space is honored',
    ],
    commonProblems: [
      'Image silently treated as solid color',
      'Pattern phase shifts between strokes',
    ],
    controlGroups: [
      {
        id: 'pattern-image',
        title: 'Pattern / image controls',
        controls: [
          {
            kind: 'select',
            id: 'patternKind',
            label: 'Pattern kind',
            options: [
              { value: 'stripes', label: 'Stripes' },
              { value: 'dots', label: 'Dots' },
              { value: 'checker', label: 'Checker' },
              { value: 'image', label: 'Image (uploaded)' },
            ],
            defaultValue: 'stripes',
          },
          { kind: 'slider', id: 'patternScale', label: 'Pattern scale', min: 0.1, max: 4, step: 0.1, defaultValue: 1 },
          { kind: 'slider', id: 'patternRepeat', label: 'Pattern repeat', min: 1, max: 32, step: 1, defaultValue: 4 },
        ],
      },
    ],
    scenarios: ['focus-stripes-document', 'focus-image-texture-document'],
    qaChecks: [
      { id: 'pattern-visible', label: 'Pattern / image appears through coverage' },
      { id: 'pattern-no-rep-collapse', label: 'No representative-color collapse' },
      { id: 'pattern-missing-rejects', label: 'Missing image assets reject or message clearly' },
    ],
    debugOverlays: [
      { id: 'paint-source-sample', label: 'PaintSource sample', wired: false },
    ],
  },
  {
    id: 'sampling-spaces',
    phase: 'individual',
    title: 'Sampling spaces',
    stage: 'paintSource',
    summary:
      'Document / stroke / stamp sampling each have a distinct visual signature. Tune until each one feels obviously different from the others.',
    whyItMatters:
      'Sampling-space bugs hide in combined tests. Establishing the visual "fingerprint" of each mode now makes regressions obvious later.',
    whatToLookFor: [
      'Document sampling fixed to canvas; multiple strokes align',
      'Stroke sampling follows cumulative path',
      'Stamp sampling resets inside each footprint',
    ],
    idealResult: [
      'Three modes look distinct under the same gradient PaintSource',
    ],
    commonProblems: [
      'Two modes look identical (one path is broken)',
      'Stamp mode produces no visible variation per-dab',
    ],
    controlGroups: [
      {
        id: 'sampling-space',
        title: 'PaintSource sampling space',
        controls: [
          {
            kind: 'select',
            id: 'paintSamplingSpace',
            label: 'paintSamplingSpace',
            options: [
              { value: 'document', label: 'Document' },
              { value: 'stroke', label: 'Stroke' },
              { value: 'stamp', label: 'Stamp' },
            ],
            defaultValue: 'document',
          },
        ],
      },
    ],
    scenarios: [
      'focus-document-vs-stroke-gradient',
      'focus-document-vs-stamp-pattern',
    ],
    qaChecks: [
      { id: 'sampling-document-fixed', label: 'Document sampling fixed to canvas' },
      { id: 'sampling-stroke-follows', label: 'Stroke sampling follows cumulative stroke' },
      { id: 'sampling-stamp-resets', label: 'Stamp sampling resets inside each footprint' },
      { id: 'sampling-unsupported-explained', label: 'Unsupported combos explain why' },
    ],
    debugOverlays: [
      { id: 'paint-source-sample', label: 'PaintSource sample', wired: false },
      { id: 'stamp-centers', label: 'Stamp centers', wired: false },
      { id: 'stroke-path', label: 'Stroke path', wired: false },
    ],
  },
  {
    id: 'constraints-regions',
    phase: 'individual',
    title: 'Constraints / regions',
    stage: 'constraint',
    summary:
      'Strokes and fills should respect masks / regions. Tune the region-lock toggle and confirm fills always honor the constraint.',
    whyItMatters:
      'Constraint bugs cause real visible damage (paint outside lines). The brush-lock toggle is brush-specific — fills must always remain region-locked.',
    whatToLookFor: [
      'Stroke clips at the boundary',
      'Fill never leaks',
      'Toggle does not affect bucket constraints',
    ],
    idealResult: [
      'Region clipping is invisible-but-firm: paint just stops',
    ],
    commonProblems: [
      'Fill floods the page when the toggle is off',
      'Stroke leaks one pixel past the boundary',
    ],
    controlGroups: [
      {
        id: 'constraints',
        title: 'Constraints',
        controls: [
          {
            kind: 'select',
            id: 'constraintMode',
            label: 'Constraint mode',
            options: [
              { value: 'none', label: 'None' },
              { value: 'mask-rect', label: 'Mask rectangle' },
              { value: 'region', label: 'Selected region' },
            ],
            defaultValue: 'none',
          },
          { kind: 'toggle', id: 'brushLockOn', label: 'Brush lock on (region only)', defaultValue: true },
        ],
      },
    ],
    scenarios: [
      'focus-region-rainbow-brush',
      'focus-bucket-fill-region-on',
      'interaction-region-boundary-cross',
    ],
    qaChecks: [
      { id: 'constraint-stroke-clip', label: 'Stroke clips at boundary' },
      { id: 'constraint-fill-no-leak', label: 'Fill does not leak' },
      { id: 'constraint-toggle-fill-safe', label: 'Brush-lock toggle does not affect fill constraint' },
      { id: 'constraint-undo-stable', label: 'Undo / redo stable across constraint changes' },
    ],
    debugOverlays: [
      { id: 'constraint-mask', label: 'Constraint mask', wired: false },
      { id: 'region-map', label: 'Region map', wired: false },
    ],
  },
  {
    id: 'watercolor-flow',
    phase: 'individual',
    title: 'Watercolor — flow',
    stage: 'material',
    summary: 'Tune watercolor flow at low / default / high. Click "Replay strokes" to watch drying.',
    whyItMatters:
      'Flow controls how much paint the brush deposits per stamp. Low = dry brush; high = juicy stroke.',
    whatToLookFor: ['Low flow = pale stroke', 'High flow = dense, saturated stroke'],
    idealResult: ['Each row reads as visibly different flow.'],
    commonProblems: ['High flow blooms past brush footprint', 'Low flow looks like pencil'],
    controlGroups: [],
    scenarios: [],
    qaChecks: [
      { id: 'flow-low-pale', label: 'Low flow reads as a pale, dry-brush stroke' },
      { id: 'flow-high-dense', label: 'High flow reads as a dense, saturated stroke' },
    ],
    debugOverlays: [
      { id: 'wetness', label: 'Wetness', wired: false },
      { id: 'pigment-mass', label: 'Pigment mass', wired: false },
    ],
  },
  {
    id: 'watercolor-wetness',
    phase: 'individual',
    title: 'Watercolor — wetness',
    stage: 'material',
    summary: 'Tune watercolor wetness at low / default / high. Click "Replay strokes" to watch drying.',
    whyItMatters:
      'Wetness controls how much water the brush carries. Low wetness dries fast; high wetness spreads and pools.',
    whatToLookFor: ['Low wetness = sharp edges', 'High wetness = soft, spreading edges'],
    idealResult: ['Wetness change is visibly different across rows after drying ticks.'],
    commonProblems: ['Default looks identical to high', 'Wetness has no effect after drying'],
    controlGroups: [],
    scenarios: [],
    qaChecks: [
      { id: 'wetness-low-sharp', label: 'Low wetness keeps stroke edges sharp' },
      { id: 'wetness-high-spread', label: 'High wetness spreads and pools' },
    ],
    debugOverlays: [
      { id: 'wetness', label: 'Wetness', wired: false },
      { id: 'pigment-mass', label: 'Pigment mass', wired: false },
    ],
  },
  {
    id: 'watercolor-drying',
    phase: 'individual',
    title: 'Watercolor — drying rate',
    stage: 'material',
    summary: 'Tune drying rate at slow / default / fast. Click "Replay strokes" to watch.',
    whyItMatters:
      'Drying rate trades off diffusion time vs. final crispness. Fast drying locks the deposit; slow drying lets pigment migrate.',
    whatToLookFor: ['Slow drying = soft, diffused', 'Fast drying = crisp, locked-in'],
    idealResult: ['Slow / fast rows look visibly different after the same tick budget.'],
    commonProblems: ['Drying rate has no visible effect (all rows identical)'],
    controlGroups: [],
    scenarios: [],
    qaChecks: [
      { id: 'drying-slow-soft', label: 'Slow drying lets pigment diffuse' },
      { id: 'drying-fast-crisp', label: 'Fast drying locks the stroke crisply' },
    ],
    debugOverlays: [
      { id: 'drying-state', label: 'Drying state', wired: false },
      { id: 'wetness', label: 'Wetness', wired: false },
    ],
  },
  {
    id: 'watercolor-edge-darkening',
    phase: 'individual',
    title: 'Watercolor — edge darkening',
    stage: 'material',
    summary: 'Tune edge darkening at low / default / high. Click "Replay strokes" to watch.',
    whyItMatters:
      'Edge darkening produces the rim-bloom characteristic of real watercolor. Too low feels flat; too high looks cartoony.',
    whatToLookFor: ['Low = flat wash', 'High = strong rim around the stroke edge'],
    idealResult: ['Each row reads as a different rim intensity.'],
    commonProblems: ['Edge darkening overpowers the stroke fill', 'No visible rim at any value'],
    controlGroups: [],
    scenarios: [],
    qaChecks: [
      { id: 'edge-low-flat', label: 'Low edge darkening reads as a flat wash' },
      { id: 'edge-high-rim', label: 'High edge darkening shows a clear rim' },
    ],
    debugOverlays: [
      { id: 'pigment-mass', label: 'Pigment mass', wired: false },
    ],
  },
  {
    id: 'paper-surface',
    phase: 'individual',
    title: 'Paper / surface',
    stage: 'surface',
    summary:
      'Paper is a document-fixed surface response, distinct from brush texture. Tune paper id, scale, absorbency, grain, and tooth.',
    whyItMatters:
      'Brush texture and paper texture are easily confused. Keeping them visibly distinct here prevents misdiagnosing combined-test failures.',
    whatToLookFor: [
      'Rough vs smooth paper visibly differ under the same stroke',
      'Paper grain is fixed to canvas, not stroke',
      'Brush texture remains independent of paper',
    ],
    idealResult: [
      'Switching paper id changes only the surface response',
    ],
    commonProblems: [
      'Paper texture follows stroke direction (treated as brush texture)',
      'Disabling paper accidentally disables brush texture',
    ],
    controlGroups: [
      {
        id: 'paper',
        title: 'Paper / surface',
        controls: [
          {
            kind: 'select',
            id: 'paperId',
            label: 'Paper type',
            options: [
              { value: 'cold-press-140', label: 'Cold press 140' },
              { value: 'hot-press', label: 'Hot press' },
              { value: 'rough', label: 'Rough' },
              { value: 'none', label: 'No paper' },
            ],
            defaultValue: 'cold-press-140',
          },
          { kind: 'slider', id: 'paperScale', label: 'Paper scale', min: 0.1, max: 4, step: 0.1, defaultValue: 1 },
          { kind: 'slider', id: 'absorbency', label: 'Absorbency', min: 0, max: 1, step: 0.01, defaultValue: 0.5 },
          { kind: 'slider', id: 'paperGrainStrength', label: 'Paper grain strength', min: 0, max: 1, step: 0.01, defaultValue: 0.6 },
          { kind: 'slider', id: 'paperTooth', label: 'Paper tooth', min: 0, max: 1, step: 0.01, defaultValue: 0.4 },
          { kind: 'slider', id: 'paperGranulation', label: 'Granulation', min: 0, max: 1, step: 0.01, defaultValue: 0.3 },
        ],
      },
    ],
    scenarios: [],
    qaChecks: [
      { id: 'paper-rough-vs-smooth', label: 'Rough vs smooth paper differ' },
      { id: 'paper-document-fixed', label: 'Paper is fixed to the document' },
      { id: 'paper-distinct-from-brush', label: 'Brush texture and paper texture stay distinct' },
      { id: 'paper-disabled-baseline', label: 'Paper-disabled baseline still works' },
    ],
    debugOverlays: [
      { id: 'paper-texture', label: 'Paper texture overlay', wired: false },
      { id: 'wetness', label: 'Wetness', wired: false },
      { id: 'pigment-mass', label: 'Pigment mass', wired: false },
    ],
  },
  {
    id: 'eraser-composite-history',
    phase: 'individual',
    title: 'Eraser / composite / history',
    stage: 'composite',
    summary:
      'Confirm erase / composite and undo/redo behavior. The wet and non-wet layers should remain isolated through every history operation.',
    whyItMatters:
      'History bugs are silent killers — they manifest only after several operations. Catching them here keeps later combined tests trustworthy.',
    whatToLookFor: [
      'Erase affects only the intended layer',
      'Undo / redo restores cleanly',
      'No no-op history entries for fully-clipped operations',
    ],
    idealResult: [
      'Several strokes, undo, redo: result returns identically',
    ],
    commonProblems: [
      'Undo skips the most recent stroke',
      'Wet / non-wet layers are co-affected by a single erase',
    ],
    controlGroups: [
      {
        id: 'eraser-composite',
        title: 'Eraser / composite',
        controls: [
          {
            kind: 'select',
            id: 'eraserMode',
            label: 'Eraser mode',
            options: [
              { value: 'normal', label: 'Normal' },
              { value: 'wet-only', label: 'Wet only' },
              { value: 'all-layers', label: 'All layers' },
            ],
            defaultValue: 'normal',
            wired: false,
          },
        ],
      },
    ],
    scenarios: ['focus-stroke-cancel'],
    qaChecks: [
      { id: 'eraser-target', label: 'Erase affects intended layer' },
      { id: 'history-undo-redo', label: 'Undo / redo restores correctly' },
      { id: 'history-no-noop', label: 'No no-op history entries for fully clipped ops' },
      { id: 'history-layer-isolation', label: 'Wet / non-wet layers stay isolated' },
    ],
    debugOverlays: [
      { id: 'affected-tiles', label: 'Affected tiles', wired: false },
      { id: 'history-summary', label: 'History summary', wired: false },
    ],
  },
]
