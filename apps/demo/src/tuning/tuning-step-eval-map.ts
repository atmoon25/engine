/**
 * Maps each wizard step to the Brush Eval intent ids that document /
 * machine-check that knob. The wizard renders a compact "Brush eval
 * intents" panel inline showing the intent's `intention` text +
 * machine-checkable signals + visual-review prompts, plus a button
 * that switches to the Brush Eval tab so the user can run the full
 * sweep.
 */

import { listIntents } from '../eval/intent-registry.js'

const KNOWN = new Set(listIntents().map(i => i.id))

const map: Record<string, readonly string[]> = {
  // Brush primitives
  'brush-size': ['stamp.size'],
  'brush-spacing': [],          // No dedicated eval intent for spacing yet.
  'brush-hardness': [],         // No dedicated eval intent yet.
  'brush-smoothing': ['path.smoothing-amount'],

  // Watercolor — match wizard knob → eval intent.
  'watercolor-flow': ['wet-pigment.flow'],
  'watercolor-wetness': ['wet-drying.wetness'],
  'watercolor-drying': ['wet-drying.drying-rate'],
  'watercolor-edge-darkening': ['wet-edge.edge-darkening'],

  // Paper / surface
  'paper-surface': [
    'wet-paper.paper-id',
    'wet-paper.grain-strength',
    'wet-paper.paper-scale',
  ],

  // Setup baseline & PaintSource — no specific eval intents but
  // include the K-M pigment ones since they're the universal
  // "is the wet pipeline working" check.
  'setup-baseline': [
    'watercolor.km.single-pigment',
    'wet-pigment.pigment-load',
  ],
  'paintsource-solid-gradient-rainbow': [
    'watercolor.km.single-pigment',
  ],

  // Constraints / fill / region — no dedicated eval intent; the
  // PSQA section already covers the deterministic asserts.

  // Phase 2 interactions
  'paintsource-plus-brush-texture': [],
  'paintsource-plus-sampling-space': [],
  'watercolor-plus-paintsource': [
    'watercolor.km.mix-pairs',
    'watercolor.km.pigment-presets',
  ],
  'watercolor-plus-brush-texture-plus-paper': [
    'wet-paper.grain-strength',
    'wet-edge.edge-x-paper',
  ],
  'preview-final-pen-up': [
    'wet-drying.spread-over-time',
  ],

  // Phase 3 combined
  'combined-rainbow-watercolor-rough-paper-step': [
    'wet-paper.grain-strength',
    'wet-edge.edge-x-paper',
    'wet-flow.capillary-x-paper',
  ],
  'combined-two-tone-stamp-watercolor-custom-tip-step': [
    'watercolor.km.mix-pairs',
  ],
  'combined-region-fill-constrained-brush-step': [],
  'combined-document-pattern-document-texture-step': [],
  'combined-stroke-rainbow-per-stroke-texture-step': [],
  'combined-boss-fight-step': [
    'watercolor.km.mix-pairs',
    'wet-paper.grain-strength',
    'wet-edge.edge-darkening',
    'wet-drying.drying-rate',
  ],
}

export const STEP_EVAL_INTENTS: Readonly<Record<string, readonly string[]>> = map

export const getEvalIntentsForStep = (stepId: string): readonly string[] =>
  map[stepId] ?? []

export const allReferencedEvalIntentIds = (): readonly string[] => {
  const ids = new Set<string>()
  for (const list of Object.values(map)) for (const id of list) ids.add(id)
  return [...ids]
}

export const isKnownEvalIntent = (id: string): boolean => KNOWN.has(id)
