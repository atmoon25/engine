import type { EvalIntent } from '../types.js'

export const WET_DRYING_INTENTS: readonly EvalIntent[] = [
  {
    id: 'wet-drying.spread-over-time',
    section: 'Wet-Drying',
    setting: 'spread over time',
    family: 'watercolor',
    intention:
      'Same stroke captured at increasing simulation tick counts. ' +
      'Left = sharp deposit, right = softened / diffused. Coverage grows as pigment spreads.',
    varies: ['tickCount'],
    fixed: ['pigmentLoad', 'flow', 'dryingRate', 'wetness', 'capillaryRadius'],
    sweepValues: [0, 8, 24, 60, 120],
    signals: [
      // All of the coverage progression is in the 0→8 tick jump; the
      // simulation saturates after that. So the honest check is not
      // "monotonic across all five tiles" (tau collapses when tiles 2-4
      // are identical) but "undiffused tile 0 is distinctly narrower than
      // a diffused later tile".
      { kind: 'distinct-from', a: 0, b: 4, axis: 'coverage', minDelta: 0.015 },
    ],
    visualReview: [
      'Does the stroke widen and soften from left to right?',
      'By the rightmost tile, can you see the paper showing through?',
    ],
    knownLimitations: [
      'In fast mode tick counts are scaled down; progression compresses but direction should still hold.',
      'Diffusion saturates quickly — most of the coverage change happens in the first ~8 ticks; the later tiles look similar to each other.',
    ],
  },
  {
    id: 'wet-drying.drying-rate',
    section: 'Wet-Drying',
    setting: 'drying rate',
    family: 'watercolor',
    intention:
      'Evaporation rate per tick at a fixed tick budget. Fast drying = sharp stroke; slow drying = heavy diffusion.',
    varies: ['dryingRate'],
    fixed: ['pigmentLoad', 'flow', 'wetness', 'tickCount'],
    sweepValues: [1.0, 0.5, 0.2, 0.08, 0.02],
    signals: [
      { kind: 'monotonic', axis: 'coverage', direction: 'increasing', minTau: 0.2 },
      { kind: 'coverage', min: 0.1 },
    ],
    visualReview: [
      'Does the stroke spread more as drying slows (left fast → right slow)?',
    ],
    knownLimitations: [
      'In fast mode the tick budget is quartered, which compresses the drying-rate sweep so consecutive tiles look near-identical. Full mode (`pnpm eval:brushes`) teases the progression apart.',
    ],
  },
  {
    id: 'wet-drying.wetness',
    section: 'Wet-Drying',
    setting: 'wetness',
    family: 'watercolor',
    intention:
      'Paper moisture seeded per stamp — gates diffusion. Low = dry brush; high = full spread window.',
    varies: ['wetness'],
    fixed: ['pigmentLoad', 'flow', 'dryingRate'],
    sweepValues: [0.10, 0.30, 0.55, 0.80, 1.00],
    signals: [
      { kind: 'monotonic', axis: 'coverage', direction: 'increasing', minTau: 0.4 },
    ],
    visualReview: [
      'Does the stroke spread more as wetness increases?',
    ],
  },
  {
    id: 'wet-drying.capillary-radius',
    section: 'Wet-Drying',
    setting: 'capillary radius',
    family: 'watercolor',
    intention:
      'Diffusion kernel reach (texels). Small = tight spread, large = broad blur, pigment dilutes faster (lower stddev as broad blur homogenises the interior).',
    varies: ['capillaryRadius'],
    fixed: ['pigmentLoad', 'flow', 'dryingRate', 'wetness'],
    sweepValues: [0.5, 1.5, 2.5, 3.5, 5.0],
    signals: [
      { kind: 'monotonic', axis: 'luminanceStdDev', direction: 'decreasing', minTau: 0.5, note: 'broader diffusion flattens interior variance' },
    ],
    visualReview: [
      'Does the stroke get broader and paler as capillary radius grows?',
    ],
    knownLimitations: [
      'Capillary radius primarily shows as interior smoothness (stddev), not as luminance shift, because mass conservation keeps the average pigment density similar.',
    ],
  },
]
