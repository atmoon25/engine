/**
 * Engine Tuning Wizard — scenario registry.
 *
 * Scenarios are referenced from steps by id. Many scenarios delegate
 * to existing harnesses (PaintSource QA, visual tests) so the wizard
 * doesn't duplicate scenario logic; it acts as the consolidated UX
 * layer on top of those harnesses.
 *
 * The registry is sorted by category for the panel UI but is keyed
 * by id at lookup. Adding a scenario only requires appending an
 * entry — the step that references it is the binding point.
 */

import type { TuningScenario } from './tuning-types.js'

export const TUNING_SCENARIOS: readonly TuningScenario[] = [
  // --------- Phase 1 / focus scenarios -------------------------------------
  {
    id: 'focus-baseline-stroke',
    title: 'Baseline freehand stroke',
    category: 'focus',
    systemsCovered: ['coverage', 'composite', 'history'],
    description:
      'Draw a normal stroke on the active layer with the chosen baseline brush. Sanity check before tuning anything else.',
    expectedBehavior: [
      'Stroke commits as a single history entry',
      'Undo/redo restores correctly',
      'No stamping artifacts at start/end',
    ],
    failureSigns: [
      'Stroke leaves preview tiles after pen-up',
      'Undo leaves residue',
      'Visible seam between segments',
    ],
    recommendedOverlays: ['stroke-path', 'stamp-centers'],
    delegate: { kind: 'manual' },
  },
  {
    id: 'focus-solid-red',
    title: 'Solid red PaintSource stroke',
    category: 'focus',
    systemsCovered: ['paintSource', 'coverage', 'composite'],
    description:
      'Solid red PaintSource stroke. Verifies the baseline coverage × paint × composite path.',
    expectedBehavior: [
      'Stroke is uniformly red',
      'No fringe at edges',
      'Preview matches final committed bytes',
    ],
    failureSigns: [
      'Visible fringing on stamp edges',
      'Color shifts after pen-up',
      'Preview-final mismatch',
    ],
    recommendedOverlays: ['paint-source-sample', 'coverage-alpha'],
    delegate: { kind: 'paint-source-qa', scenarioId: 'solid-red-stroke' },
  },
  {
    id: 'focus-rainbow-document',
    title: 'Rainbow gradient (document)',
    category: 'focus',
    systemsCovered: ['paintSource'],
    description:
      'Document-space rainbow gradient stroke. Verifies sampling-space wiring without stroke-local complications.',
    expectedBehavior: [
      'Color visibly varies along the stroke',
      'No representative-color collapse to a single tone',
      'Same hue at the same canvas location across two strokes',
    ],
    failureSigns: [
      'Stroke reads as one color',
      'Pen-up "pop" to a different hue',
    ],
    recommendedOverlays: ['paint-source-sample'],
    delegate: { kind: 'paint-source-qa', scenarioId: 'rainbow-document-stroke' },
  },
  {
    id: 'focus-stripes-document',
    title: 'Stripes pattern (document)',
    category: 'focus',
    systemsCovered: ['paintSource'],
    description:
      'Document-space stripes pattern. Verifies tile premultiplication and pattern alignment to canvas.',
    expectedBehavior: [
      'Stripes visible through coverage',
      'Pattern aligned to document, not stroke',
    ],
    failureSigns: [
      'Stripes follow stroke direction',
      'Tiles out of premultiplied alpha (look haloed)',
    ],
    recommendedOverlays: ['paint-source-sample'],
    delegate: { kind: 'paint-source-qa', scenarioId: 'stripes-document-stroke' },
  },
  {
    id: 'focus-image-texture-document',
    title: 'Image-pattern PaintSource (document)',
    category: 'focus',
    systemsCovered: ['paintSource'],
    description:
      'Image-pattern PaintSource sampled in document space. Confirms image registration and document-fixed alignment.',
    expectedBehavior: [
      'Image content visible through coverage',
      'Multiple strokes align to the same image grid',
    ],
    failureSigns: [
      'Stroke shows no image',
      'Image scrolls with stroke direction',
    ],
    recommendedOverlays: ['paint-source-sample'],
    delegate: { kind: 'paint-source-qa', scenarioId: 'image-texture-document-stroke' },
  },
  {
    id: 'focus-document-vs-stroke-gradient',
    title: 'Sampling: document vs stroke (rainbow)',
    category: 'focus',
    systemsCovered: ['paintSource'],
    description:
      'Same rainbow gradient rendered with paintSamplingSpace=document vs stroke. Bytes must differ.',
    expectedBehavior: [
      'Two strokes visually differ',
      'Document-mode strokes align to canvas; stroke-mode strokes follow path',
    ],
    failureSigns: [
      'No visible difference between the two modes',
    ],
    recommendedOverlays: ['paint-source-sample', 'stroke-path'],
    delegate: { kind: 'paint-source-qa', scenarioId: 'document-vs-stroke-gradient' },
  },
  {
    id: 'focus-document-vs-stamp-pattern',
    title: 'Sampling: document vs stamp (dots)',
    category: 'focus',
    systemsCovered: ['paintSource'],
    description:
      'Same dots pattern rendered with paintSamplingSpace=document vs stamp. Bytes must differ.',
    expectedBehavior: [
      'Stamp-mode pattern resets per dab; document-mode pattern is continuous',
    ],
    failureSigns: [
      'Both modes look identical',
      'Stamp-mode produces no pattern variation',
    ],
    recommendedOverlays: ['paint-source-sample', 'stamp-centers'],
    delegate: { kind: 'paint-source-qa', scenarioId: 'document-vs-stamp-pattern' },
  },
  {
    id: 'focus-textured-rainbow',
    title: 'Textured rainbow stroke (grain)',
    category: 'focus',
    systemsCovered: ['coverage', 'paintSource'],
    description:
      'Procedural grain texture punches transparent holes through a rainbow PaintSource stroke. Confirms texture only modulates coverage, not color.',
    expectedBehavior: [
      'Texture breaks up stroke coverage',
      'Visible holes do not change the rainbow color underneath',
    ],
    failureSigns: [
      'Texture appears to recolor the stroke',
      'Stroke loses rainbow variation',
    ],
    recommendedOverlays: ['brush-texture-alpha', 'coverage-alpha', 'paint-source-sample'],
    delegate: { kind: 'paint-source-qa', scenarioId: 'textured-rainbow-stroke' },
  },
  {
    id: 'focus-custom-tip-solid',
    title: 'Custom tip + solid red stroke',
    category: 'focus',
    systemsCovered: ['coverage'],
    description:
      'Custom tip alpha mask leaves only the masked half painted; the unmasked half stays transparent.',
    expectedBehavior: [
      'Footprint matches the custom-tip silhouette',
      'No stamping artifacts at stroke endpoints',
    ],
    failureSigns: [
      'Whole footprint paints (tip alpha ignored)',
      'Tip silhouette appears to wobble during the stroke',
    ],
    recommendedOverlays: ['stamp-centers', 'coverage-alpha'],
    delegate: { kind: 'paint-source-qa', scenarioId: 'custom-tip-solid-stroke' },
  },
  {
    id: 'focus-region-rainbow-brush',
    title: 'Coloring page: rainbow region brush',
    category: 'focus',
    systemsCovered: ['constraint', 'paintSource'],
    description:
      'Rainbow PaintSource stroke clipped to the LEFT region; sweep crosses the divider. Verifies stroke-time region clipping with PaintSource.',
    expectedBehavior: [
      'Color stays inside the picked region',
      'Crossing the divider does not paint into the right region',
    ],
    failureSigns: [
      'Stroke leaks across the boundary',
      'Constraint silently drops PaintSource',
    ],
    recommendedOverlays: ['constraint-mask', 'paint-source-sample'],
    delegate: { kind: 'paint-source-qa', scenarioId: 'coloring-page-rainbow-region-brush' },
  },
  {
    id: 'focus-bucket-fill-region-on',
    title: 'Bucket fill: region lock ON',
    category: 'focus',
    systemsCovered: ['constraint', 'paintSource'],
    description:
      'Bucket fill with region lock ON; the fill stays inside the picked region.',
    expectedBehavior: [
      'Fill clips at region boundary',
      'No flood across the page',
    ],
    failureSigns: [
      'Fill floods entire layer',
      'Fill leaves a one-pixel halo',
    ],
    recommendedOverlays: ['constraint-mask', 'region-map'],
    delegate: { kind: 'paint-source-qa', scenarioId: 'bucket-fill-region-lock-on' },
  },
  {
    id: 'focus-stroke-cancel',
    title: 'PaintSource stroke: cancel',
    category: 'focus',
    systemsCovered: ['composite', 'history'],
    description:
      'Begin a PaintSource stroke, append moves, cancel — no preview tiles, no committed pixels, no history.',
    expectedBehavior: [
      'Cancel removes preview cleanly',
      'No history entry recorded',
    ],
    failureSigns: [
      'Preview tiles linger after cancel',
      'Undo stack grows with a no-op entry',
    ],
    recommendedOverlays: ['preview-final-comparison'],
    delegate: { kind: 'paint-source-qa', scenarioId: 'paint-source-stroke-cancel' },
  },

  // --------- Phase 2 interaction scenarios ---------------------------------
  {
    id: 'interaction-paintsource-texture',
    title: 'PaintSource + brush texture (grain)',
    category: 'interaction',
    systemsCovered: ['paintSource', 'coverage'],
    description:
      'Confirm color/content and coverage stay separated when both layers have content. Rainbow PaintSource through grain texture.',
    expectedBehavior: [
      'PaintSource controls visible color',
      'Texture controls coverage/mass only',
      'No texture-induced color shift',
    ],
    failureSigns: [
      'Texture appears to tint the stroke',
      'Rainbow collapses where texture is dense',
    ],
    recommendedOverlays: ['brush-texture-alpha', 'paint-source-sample'],
    delegate: { kind: 'paint-source-qa', scenarioId: 'textured-rainbow-stroke' },
  },
  {
    id: 'interaction-document-texture-alignment',
    title: 'Document texture: two-stroke alignment',
    category: 'interaction',
    systemsCovered: ['coverage'],
    description:
      'Two separate document-mapped strokes line up to the same canvas texture field — pixels the first stroke left holed stay holed under the second stroke.',
    expectedBehavior: [
      'Both strokes share the same texture field',
      'Holes from the first stroke remain after the second',
    ],
    failureSigns: [
      'Texture phase shifts between strokes',
      'Second stroke fills holes left by the first',
    ],
    recommendedOverlays: ['brush-texture-alpha'],
    delegate: { kind: 'paint-source-qa', scenarioId: 'document-texture-two-stroke-alignment' },
  },
  {
    id: 'interaction-textured-region',
    title: 'Textured region brush',
    category: 'interaction',
    systemsCovered: ['coverage', 'constraint'],
    description:
      'Procedural grain texture inside a selected-region constraint. Texture and clipping interact cleanly.',
    expectedBehavior: [
      'Texture visible inside the region',
      'No paint outside the region',
      'Undo/redo stable',
    ],
    failureSigns: [
      'Texture leaks past the constraint',
      'Region fills solid (texture lost)',
    ],
    recommendedOverlays: ['brush-texture-alpha', 'constraint-mask'],
    delegate: { kind: 'paint-source-qa', scenarioId: 'textured-region-brush' },
  },
  {
    id: 'interaction-rolling-rejected',
    title: 'Rolling brush texture rejection',
    category: 'interaction',
    systemsCovered: ['coverage', 'paintSource'],
    description:
      'PaintSource stroke with rolling brush texture mapping must reject with `unsupported_feature` and a helpful message.',
    expectedBehavior: [
      'Stroke rejected with unsupported_feature',
      'Error lists supported alternatives (Document, Per-stroke, Per-stamp)',
    ],
    failureSigns: [
      'Stroke silently falls back without warning',
      'Stroke commits with corrupt texture',
    ],
    recommendedOverlays: [],
    delegate: { kind: 'paint-source-qa', scenarioId: 'rolling-texture-rejected' },
  },
  {
    id: 'interaction-region-boundary-cross',
    title: 'Coloring page: boundary cross',
    category: 'interaction',
    systemsCovered: ['constraint', 'paintSource'],
    description:
      'Solid red stroke explicitly sweeps from left region into right region; bytes must remain in the left region.',
    expectedBehavior: [
      'No bytes painted in the right region',
      'Constraint mask honored across the entire stroke',
    ],
    failureSigns: [
      'Right region picks up paint near the boundary',
    ],
    recommendedOverlays: ['constraint-mask'],
    delegate: { kind: 'paint-source-qa', scenarioId: 'coloring-page-region-boundary-cross' },
  },

  // --------- Phase 3 combined / boss scenarios ----------------------------
  {
    id: 'combined-rainbow-watercolor-rough-paper',
    title: 'Rainbow watercolor on rough paper (grain brush)',
    category: 'combined',
    systemsCovered: ['paintSource', 'coverage', 'material', 'surface'],
    description:
      'Rainbow PaintSource (stroke sampling) + grain brush texture + watercolor material + rough/cold-press paper.',
    whyTricky:
      'Four systems must collaborate without any of them silently overriding the others. Common bug: representative-color fallback collapses the rainbow.',
    expectedBehavior: [
      'Rainbow pigment variation survives the deposit',
      'Brush grain visibly modulates mass',
      'Paper grain affects pigment settling',
      'No flat representative color fallback',
      'No preview / final pop on pen-up',
    ],
    failureSigns: [
      'Stroke reads as a single muddy color',
      'Paper grain disappears once watercolor activates',
      'Brush texture re-tints the rainbow',
    ],
    recommendedOverlays: [
      'paint-source-sample', 'brush-texture-alpha', 'paper-texture',
      'wetness', 'pigment-mass',
    ],
    delegate: { kind: 'manual' },
  },
  {
    id: 'combined-two-tone-stamp-watercolor-custom-tip',
    title: 'Two-tone stamp watercolor with custom tip',
    category: 'combined',
    systemsCovered: ['paintSource', 'coverage', 'material', 'surface'],
    description:
      'Two-tone PaintSource + paintSamplingSpace=stamp + custom tip + watercolor on rough paper.',
    whyTricky:
      'Stamp-local sampling means the two tones must appear inside each footprint, not along the whole stroke. Custom tip can mask this if alpha clobbers PaintSource.',
    expectedBehavior: [
      'Two colors visible inside each footprint',
      'Custom tip silhouette respected',
      'Brush texture affects mass, not color',
      'Unsupported renderer combos reject with a clear message',
    ],
    failureSigns: [
      'Footprint reads as one color',
      'Custom tip alpha leaks past PaintSource',
      'Silent fallback when stamp + custom tip combine',
    ],
    recommendedOverlays: [
      'paint-source-sample', 'stamp-centers', 'brush-texture-alpha',
      'custom-tip-alpha', 'pigment-mass',
    ],
    delegate: { kind: 'manual' },
  },
  {
    id: 'combined-region-fill-constrained-brush',
    title: 'Region fill + constrained brush',
    category: 'combined',
    systemsCovered: ['constraint', 'paintSource', 'composite', 'history'],
    description:
      'Fill a region with PaintSource, then paint a textured brush across the boundary; undo/redo afterward.',
    whyTricky:
      'Bucket and stroke constraints must agree. Coloring-page brush-lock toggle is brush-specific, so fills must keep their region constraint regardless.',
    expectedBehavior: [
      'Fill stays inside the region',
      'Stroke clips to the region',
      'Undo/redo restores cleanly',
      'No line-art overlay leak behavior',
    ],
    failureSigns: [
      'Fill floods the page',
      'Stroke leaks past the region boundary',
      'Undo loses fills or strokes',
    ],
    recommendedOverlays: ['constraint-mask', 'region-map'],
    delegate: { kind: 'paint-source-qa', scenarioId: 'bucket-fill-region-lock-on' },
  },
  {
    id: 'combined-document-pattern-document-texture',
    title: 'Document pattern + document brush texture',
    category: 'combined',
    systemsCovered: ['paintSource', 'coverage', 'composite'],
    description:
      'Document-fixed pattern PaintSource with document-mapped brush texture on a normal raster layer.',
    whyTricky:
      'Both layers (paint and coverage) are document-fixed but can desync if their phase resolution differs. Two strokes should align to identical fields.',
    expectedBehavior: [
      'Pattern fixed to canvas across strokes',
      'Brush texture coverage fixed to canvas across strokes',
      'Color and coverage remain separable',
    ],
    failureSigns: [
      'Pattern phase shifts between strokes',
      'Texture phase shifts between strokes',
      'Coverage gets re-tinted by pattern',
    ],
    recommendedOverlays: ['paint-source-sample', 'brush-texture-alpha'],
    delegate: { kind: 'paint-source-qa', scenarioId: 'document-texture-two-stroke-alignment' },
  },
  {
    id: 'combined-stroke-rainbow-per-stroke-texture',
    title: 'Stroke rainbow + per-stroke texture',
    category: 'combined',
    systemsCovered: ['paintSource', 'coverage'],
    description:
      'Rainbow PaintSource sampled in stroke space + per-stroke brush texture mapping.',
    whyTricky:
      'Stroke-space PaintSource and per-stroke texture should both follow stroke continuity through append batches. Common bug: discontinuity at append boundaries.',
    expectedBehavior: [
      'Color flows continuously along the stroke',
      'Texture follows stroke continuity',
      'No discontinuity across append batches',
      'Final matches preview byte-for-byte',
    ],
    failureSigns: [
      'Visible seam between append batches',
      'Color or texture phase resets mid-stroke',
    ],
    recommendedOverlays: ['paint-source-sample', 'brush-texture-alpha', 'stroke-path'],
    delegate: { kind: 'manual' },
  },
  {
    id: 'combined-boss-fight',
    title: 'Max complexity boss fight',
    category: 'boss',
    systemsCovered: [
      'coverage', 'paintSource', 'constraint', 'material', 'surface',
      'composite', 'history',
    ],
    description:
      'Custom tip + tri-color PaintSource + brush texture + watercolor + rough paper + selected region constraint, then undo/redo.',
    whyTricky:
      'Every system in the pipeline at once. Any silent fallback or accidental coupling between layers will show here first.',
    expectedBehavior: [
      'No leaks across the region',
      'No representative-color fallback',
      'No pen-up pop',
      'No collapsed color',
      'Texture and paper remain visually distinct',
      'Undo/redo restores cleanly',
    ],
    failureSigns: [
      'Region leaks',
      'Color collapses',
      'Custom tip ignored',
      'History out of sync',
    ],
    recommendedOverlays: [
      'paint-source-sample', 'brush-texture-alpha', 'custom-tip-alpha',
      'constraint-mask', 'paper-texture', 'wetness', 'pigment-mass',
      'preview-final-comparison',
    ],
    delegate: { kind: 'manual' },
  },
]

const SCENARIO_INDEX: ReadonlyMap<string, TuningScenario> = new Map(
  TUNING_SCENARIOS.map(s => [s.id, s] as const),
)

export const getTuningScenario = (id: string): TuningScenario | undefined =>
  SCENARIO_INDEX.get(id)
