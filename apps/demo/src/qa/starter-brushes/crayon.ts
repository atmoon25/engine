/**
 * Crayon — Starter Brush QA Intent.
 *
 * Phase 2 vertical slice: prove the full starter-brush-quality loop.
 *
 * Evaluates the `preset-crayon` brush across 5 tiles that exercise
 * pressure response, wax buildup, and stroke-speed behaviour.
 * Signals are coverage- and luminance-based; the subjective
 * crayon-medium-readability check is gated on visual review.
 *
 * The sweep values correspond to:
 *   0 — light pressure  (broken coverage, high tooth)
 *   1 — medium pressure (moderate coverage, visible streaks)
 *   2 — heavy pressure  (near-solid fill, faint streaks)
 *   3 — repeated pass   (5 overlapping strokes, wax buildup)
 *   4 — fast stroke     (wide spacing, light deposit)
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
      'Under light pressure the stroke should show broken coverage with visible paper tooth. ' +
      'Under heavy pressure the fill should approach solid with only faint directional streaks. ' +
      'Repeated passes must build saturation and fill coverage (wax buildup). ' +
      'A fast stroke should leave a thinner, more broken deposit.',
    varies: ['stamp.opacity', 'stamp.size', 'dynamics.pressure.opacityInfluence', 'strokesPerTile', 'path.spacing.base'],
    fixed: ['stamp.size (base)', 'texture.kind', 'texture.mapping'],
    sweepValues: [
      'light pressure',
      'medium pressure',
      'heavy pressure',
      'buildup (5x)',
      'fast stroke',
    ],
    signals: [
      // All tiles must deposit visible pigment
      { kind: 'coverage', min: 0.12, note: 'All crayon tiles must deposit some pigment' },

      // Light-to-heavy pressure progression: coverage should increase
      {
        kind: 'monotonic',
        axis: 'coverage',
        direction: 'increasing',
        minTau: 0.3,
        note: 'coverage grows as pressure rises from light→medium→heavy (tiles 0→1→2)',
      },

      // Light pressure (tile 0) must be distinctly lighter than heavy pressure (tile 2)
      {
        kind: 'distinct-from',
        a: 0,
        b: 2,
        axis: 'meanLuminance',
        minDelta: 0.05,
        note: 'light pressure stroke is visibly lighter than heavy pressure',
      },

      // Light pressure (tile 0) must have less coverage than heavy pressure (tile 2)
      {
        kind: 'distinct-from',
        a: 0,
        b: 2,
        axis: 'coverage',
        minDelta: 0.05,
        note: 'heavy pressure fills more paper than light pressure',
      },

      // Buildup tile (3) must be darker (more saturated) than medium pressure (1)
      {
        kind: 'distinct-from',
        a: 1,
        b: 3,
        axis: 'meanLuminance',
        minDelta: 0.03,
        note: 'repeated passes darken the deposit (wax buildup)',
      },

      // Fast stroke (4) should have less coverage than medium pressure (1)
      {
        kind: 'distinct-from',
        a: 4,
        b: 1,
        axis: 'coverage',
        minDelta: 0.03,
        note: 'fast stroke skips more paper than a normal-speed stroke',
      },

      // Luminance variance in light pressure (tile 0) should be higher than
      // heavy pressure (tile 2) — more tooth = more luminance variation
      {
        kind: 'variance',
        tileIndex: 0,
        axis: 'luminanceStdDev',
        min: 0.01,
        note: 'light pressure has visible luminance variation from paper tooth',
      },
    ],
    visualReview: [
      'Does light pressure (tile 0) show broken coverage with visible paper tooth?',
      'Does medium pressure (tile 1) show directional wax streaks along the stroke path?',
      'Does heavy pressure (tile 2) approach solid fill with only faint streaks?',
      'Does the buildup tile (3) show visibly darker/more saturated deposit than single-pass tiles?',
      'Does the fast stroke (4) look thinner and more broken than medium pressure?',
      'Do all tiles read as CRAYON (waxy, directional texture, irregular edges) rather than marker, airbrush, pencil, or chalk?',
      'Are the directional streaks clearly aligned with the stroke direction (not vertical or random)?',
      'Is the paper tooth frequency natural-looking (not too regular, not totally absent)?',
    ],
    knownLimitations: [
      'Crayon texture uses deterministic cos-based streaks; may look too regular at certain scales. Tune scale parameter if streaks read as ruled lines.',
      'Per-stroke mapping resets streaks on each beginStroke; overlapping strokes may show streak phase mismatch at join points.',
      'Pressure simulation is via dynamics curves rather than true physical crayon edge-flattening. The "edge widens under pressure" effect is approximated via pressure→size influence.',
    ],
  },
]
