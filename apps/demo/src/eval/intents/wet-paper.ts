import type { EvalIntent } from '../types.js'

export const WET_PAPER_INTENTS: readonly EvalIntent[] = [
  {
    id: 'wet-paper.paper-id',
    section: 'Wet-Paper',
    setting: 'paper id',
    family: 'watercolor',
    intention:
      'Five paper-height presets: no paper, synthetic, hot-press, cold-press, rough-300. ' +
      'Each should show a visibly different grain character inside the stroke.',
    varies: ['paperId'],
    fixed: ['pigmentLoad', 'flow', 'paperGrainStrength'],
    sweepValues: ['none', 'synthetic', 'hot-press', 'cold-press', 'rough-300'],
    signals: [
      { kind: 'coverage', min: 0.15 },
      // Different papers modulate stamp alpha differently; the stddev of
      // interior luminance should differ between a flat "none" tile and a
      // heavily-grained rough-300 tile. Threshold aligns with the sister
      // `wet-flow.capillary-x-paper` check, which measures the same axis.
      { kind: 'distinct-from', a: 0, b: 4, axis: 'luminanceStdDev', minDelta: 0.005 },
    ],
    visualReview: [
      'Does each tile show a visibly different grain pattern?',
      'Is the rough-300 tile markedly more textured than the no-paper tile?',
    ],
  },
  {
    id: 'wet-paper.grain-strength',
    section: 'Wet-Paper',
    setting: 'grain strength',
    family: 'watercolor',
    intention:
      'How much the paper height field modulates stamp alpha. 0 = flat; 1 = paper valleys cut pigment so the stroke silhouette shrinks as the mask deepens.',
    varies: ['paperGrainStrength'],
    fixed: ['paperId', 'pigmentLoad', 'flow'],
    sweepValues: [0.00, 0.25, 0.50, 0.75, 1.00],
    signals: [
      // Observed engine behaviour: paper grain attenuates stamp alpha at
      // valleys, producing a monotonic coverage *decrease* rather than a
      // monotonic interior-stddev *increase*. The visual-review question
      // below is the backstop for "is this actually showing paper texture
      // at all" — the numeric signal just checks the attenuation is
      // consistent across the sweep.
      { kind: 'monotonic', axis: 'coverage', direction: 'decreasing', minTau: 0.6 },
      { kind: 'coverage', min: 0.15 },
    ],
    visualReview: [
      'Does the stroke become progressively more "paper-textured" from left to right?',
    ],
    knownLimitations: [
      'Paper grain primarily modulates stamp coverage rather than producing brighter/darker patches in the interior — stddev stays roughly flat across the sweep. Catching a genuine "no texture at all" regression needs a human look at the render.',
    ],
  },
  {
    id: 'wet-paper.paper-scale',
    section: 'Wet-Paper',
    setting: 'paper scale',
    family: 'watercolor',
    intention:
      'Paper-texture tile frequency. Low = coarse chunky grain; high = fine tight grain. Character changes, not visibility.',
    varies: ['paperScale'],
    fixed: ['paperId', 'paperGrainStrength', 'pigmentLoad'],
    sweepValues: [0.5, 1.0, 2.0, 3.0, 4.0],
    signals: [
      { kind: 'coverage', min: 0.15 },
      // The pattern character changes rather than intensity; we just want
      // to see that each tile has measurable variance (i.e. paper still
      // reads at every scale).
      { kind: 'variance', tileIndex: 0, axis: 'luminanceStdDev', min: 0.005 },
      { kind: 'variance', tileIndex: 4, axis: 'luminanceStdDev', min: 0.005 },
    ],
    visualReview: [
      'Does the grain pattern get visibly finer as scale increases?',
    ],
  },
]
