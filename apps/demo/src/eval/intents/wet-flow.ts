import type { EvalIntent } from '../types.js'

export const WET_FLOW_INTENTS: readonly EvalIntent[] = [
  {
    id: 'wet-flow.capillary-x-paper',
    section: 'Wet-Flow',
    setting: 'capillary × paper',
    family: 'watercolor',
    intention:
      'Same wet stroke at 60 ticks with paper swept none→synthetic→hot-press→cold-press→rough-300. ' +
      'Textured papers bias pigment toward troughs, producing visible grain-following flow.',
    varies: ['paperId'],
    fixed: ['pigmentLoad', 'flow', 'capillaryRadius', 'tickCount'],
    sweepValues: ['none', 'synthetic', 'hot-press', 'cold-press', 'rough-300'],
    signals: [
      { kind: 'coverage', min: 0.15 },
      // Rough paper should generate meaningfully more interior variance.
      { kind: 'distinct-from', a: 0, b: 4, axis: 'luminanceStdDev', minDelta: 0.005 },
    ],
    visualReview: [
      'Does the rough-300 tile show visible veining / pigment in paper troughs?',
      'Does the no-paper tile stay compact compared to the textured ones?',
    ],
  },
  {
    id: 'wet-flow.backrun-strength',
    section: 'Wet-Flow',
    setting: 'backrun strength',
    family: 'watercolor',
    intention:
      'Capillary push back into drying regions. Higher values produce cauliflower blooms at drying edges.',
    varies: ['backrunStrength'],
    fixed: ['pigmentLoad', 'flow', 'dryingRate', 'tickCount'],
    sweepValues: [0.00, 0.25, 0.50, 0.75, 1.00],
    signals: [
      { kind: 'coverage', min: 0.15 },
      // Backrun redistributes pigment and raises interior variance,
      // but the response peaks in the middle of the sweep and drops
      // again at backrunStrength=1.0 — once the inward velocity is
      // strong enough, pigment concentrates into the still-wet
      // centre and re-homogenises the interior. Peak stddev is at
      // backrunStrength=0.5, so we check distinct-from 0 (no backrun)
      // vs tile 2 (peak bloom) instead of requiring a monotone rise.
      { kind: 'distinct-from', a: 0, b: 2, axis: 'luminanceStdDev', minDelta: 0.008 },
    ],
    visualReview: [
      'Does the rightmost tile show an obvious backrun / bloom pattern?',
    ],
    knownLimitations: [
      'Backrun is subtle at this tile size; the statistical signal is intentionally lenient.',
    ],
  },
]
