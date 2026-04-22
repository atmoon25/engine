import type { EvalIntent } from '../types.js'

export const WET_EDGE_INTENTS: readonly EvalIntent[] = [
  {
    id: 'wet-edge.edge-darkening',
    section: 'Wet-Edge',
    setting: 'edge darkening',
    family: 'watercolor',
    intention:
      'Curtis boundary-layer deposit multiplier. Higher values produce a progressively darker rim at the silhouette.',
    varies: ['edgeDarkening'],
    fixed: ['pigmentLoad', 'flow', 'dryingRate'],
    sweepValues: [0.00, 0.25, 0.50, 0.75, 1.00],
    signals: [
      { kind: 'coverage', min: 0.15 },
      // Edge darkening raises interior luminance variance (ring of dark
      // at the silhouette), but the response is non-monotonic: a
      // strong edgeDarkening (0.75+) dries the rim so fast the
      // evaporate gate collapses and diffusion homogenises the
      // interior again. Peak stddev lands around edgeDarkening=0.5,
      // so we check distinct-from tile 0 (no edge) vs tile 2 (peak)
      // rather than demanding a monotone rise across the whole sweep.
      { kind: 'distinct-from', a: 0, b: 2, axis: 'luminanceStdDev', minDelta: 0.004 },
    ],
    visualReview: [
      'Does the stroke develop a visibly darker rim as the setting increases?',
    ],
    knownLimitations: [
      'Rim effect is subtle at tile scale. Phase 3+ wetness-gradient deposit will make this bolder.',
    ],
  },
  {
    id: 'wet-edge.edge-x-paper',
    section: 'Wet-Edge',
    setting: 'edge × paper',
    family: 'watercolor',
    intention:
      'Matrix of (edge 0 / 0.5 / 1.0) × (no-paper / paper). Shows rim and paper grain effects independently and composed.',
    varies: ['edgeDarkening', 'paperId'],
    fixed: ['pigmentLoad', 'flow'],
    sweepValues: ['e0·none', 'e0·paper', 'e0.5·none', 'e1·none', 'e1·paper'],
    signals: [
      { kind: 'coverage', min: 0.15 },
      { kind: 'distinct-from', a: 0, b: 4, axis: 'luminanceStdDev', minDelta: 0.005 },
    ],
    visualReview: [
      'Does the rim read more clearly against the textured-paper tile?',
    ],
    knownLimitations: [
      'Edge + paper interaction is decorative rather than load-bearing; checks are descriptive.',
    ],
  },
]
