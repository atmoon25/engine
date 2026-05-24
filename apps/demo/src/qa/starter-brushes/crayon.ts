/**
 * Crayon — Starter Brush QA Intent (v2).
 *
 * Updated for iteration 2: uses strokeColors for pressure variation
 * and straight stroke for consistent geometry across tiles.
 *
 * The sweep values correspond to:
 *   0 — light pressure  (gray ink r=0.5)
 *   1 — medium pressure (dark gray ink r=0.13)
 *   2 — heavy pressure  (black ink r=0.0)
 *   3 — repeated pass   (5 overlapping strokes, wax buildup)
 *   4 — fast stroke     (wider spacing, smaller stamp)
 */

import type { EvalIntent } from '../../eval/types.js'

export const STARTER_BRUSH_INTENTS: readonly EvalIntent[] = [
  {
    id: 'starter-brushes.crayon',
    section: 'Starter Brushes',
    setting: 'crayon',
    family: 'starter-brush',
    intention:
      'Crayon vertical slice — pressure response, wax buildup, and stroke-speed behaviour. ' +
      'Under light pressure the stroke should show grayish broken coverage with visible paper tooth. ' +
      'Under heavy pressure the fill should be dense and dark with only faint directional streaks. ' +
      'Repeated passes must build saturation and fill coverage (wax buildup). ' +
      'A fast stroke should leave a thinner, more broken deposit with lower coverage.',
    varies: ['strokeColors', 'stamp.size', 'path.spacing.base'],
    fixed: ['texture.kind', 'texture.mapping', 'stroke', 'dynamics'],
    sweepValues: [
      'light pressure',
      'medium pressure',
      'heavy pressure',
      'buildup (5x)',
      'fast stroke',
    ],
    signals: [
      // All tiles must deposit visible pigment (coverage ≥ 10%)
      { kind: 'coverage', min: 0.10, note: 'All crayon tiles must deposit some pigment' },

      // Light vs heavy pressure must differ in luminance (ink color varies)
      {
        kind: 'distinct-from',
        a: 0, b: 2, axis: 'meanLuminance', minDelta: 0.3,
        note: 'light pressure (gray ink) is visibly lighter than heavy (black ink)',
      },

      // Light vs medium pressure must differ in luminance
      {
        kind: 'distinct-from',
        a: 0, b: 1, axis: 'meanLuminance', minDelta: 0.1,
        note: 'light pressure stroke is visibly lighter than medium pressure',
      },

      // Buildup tile must be darker than medium pressure (more pigment mass)
      {
        kind: 'distinct-from',
        a: 1, b: 3, axis: 'meanLuminance', minDelta: 0.005,
        note: 'repeated passes slightly darken the deposit (wax buildup)',
      },

      // Fast stroke should have less coverage than medium pressure
      {
        kind: 'distinct-from',
        a: 4, b: 1, axis: 'coverage', minDelta: 0.05,
        note: 'fast stroke skips more paper than a normal-speed stroke',
      },

      // Luminance variance in medium pressure — should see texture
      {
        kind: 'variance',
        tileIndex: 1, axis: 'luminanceStdDev',
        min: 0.005,
        note: 'medium pressure has visible luminance variation from crayon texture',
      },
    ],
    visualReview: [
      'Does light pressure (tile 0) show grayish broken coverage with visible paper tooth?',
      'Does medium pressure (tile 1) show directional wax streaks along the stroke path?',
      'Does heavy pressure (tile 2) approach solid dark fill with only faint streaks?',
      'Does the buildup tile (3) show visibly darker/more saturated deposit than single-pass tiles?',
      'Does the fast stroke (4) look thinner and more broken than medium pressure?',
      'Do all tiles read as CRAYON (waxy, directional texture, irregular edges) rather than marker, airbrush, pencil, or chalk?',
      'Are the directional streaks clearly aligned with the stroke direction?',
      'Is the paper tooth frequency natural-looking (not too regular, not totally absent)?',
    ],
    knownLimitations: [
      'Crayon texture uses deterministic cos-based streaks; may look too regular at certain scales.',
      'Per-stroke mapping resets streaks on each beginStroke; overlapping strokes may show streak phase mismatch at join points.',
      'Pressure variation in QA is simulated via stroke ink color, not true pressure dynamics. The production brush still uses pressure dynamics.',
    ],
  },
]
