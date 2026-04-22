import type { EvalIntent } from '../types.js'

/**
 * A representative sample from non-watercolor families, enough to prove
 * the system is brush-family-agnostic. Remaining rows keep their prose
 * `ROW_DESCRIPTIONS` in `visual-tests-panel.ts` and can be graduated
 * into this registry later using the recipe in `docs/brush-evaluation.md`.
 */
export const OTHER_FAMILY_INTENTS: readonly EvalIntent[] = [
  {
    id: 'stamp.opacity',
    section: 'Stamp',
    setting: 'opacity',
    family: 'stamp',
    intention:
      'Per-stamp alpha on a fixed-size stamp. Monotonic progression from faint to fully opaque; coverage grows as the alpha silhouette expands past the background-threshold.',
    varies: ['stamp.opacity'],
    fixed: ['stamp.size'],
    sweepValues: [0.1, 0.3, 0.5, 0.75, 1.0],
    signals: [
      // Opacity shifts the alpha silhouette, not the mean ink colour of
      // covered pixels (ink-on-transparent stays ink-colour after
      // alpha-unpremul). Coverage is the honest axis.
      { kind: 'monotonic', axis: 'coverage', direction: 'increasing', minTau: 0.8 },
      { kind: 'distinct-from', a: 0, b: 4, axis: 'coverage', minDelta: 0.01 },
    ],
    visualReview: [
      'Does each tile look distinctly darker / more opaque than the previous one?',
    ],
  },
  {
    id: 'stamp.size',
    section: 'Stamp',
    setting: 'size',
    family: 'stamp',
    intention:
      'Single centered stamp per tile. Size grows geometrically so coverage should increase monotonically.',
    varies: ['stamp.size'],
    fixed: ['stamp.opacity'],
    sweepValues: [4, 12, 24, 48, 80],
    signals: [
      { kind: 'monotonic', axis: 'coverage', direction: 'increasing', minTau: 0.8 },
    ],
    visualReview: [
      'Does the stamp go from a tiny dot to filling most of the cell?',
    ],
  },
  {
    id: 'path.smoothing-amount',
    section: 'Path',
    setting: 'smoothing.amount',
    family: 'path',
    intention:
      'EMA smoothing strength on a zigzag input. Higher = more rounded path. Interior variance shrinks as corners smooth out.',
    varies: ['path.smoothing.amount'],
    fixed: ['path.smoothing.mode'],
    sweepValues: [0, 0.4, 0.65, 0.85, 0.97],
    signals: [
      { kind: 'coverage', min: 0.05 },
      { kind: 'monotonic', axis: 'coverage', direction: 'decreasing', minTau: 0.3, note: 'zigzag flattens toward straight line' },
    ],
    visualReview: [
      'Does the zigzag flatten progressively as smoothing rises?',
    ],
    knownLimitations: [
      'Coverage-as-proxy is a loose signal; real smoothing quality is a visual judgement.',
    ],
  },
  {
    id: 'dynamics.pressure-opacity',
    section: 'Dynamics',
    setting: 'pressure→opacity',
    family: 'dynamics',
    intention:
      'S-curve path with pressure ramping 0.2→1.0→0.2. Higher influence = end stamps fade more; interior variance grows.',
    varies: ['dynamics.pressure.opacityInfluence'],
    fixed: ['stamp.size', 'path.spacing'],
    sweepValues: [0, 0.25, 0.5, 0.75, 1.0],
    signals: [
      { kind: 'coverage', min: 0.1 },
      { kind: 'monotonic', axis: 'luminanceStdDev', direction: 'increasing', minTau: 0.3 },
    ],
    visualReview: [
      'Do the stroke ends fade while the middle stays dark as influence rises?',
    ],
  },
]
