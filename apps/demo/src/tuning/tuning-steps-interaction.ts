/**
 * Phase 2 — Interactions. Each step pairs two systems and surfaces
 * the seams where they meet. Failures here usually indicate a hidden
 * coupling rather than a single-system bug.
 */

import type { TuningStep } from './tuning-types.js'

export const STEPS_PHASE_INTERACTION: readonly TuningStep[] = [
  {
    id: 'paintsource-plus-brush-texture',
    phase: 'interaction',
    title: 'PaintSource + brush texture',
    stage: 'combined',
    summary:
      'Confirm color/content (PaintSource) and coverage (brush texture) remain separated when both layers have content.',
    whyItMatters:
      'Texture-induced color shifts are the single most common boundary-leak symptom. Catching it here makes combined tests easier to read.',
    whatToLookFor: [
      'PaintSource controls visible color',
      'Texture controls coverage/mass only',
      'No texture-induced color shift',
    ],
    idealResult: [
      'A textured rainbow stroke shows rainbow + holes, not flat tinted regions',
    ],
    commonProblems: [
      'Texture re-tints stroke',
      'Rainbow collapses where texture is dense',
    ],
    controlGroups: [],
    scenarios: ['interaction-paintsource-texture'],
    qaChecks: [
      { id: 'pst-color-controlled', label: 'PaintSource controls color' },
      { id: 'pst-texture-coverage', label: 'Texture controls mass/coverage' },
      { id: 'pst-no-recolor', label: 'No texture-induced recolor' },
    ],
    debugOverlays: [
      { id: 'brush-texture-alpha', label: 'Brush texture alpha', wired: false },
      { id: 'paint-source-sample', label: 'PaintSource sample', wired: false },
    ],
  },
  {
    id: 'paintsource-plus-sampling-space',
    phase: 'interaction',
    title: 'PaintSource + sampling space',
    stage: 'paintSource',
    summary:
      'Confirm dynamic PaintSource behavior across sampling spaces. Stroke continuity should survive append batches.',
    whyItMatters:
      'Append-batch discontinuities are easy to miss. Same gradient × different sampling spaces makes them obvious side-by-side.',
    whatToLookFor: [
      'No color collapse',
      'Stamp / stroke / document modes look distinct',
      'Multi-batch strokes remain continuous',
    ],
    idealResult: [
      'Three modes look like three different strokes under one gradient',
    ],
    commonProblems: [
      'Stamp mode produces no per-dab variation',
      'Stroke mode resets phase across append batches',
    ],
    controlGroups: [],
    scenarios: [
      'focus-document-vs-stroke-gradient',
      'focus-document-vs-stamp-pattern',
      'combined-stroke-rainbow-per-stroke-texture',
    ],
    qaChecks: [
      { id: 'pss-no-collapse', label: 'No color collapse' },
      { id: 'pss-modes-distinct', label: 'Stamp / stroke / document modes are visibly distinct' },
      { id: 'pss-multibatch', label: 'Multi-batch strokes remain continuous' },
    ],
    debugOverlays: [
      { id: 'paint-source-sample', label: 'PaintSource sample', wired: false },
      { id: 'stamp-centers', label: 'Stamp centers', wired: false },
      { id: 'stroke-path', label: 'Stroke path', wired: false },
    ],
  },
  {
    id: 'watercolor-plus-paintsource',
    phase: 'interaction',
    title: 'Watercolor + PaintSource',
    stage: 'material',
    summary:
      'Confirm watercolor consumes PaintSource as starting pigment without collapsing the color variation.',
    whyItMatters:
      'Watercolor + gradient is where representative-color fallback is most likely to silently flatten the deposit.',
    whatToLookFor: [
      'Pigment variation survives the deposit',
      'Watercolor diffusion / drying happens after deposit',
      'No representative-color fallback',
    ],
    idealResult: [
      'A rainbow watercolor wash retains its variation while still feeling watercolor',
    ],
    commonProblems: [
      'Stroke reads as one color',
      'Watercolor wet behavior disabled when PaintSource is non-solid',
    ],
    controlGroups: [],
    scenarios: ['focus-rainbow-document'],
    qaChecks: [
      { id: 'wc-pigment-variation', label: 'Pigment variation survives' },
      { id: 'wc-after-deposit', label: 'Watercolor behavior happens after deposit' },
      { id: 'wc-no-rep-fallback', label: 'No representative-color fallback' },
    ],
    debugOverlays: [
      { id: 'paint-source-sample', label: 'PaintSource sample', wired: false },
      { id: 'wetness', label: 'Wetness', wired: false },
      { id: 'pigment-mass', label: 'Pigment mass', wired: false },
    ],
  },
  {
    id: 'watercolor-plus-brush-texture-plus-paper',
    phase: 'interaction',
    title: 'Watercolor + brush texture + paper',
    stage: 'combined',
    summary:
      'Confirm brush deposit and paper surface interact without blurring concepts. Brush texture should not look like paper.',
    whyItMatters:
      'Conflating brush and paper texture is a common rendering failure. Visible distinctness is the proof.',
    whatToLookFor: [
      'Brush texture follows intended mapping',
      'Paper stays document-fixed',
      'Both effects are visible and distinct',
    ],
    idealResult: [
      'Same textured brush on rough vs smooth paper looks visibly different',
    ],
    commonProblems: [
      'Brush texture follows paper grain orientation',
      'Paper grain wiggles with the stroke',
    ],
    controlGroups: [],
    scenarios: ['interaction-document-texture-alignment'],
    qaChecks: [
      { id: 'wcbtp-brush-mapping', label: 'Brush texture follows intended mapping' },
      { id: 'wcbtp-paper-fixed', label: 'Paper stays document-fixed' },
      { id: 'wcbtp-distinct', label: 'Brush and paper effects remain distinct' },
    ],
    debugOverlays: [
      { id: 'brush-texture-alpha', label: 'Brush texture alpha', wired: false },
      { id: 'paper-texture', label: 'Paper texture', wired: false },
      { id: 'wetness', label: 'Wetness', wired: false },
    ],
  },
  {
    id: 'constraints-plus-fill-plus-brush',
    phase: 'interaction',
    title: 'Constraints + fill + brush',
    stage: 'constraint',
    summary:
      'Confirm region / fill / stroke constraints work together. Cross the boundary, undo, redo.',
    whyItMatters:
      'Stroke and fill code paths are separate; they must agree. Brush-lock toggle must remain brush-specific.',
    whatToLookFor: [
      'No fill leak',
      'No stroke leak',
      'History stable across constraint changes',
    ],
    idealResult: [
      'Fill stays inside; brush clips; undo/redo unchanged',
    ],
    commonProblems: [
      'Fill flood when toggle is off',
      'Stroke leaks one pixel',
      'Undo deletes both fill and stroke as one history entry',
    ],
    controlGroups: [],
    scenarios: [
      'focus-bucket-fill-region-on',
      'interaction-region-boundary-cross',
      'combined-region-fill-constrained-brush',
    ],
    qaChecks: [
      { id: 'cfb-no-fill-leak', label: 'No fill leak' },
      { id: 'cfb-no-stroke-leak', label: 'No stroke leak' },
      { id: 'cfb-history-stable', label: 'History stable' },
    ],
    debugOverlays: [
      { id: 'constraint-mask', label: 'Constraint mask', wired: false },
      { id: 'region-map', label: 'Region map', wired: false },
    ],
  },
  {
    id: 'preview-final-pen-up',
    phase: 'interaction',
    title: 'Preview / final / pen-up stability',
    stage: 'composite',
    summary:
      'Confirm live preview matches the final committed result, including watercolor wet finalization.',
    whyItMatters:
      'Pen-up "pop" is the single most reported visual bug. Catching it here saves debugging in every combined test.',
    whatToLookFor: [
      'No pen-up pop',
      'No final recolor',
      'No jump on finalize',
    ],
    idealResult: [
      'Preview and final are visually identical for solid, gradient, textured, and watercolor strokes',
    ],
    commonProblems: [
      'Watercolor recolor on finalize',
      'Stamp-space pattern shifts on finalize',
    ],
    controlGroups: [],
    scenarios: ['focus-stroke-cancel'],
    qaChecks: [
      { id: 'pf-no-popup', label: 'No pen-up pop' },
      { id: 'pf-no-recolor', label: 'No final recolor' },
      { id: 'pf-no-jump', label: 'No jump on finalize' },
    ],
    debugOverlays: [
      { id: 'preview-final-comparison', label: 'Preview / final comparison', wired: false },
    ],
  },
]
