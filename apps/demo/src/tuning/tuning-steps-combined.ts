/**
 * Phase 3 — Combined confidence tests. Each step is a "boss fight":
 * intentionally hard configurations that exercise multiple pipeline
 * stages at once. Failures here usually indicate a hidden coupling
 * that single-system tests cannot catch.
 */

import type { TuningStep } from './tuning-types.js'

const baseQa = (id: string, label: string) => ({ id, label })

export const STEPS_PHASE_COMBINED: readonly TuningStep[] = [
  {
    id: 'combined-rainbow-watercolor-rough-paper-step',
    phase: 'combined',
    title: 'Rainbow watercolor + rough paper grain',
    stage: 'combined',
    summary:
      'Rainbow PaintSource (stroke sampling) + grain brush texture + watercolor + rough paper. Check that all four systems collaborate cleanly.',
    whyItMatters:
      'Rainbow + watercolor is the classic "representative-color collapse" trap. Paper grain + brush grain is the classic "two textures conflated" trap. Hitting both at once.',
    whatToLookFor: [
      'Rainbow pigment variation survives the deposit',
      'Brush grain visibly modulates mass',
      'Paper grain affects pigment settling',
    ],
    idealResult: [
      'Stroke shows rainbow, brush grain holes, and paper grain settling — three distinct visual contributions',
    ],
    commonProblems: [
      'Stroke reads as a single muddy color',
      'Paper grain disappears once watercolor activates',
      'Brush texture re-tints the rainbow',
    ],
    controlGroups: [],
    scenarios: ['combined-rainbow-watercolor-rough-paper'],
    qaChecks: [
      baseQa('cmb-rainbow-survives', 'Rainbow pigment variation survives'),
      baseQa('cmb-brush-modulates', 'Brush grain visibly modulates mass'),
      baseQa('cmb-paper-affects', 'Paper grain affects settling'),
      baseQa('cmb-no-rep-fallback', 'No flat representative color fallback'),
      baseQa('cmb-no-popup', 'No preview / final pop'),
    ],
    debugOverlays: [
      { id: 'paint-source-sample', label: 'PaintSource sample', wired: false },
      { id: 'brush-texture-alpha', label: 'Brush texture alpha', wired: false },
      { id: 'paper-texture', label: 'Paper texture', wired: false },
      { id: 'wetness', label: 'Wetness', wired: false },
      { id: 'pigment-mass', label: 'Pigment mass', wired: false },
    ],
  },
  {
    id: 'combined-two-tone-stamp-watercolor-custom-tip-step',
    phase: 'combined',
    title: 'Two-tone stamp watercolor + custom tip',
    stage: 'combined',
    summary:
      'Two-tone PaintSource + paintSamplingSpace=stamp + custom tip + watercolor on rough paper.',
    whyItMatters:
      'Stamp-local sampling + custom tip is a precise place where alpha can clobber PaintSource. Two-tone makes it visible.',
    whatToLookFor: [
      'Two colors visible inside each footprint',
      'Custom tip silhouette respected',
      'Brush texture affects mass, not color',
    ],
    idealResult: [
      'Each stamp shows two tones inside the tip silhouette',
    ],
    commonProblems: [
      'Footprint reads as one color',
      'Custom tip alpha leaks past PaintSource',
    ],
    controlGroups: [],
    scenarios: ['combined-two-tone-stamp-watercolor-custom-tip'],
    qaChecks: [
      baseQa('cmb-two-tones-visible', 'Two colors visible in footprint'),
      baseQa('cmb-tip-respected', 'Custom tip silhouette respected'),
      baseQa('cmb-texture-mass-only', 'Brush texture affects mass, not color'),
      baseQa('cmb-unsupported-rejects', 'Unsupported renderer combos reject clearly'),
    ],
    debugOverlays: [
      { id: 'paint-source-sample', label: 'PaintSource sample', wired: false },
      { id: 'stamp-centers', label: 'Stamp centers', wired: false },
      { id: 'brush-texture-alpha', label: 'Brush texture alpha', wired: false },
      { id: 'custom-tip-alpha', label: 'Custom tip alpha', wired: false },
      { id: 'pigment-mass', label: 'Pigment mass', wired: false },
    ],
  },
  {
    id: 'combined-region-fill-constrained-brush-step',
    phase: 'combined',
    title: 'Region fill + constrained brush',
    stage: 'combined',
    summary:
      'Fill a region with PaintSource, then paint a textured brush across the boundary; undo/redo afterward.',
    whyItMatters:
      'Bucket and stroke constraints must agree. Brush-lock is brush-specific; fills should always honor the region.',
    whatToLookFor: [
      'Fill stays inside the region',
      'Stroke clips to the region',
      'Undo/redo restores cleanly',
    ],
    idealResult: [
      'Fill, stroke, undo, redo: end state matches initial state plus only the intended pixels',
    ],
    commonProblems: [
      'Fill floods the page',
      'Stroke leaks past the region boundary',
      'Undo loses fills or strokes',
    ],
    controlGroups: [],
    scenarios: ['combined-region-fill-constrained-brush'],
    qaChecks: [
      baseQa('cmb-fill-inside', 'Fill stays inside region'),
      baseQa('cmb-stroke-clipped', 'Brush clips to region'),
      baseQa('cmb-undo-stable', 'Undo / redo stable'),
      baseQa('cmb-no-overlay-leak', 'No line-art overlay leak behavior'),
    ],
    debugOverlays: [
      { id: 'constraint-mask', label: 'Constraint mask', wired: false },
      { id: 'region-map', label: 'Region map', wired: false },
    ],
  },
  {
    id: 'combined-document-pattern-document-texture-step',
    phase: 'combined',
    title: 'Document pattern + document brush texture',
    stage: 'combined',
    summary:
      'Document-fixed pattern PaintSource with document-mapped brush texture on a normal raster layer.',
    whyItMatters:
      'Both layers are document-fixed; their phase resolution must align across strokes.',
    whatToLookFor: [
      'Pattern fixed to canvas across strokes',
      'Brush texture coverage fixed to canvas across strokes',
      'Color and coverage remain separable',
    ],
    idealResult: [
      'Two strokes share both the pattern field and the texture field exactly',
    ],
    commonProblems: [
      'Pattern phase shifts between strokes',
      'Texture phase shifts between strokes',
    ],
    controlGroups: [],
    scenarios: ['combined-document-pattern-document-texture'],
    qaChecks: [
      baseQa('cmb-pattern-fixed', 'Visible pattern fixed to canvas'),
      baseQa('cmb-texture-fixed', 'Brush texture coverage fixed to canvas'),
      baseQa('cmb-strokes-align', 'Separate strokes align to same fields'),
      baseQa('cmb-color-coverage-separate', 'Color / coverage remain separate'),
    ],
    debugOverlays: [
      { id: 'paint-source-sample', label: 'PaintSource sample', wired: false },
      { id: 'brush-texture-alpha', label: 'Brush texture alpha', wired: false },
    ],
  },
  {
    id: 'combined-stroke-rainbow-per-stroke-texture-step',
    phase: 'combined',
    title: 'Stroke rainbow + per-stroke texture',
    stage: 'combined',
    summary:
      'Rainbow PaintSource sampled in stroke space + per-stroke brush texture mapping.',
    whyItMatters:
      'Stroke continuity through append batches is hard. Per-stroke texture and stroke-space PaintSource share the same continuity contract.',
    whatToLookFor: [
      'Color flows along stroke',
      'Texture follows stroke continuity',
      'No discontinuity across append batches',
      'Final matches preview',
    ],
    idealResult: [
      'A long stroke shows a continuous gradient and continuous texture, no seams',
    ],
    commonProblems: [
      'Visible seam between append batches',
      'Texture phase resets mid-stroke',
    ],
    controlGroups: [],
    scenarios: ['combined-stroke-rainbow-per-stroke-texture'],
    qaChecks: [
      baseQa('cmb-color-flows', 'Color flows along stroke'),
      baseQa('cmb-texture-continuity', 'Texture follows stroke continuity'),
      baseQa('cmb-no-batch-seam', 'No discontinuity across append batches'),
      baseQa('cmb-final-matches', 'Final matches preview'),
    ],
    debugOverlays: [
      { id: 'paint-source-sample', label: 'PaintSource sample', wired: false },
      { id: 'brush-texture-alpha', label: 'Brush texture alpha', wired: false },
      { id: 'stroke-path', label: 'Stroke path', wired: false },
    ],
  },
  {
    id: 'combined-boss-fight-step',
    phase: 'combined',
    title: 'Max complexity boss fight',
    stage: 'combined',
    summary:
      'Custom tip + tri-color PaintSource + brush texture + watercolor + rough paper + region constraint, then undo/redo.',
    whyItMatters:
      'Every system in the pipeline at once. Any silent fallback or accidental coupling shows here first.',
    whatToLookFor: [
      'No leaks across the region',
      'No representative-color fallback',
      'No pen-up pop',
      'Undo / redo restores cleanly',
    ],
    idealResult: [
      'A textured rainbow watercolor stroke inside a region, on rough paper, with a custom tip — and undo/redo preserves it',
    ],
    commonProblems: [
      'Region leaks',
      'Color collapses',
      'Custom tip ignored',
      'History out of sync',
    ],
    controlGroups: [],
    scenarios: ['combined-boss-fight'],
    qaChecks: [
      baseQa('boss-no-leaks', 'No region leaks'),
      baseQa('boss-no-fallback', 'No fallback'),
      baseQa('boss-no-popup', 'No pen-up pop'),
      baseQa('boss-no-collapse', 'No collapsed color'),
      baseQa('boss-distinct', 'Texture and paper remain distinct'),
      baseQa('boss-history', 'Undo / redo stable'),
    ],
    debugOverlays: [
      { id: 'paint-source-sample', label: 'PaintSource sample', wired: false },
      { id: 'brush-texture-alpha', label: 'Brush texture alpha', wired: false },
      { id: 'custom-tip-alpha', label: 'Custom tip alpha', wired: false },
      { id: 'constraint-mask', label: 'Constraint mask', wired: false },
      { id: 'paper-texture', label: 'Paper texture', wired: false },
      { id: 'wetness', label: 'Wetness', wired: false },
      { id: 'pigment-mass', label: 'Pigment mass', wired: false },
      { id: 'preview-final-comparison', label: 'Preview / final comparison', wired: false },
    ],
  },
]
