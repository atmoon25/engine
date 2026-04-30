/**
 * Maps each wizard step to the PaintSource QA scenarios that
 * validate it. The wizard surfaces these as an inline "QA harness"
 * panel on the step — running them in-process and rendering pass /
 * fail badges, assertion lists, and thumbnails so the user doesn't
 * have to switch to the PaintSource QA tab.
 *
 * Scenario ids must match those registered in
 * `apps/demo/src/qa/paint-source-scenarios.ts`. The step-registry
 * test enforces that.
 */

import { listScenarios } from '../qa/paint-source-scenarios.js'

const PSQA_SCENARIO_IDS = new Set(listScenarios().map(s => s.id))

const map: Record<string, readonly string[]> = {
  'setup-baseline': ['solid-red-stroke'],
  'brush-size': ['solid-red-stroke'],
  'brush-spacing': ['solid-red-stroke'],
  'brush-hardness': ['solid-red-stroke'],
  'brush-smoothing': ['solid-red-stroke'],
  'brush-texture': [
    'textured-rainbow-stroke',
    'document-texture-rainbow-stroke',
    'document-texture-two-stroke-alignment',
    'document-texture-region-brush',
    'rolling-texture-rejected',
    'texture-scale-small-vs-large',
    'texture-document-alignment',
    'texture-per-stroke-divergence',
    'texture-per-stroke-direction',
    'texture-per-stamp-repeat',
    'texture-solid-vs-rainbow',
  ],
  'custom-tip': [
    'custom-tip-solid-stroke',
    'custom-tip-image-texture-stroke',
  ],
  'paintsource-solid-gradient-rainbow': [
    'solid-red-stroke',
    'rainbow-document-stroke',
    'stripes-document-stroke',
    'image-texture-document-stroke',
  ],
  'paintsource-pattern-image': [
    'stripes-document-stroke',
    'image-texture-document',
    'image-texture-stroke',
    'image-texture-stamp',
  ],
  'sampling-spaces': [
    'document-vs-stroke-gradient',
    'document-vs-stamp-pattern',
    'stroke-space-phase-reset',
    'stamp-space-repeat-per-dab',
  ],
  'constraints-regions': [
    'coloring-page-rainbow-region-brush',
    'coloring-page-image-region-brush',
    'coloring-page-region-boundary-cross',
    'bucket-fill-region-lock-on',
    'bucket-fill-region-lock-off',
    'bucket-fill-outside-region-blocks',
    'textured-region-brush',
  ],
  'watercolor-flow': [
    'dynamic-paint-rainbow-trail',
    'dynamic-paint-fire-trail',
  ],
  'watercolor-wetness': [
    'dynamic-paint-ocean-trail',
    'dynamic-paint-sunset-trail',
  ],
  'watercolor-drying': [
    'dynamic-paint-edge-highlight',
  ],
  'watercolor-edge-darkening': [
    'dynamic-paint-edge-highlight',
  ],
  'paper-surface': [
    'dynamic-paint-rainbow-trail',
  ],
  'eraser-composite-history': [
    'paint-source-stroke-cancel',
    'region-brush-cancel',
  ],
  'paintsource-plus-brush-texture': [
    'textured-rainbow-stroke',
    'document-texture-rainbow-stroke',
    'texture-solid-vs-rainbow',
  ],
  'paintsource-plus-sampling-space': [
    'document-vs-stroke-gradient',
    'document-vs-stamp-pattern',
    'dynamic-paint-sampling-space-comparison',
  ],
  'watercolor-plus-paintsource': [
    'dynamic-paint-rainbow-trail',
    'dynamic-paint-tricolor-crayon',
    'dynamic-paint-candy-stripe',
  ],
  'watercolor-plus-brush-texture-plus-paper': [
    'dynamic-paint-rainbow-trail',
    'document-texture-rainbow-stroke',
  ],
  'constraints-plus-fill-plus-brush': [
    'coloring-page-rainbow-region-brush',
    'bucket-fill-region-lock-on',
    'bucket-fill-region-lock-off',
    'bucket-fill-outside-region-blocks',
  ],
  'preview-final-pen-up': [
    'paint-source-stroke-cancel',
    'rainbow-document-stroke',
  ],
  'combined-rainbow-watercolor-rough-paper-step': [
    'dynamic-paint-rainbow-trail',
    'dynamic-paint-fire-trail',
    'document-texture-rainbow-stroke',
  ],
  'combined-two-tone-stamp-watercolor-custom-tip-step': [
    'dynamic-paint-two-tone-marker',
    'dynamic-paint-directional-two-tone',
    'custom-tip-image-texture-stroke',
  ],
  'combined-region-fill-constrained-brush-step': [
    'coloring-page-rainbow-region-brush',
    'bucket-fill-region-lock-on',
    'textured-region-brush',
  ],
  'combined-document-pattern-document-texture-step': [
    'document-texture-two-stroke-alignment',
    'document-texture-rainbow-stroke',
    'texture-document-alignment',
  ],
  'combined-stroke-rainbow-per-stroke-texture-step': [
    'rainbow-document-stroke',
    'texture-per-stroke-direction',
    'texture-per-stroke-divergence',
  ],
  'combined-boss-fight-step': [
    'dynamic-paint-rainbow-trail',
    'dynamic-paint-tricolor-crayon',
    'document-texture-rainbow-stroke',
    'coloring-page-rainbow-region-brush',
    'custom-tip-image-texture-stroke',
  ],
}

export const STEP_PSQA_SCENARIOS: Readonly<Record<string, readonly string[]>> = map

export const getPsqaScenariosForStep = (stepId: string): readonly string[] =>
  map[stepId] ?? []

/**
 * For tests: the set of every PSQA scenario id referenced from any
 * step. The step-registry test asserts every id resolves so a
 * future PSQA refactor that drops a scenario id breaks the test
 * rather than silently leaving a dead button on a wizard step.
 */
export const allReferencedPsqaIds = (): readonly string[] => {
  const ids = new Set<string>()
  for (const list of Object.values(map)) for (const id of list) ids.add(id)
  return [...ids]
}

/** Test helper. */
export const isKnownPsqaId = (id: string): boolean => PSQA_SCENARIO_IDS.has(id)
