import type { EvalIntent } from '../types.js'

export const WET_LAYERING_INTENTS: readonly EvalIntent[] = [
  {
    id: 'wet-layering.wet-on-dry-glaze',
    section: 'Wet-Layering',
    setting: 'wet-on-dry glaze',
    family: 'watercolor',
    intention:
      'Five staged comparisons: Y only · B only · Y baked + B glaze (green) · Y+B wet-on-wet (green) · Y+B alpha ref (muddy). ' +
      'Glaze and wet-on-wet should both read green; alpha ref should not.',
    varies: ['strokeColors', 'bakeBetweenColors', 'targetLayerKind'],
    fixed: ['pigmentLoad', 'flow'],
    sweepValues: ['Y', 'B', 'Y dry + B glaze', 'Y+B wet', 'Y+B alpha'],
    signals: [
      { kind: 'coverage', min: 0.2 },
      // Glaze lands anywhere in the green/teal/cyan band (90°-180°) —
      // the exact hue depends on pigment absorption spectra. The alpha
      // reference should sit in the blue band, distinctly elsewhere.
      { kind: 'hue-within', tileIndex: 2, expectedHueDeg: 135, toleranceDeg: 50, note: 'glaze → green/teal' },
      { kind: 'hue-within', tileIndex: 3, expectedHueDeg: 120, toleranceDeg: 60, note: 'wet-on-wet → green' },
      { kind: 'distinct-from', a: 2, b: 4, axis: 'hueDeg', minDelta: 40, note: 'glaze vs alpha ref' },
    ],
    visualReview: [
      'Do tiles 3 and 4 both read as green?',
      'Is tile 5 (alpha ref) visibly NOT green?',
    ],
  },
  {
    id: 'wet-layering.three-way-km',
    section: 'Wet-Layering',
    setting: 'three-way K-M',
    family: 'watercolor',
    intention:
      'Multi-pigment K-M. Y · Y+B (green) · Y+B+R (muddy) · Y+B+W (lighter green) · R×3 (deeper red).',
    varies: ['strokeColors'],
    fixed: ['pigmentLoad', 'flow'],
    sweepValues: ['Y', 'Y+B', 'Y+B+R', 'Y+B+W', 'R+R+R'],
    signals: [
      { kind: 'coverage', min: 0.2 },
      { kind: 'hue-within', tileIndex: 1, expectedHueDeg: 110, toleranceDeg: 60, note: 'Y+B green' },
      { kind: 'distinct-from', a: 1, b: 3, axis: 'meanLuminance', minDelta: 0.03, note: 'white lightens the mix' },
    ],
    visualReview: [
      'Does tile 2 (Y+B) read as a clear green?',
      'Is tile 4 (Y+B+W) noticeably lighter than tile 2?',
      'Is tile 5 (R×3) deeper than a single red stroke would be?',
    ],
  },
]
