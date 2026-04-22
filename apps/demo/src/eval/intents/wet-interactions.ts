import type { EvalIntent } from '../types.js'

export const WET_INTERACTIONS_INTENTS: readonly EvalIntent[] = [
  {
    id: 'wet-interactions.pickup',
    section: 'Wet-Interactions',
    setting: 'pickup',
    family: 'watercolor',
    intention:
      'Yellow underlay + blue on top. Pickup 0 = blue stays blue; pickup 1 = blue absorbs the yellow K and effectively deposits yellow.',
    varies: ['pickup'],
    fixed: ['staining', 'pigmentLoad', 'flow'],
    sweepValues: [0.00, 0.25, 0.50, 0.75, 1.00],
    signals: [
      { kind: 'coverage', min: 0.2 },
      // As pickup rises the stroke shifts hue from blue (~210°) toward
      // yellow/green; the hue distance from blue should grow.
      { kind: 'monotonic', axis: 'hueDeg', direction: 'decreasing', minTau: 0.3 },
    ],
    visualReview: [
      'Does the overlay shift from blue (left) toward yellow/green (right)?',
    ],
    knownLimitations: [
      'Hue is circular; extreme pickup may wrap through 0°. Check visually if the numeric trend is noisy.',
    ],
  },
  {
    id: 'wet-interactions.staining',
    section: 'Wet-Interactions',
    setting: 'staining',
    family: 'watercolor',
    intention:
      'Pickup fixed at 0.9; staining varies. 0 = cobalt-like, second stroke fully picks up first; 1 = phthalo-like, second stroke slides over.',
    varies: ['pigmentStaining'],
    fixed: ['pickup', 'pigmentLoad', 'flow'],
    sweepValues: [0.00, 0.25, 0.50, 0.75, 1.00],
    signals: [
      { kind: 'coverage', min: 0.2 },
      { kind: 'monotonic', axis: 'hueDeg', direction: 'increasing', minTau: 0.25, note: 'more staining preserves blue top stroke' },
    ],
    visualReview: [
      'Does the overlay stay blue more as staining increases (left → right)?',
    ],
    knownLimitations: [
      'Like pickup, staining interacts with circular hue; lenient tau is intentional.',
    ],
  },
  {
    id: 'wet-interactions.rewetting',
    section: 'Wet-Interactions',
    setting: 'rewetting',
    family: 'watercolor',
    intention:
      'First stroke bakes dry; second stroke with rewetting lifts the dry base into its wet deposit. 0 = ignores dry; 1 = fully lifts.',
    varies: ['rewetting'],
    fixed: ['pigmentLoad', 'flow'],
    sweepValues: [0.00, 0.25, 0.50, 0.75, 1.00],
    signals: [
      { kind: 'coverage', min: 0.2 },
      // Rewetting muddies the overlay; luminance should trend downward
      // as dry pigment lifts in.
      { kind: 'monotonic', axis: 'meanLuminance', direction: 'decreasing', minTau: 0.25 },
    ],
    visualReview: [
      'Does the overlay mud/darken progressively as rewetting increases?',
    ],
  },
]
