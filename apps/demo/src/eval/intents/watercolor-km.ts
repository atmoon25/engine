import type { EvalIntent } from '../types.js'

/**
 * Watercolor intents. Keys (section::setting) match the existing
 * visual-tests row keys so the eval runtime can look up the same row
 * definition at render time. The source of truth for prose expectations
 * is `docs/watercolor-visual-tests.md`; this registry turns those prose
 * expectations into measurable signals.
 */
export const WATERCOLOR_INTENTS: readonly EvalIntent[] = [
  // ----- Watercolor K-M ---------------------------------------------------
  {
    id: 'watercolor.km.single-pigment',
    section: 'Watercolor K-M',
    setting: 'single-pigment',
    family: 'watercolor',
    intention:
      'Prove the Kubelka–Munk pipeline. Y+B on the paint_raster (alpha-blend) ' +
      'should read muddy/grey; Y+B on the material_raster (K-M) should read green.',
    varies: ['strokeColors', 'targetLayerKind'],
    fixed: ['pigmentLoad', 'flow', 'dryingRate', 'paperId'],
    sweepValues: ['yellow', 'blue', 'red', 'Y+B alpha', 'Y+B K-M'],
    signals: [
      { kind: 'coverage', min: 0.2, note: 'each tile must deposit visible pigment' },
      {
        kind: 'distinct-from',
        a: 3, b: 4, axis: 'hueDeg', minDelta: 40,
        note: 'alpha-blend Y+B and K-M Y+B must read as different hues',
      },
      { kind: 'hue-within', tileIndex: 4, expectedHueDeg: 110, toleranceDeg: 60, note: 'K-M Y+B → green band' },
    ],
    visualReview: [
      'Do tiles 1-3 read as clean yellow, blue, and red?',
      'Does tile 4 (alpha Y+B) look muddy/grey, noticeably NOT green?',
      'Does tile 5 (K-M Y+B) read as a clear green?',
    ],
  },
  {
    id: 'watercolor.km.mix-pairs',
    section: 'Watercolor K-M',
    setting: 'mix-pairs',
    family: 'watercolor',
    intention:
      'Pairwise K-M mixes at mid-saturation. Y+B→green, Y+R→orange, B+R→violet, ' +
      'Y+B+R→muddy brown, Y+B alpha ref→muddy grey (contrast).',
    varies: ['strokeColors', 'targetLayerKind'],
    fixed: ['pigmentLoad', 'flow', 'dryingRate'],
    sweepValues: ['Y+B', 'Y+R', 'B+R', 'Y+B+R', 'Y+B alpha'],
    signals: [
      { kind: 'coverage', min: 0.2 },
      { kind: 'hue-within', tileIndex: 0, expectedHueDeg: 110, toleranceDeg: 60, note: 'Y+B green band' },
      { kind: 'hue-within', tileIndex: 1, expectedHueDeg: 30, toleranceDeg: 45, note: 'Y+R orange band' },
      { kind: 'distinct-from', a: 0, b: 4, axis: 'hueDeg', minDelta: 40, note: 'K-M Y+B vs alpha Y+B' },
    ],
    visualReview: [
      'Is each mix tile a believable secondary/tertiary colour?',
      'Does the alpha-ref tile (5) look distinctly different from the K-M Y+B tile (1)?',
    ],
  },
  {
    id: 'watercolor.km.pigment-presets',
    section: 'Watercolor K-M',
    setting: 'pigment-presets',
    family: 'watercolor',
    intention:
      'Calibrated K/S presets each render as their own rich hue — ultramarine, ' +
      'burnt-sienna, phthalo-blue, hansa-yellow, cadmium-red.',
    varies: ['pigmentKS'],
    fixed: ['flow', 'dryingRate', 'paperId', 'pigmentLoad'],
    sweepValues: ['ultramarine', 'burnt-sienna', 'phthalo-blue', 'hansa-yellow', 'cadmium-red'],
    signals: [
      { kind: 'coverage', min: 0.2 },
      { kind: 'distinctness', axis: 'hueDeg', minPairwiseDelta: 20 },
    ],
    visualReview: [
      'Does each tile read as its named pigment (warm browns, cool blues, saturated yellows and reds)?',
      'Are any two tiles visually indistinguishable? They shouldn\'t be.',
    ],
  },
]
