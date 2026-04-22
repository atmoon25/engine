import type { EvalIntent } from '../types.js'

export const WET_PIGMENT_INTENTS: readonly EvalIntent[] = [
  {
    id: 'wet-pigment.pigment-load',
    section: 'Wet-Pigment',
    setting: 'pigment load',
    family: 'watercolor',
    intention:
      'Pigment mass deposited per stamp. Left: pale wash. Right: dense saturated stroke. ' +
      'Monotonic darkening across the sweep.',
    varies: ['pigmentLoad'],
    fixed: ['flow', 'dilution', 'dryingRate', 'paperId', 'pigmentKS'],
    sweepValues: [0.10, 0.30, 0.55, 0.75, 1.00],
    signals: [
      { kind: 'coverage', min: 0.15 },
      { kind: 'monotonic', axis: 'meanLuminance', direction: 'decreasing', minTau: 0.6 },
      // K-M response saturates at higher load — adding more pigment to an
      // already-saturated deposit barely moves luminance. Rather than force
      // consecutive tiles to be linearly spaced, we check that the extremes
      // clearly differ.
      { kind: 'distinct-from', a: 0, b: 4, axis: 'meanLuminance', minDelta: 0.04 },
    ],
    visualReview: [
      'Does the leftmost tile read as a light wash and the rightmost as a dense stroke?',
      'Is the progression smooth — no tile looks out of order?',
    ],
  },
  {
    id: 'wet-pigment.pigment-density',
    section: 'Wet-Pigment',
    setting: 'pigment density',
    family: 'watercolor',
    intention:
      'K multiplier — tint strength per unit mass. Higher density = more absorption, darker and more saturated.',
    varies: ['pigmentDensity'],
    fixed: ['pigmentLoad', 'flow', 'dryingRate'],
    sweepValues: [0.3, 0.7, 1.0, 1.4, 2.0],
    signals: [
      { kind: 'coverage', min: 0.15 },
      { kind: 'monotonic', axis: 'meanLuminance', direction: 'decreasing', minTau: 0.55 },
    ],
    visualReview: [
      'Does the rightmost tile look richer / more saturated than the leftmost?',
      'Is the darkness progression roughly monotonic?',
    ],
  },
  {
    id: 'wet-pigment.flow',
    section: 'Wet-Pigment',
    setting: 'flow',
    family: 'watercolor',
    intention:
      'Water volume per stamp. Higher flow = more mass deposited + more coverage area. ' +
      'Monotonic darkening and coverage increase.',
    varies: ['flow'],
    fixed: ['pigmentLoad', 'dryingRate', 'paperId'],
    sweepValues: [0.15, 0.35, 0.55, 0.80, 1.00],
    signals: [
      { kind: 'monotonic', axis: 'coverage', direction: 'increasing', minTau: 0.55 },
      { kind: 'monotonic', axis: 'meanLuminance', direction: 'decreasing', minTau: 0.55 },
    ],
    visualReview: [
      'Does the stroke get visibly wider and darker as flow increases left→right?',
    ],
  },
  {
    id: 'wet-pigment.dilution',
    section: 'Wet-Pigment',
    setting: 'dilution',
    family: 'watercolor',
    intention:
      'Water-to-pigment ratio at pickup. 0 = creamy paint; 1 = pure water. Monotonic lightening; at 1.0 the stroke is effectively invisible.',
    varies: ['dilution'],
    fixed: ['pigmentLoad', 'flow', 'dryingRate'],
    sweepValues: [0.00, 0.25, 0.50, 0.75, 1.00],
    signals: [
      { kind: 'monotonic', axis: 'meanLuminance', direction: 'increasing', minTau: 0.6 },
      { kind: 'coverage', tileIndex: 0, min: 0.15 },
    ],
    visualReview: [
      'Does the leftmost tile look saturated and the rightmost nearly invisible?',
    ],
  },
  {
    id: 'wet-pigment.deposit-rate',
    section: 'Wet-Pigment',
    setting: 'deposit rate',
    family: 'watercolor',
    intention:
      'Fraction of brush mass transferred per stamp. Lower = dry-brush; higher = full coverage. The claim is a boundary one (dry-brush vs full) rather than linear: most of the luminance delta is between the dry-brush tile and the rest, then response saturates as the brush fully deposits.',
    varies: ['depositRate'],
    fixed: ['pigmentLoad', 'flow', 'dryingRate'],
    sweepValues: [0.10, 0.30, 0.55, 0.75, 1.00],
    signals: [
      // Coverage grows smoothly and linearly with deposit rate (the silhouette
      // gets fatter) so it's a reliable monotonic axis. Luminance, by contrast,
      // shows a big step between tile 0 (dry-brush) and the rest, then
      // saturates — so we assert the extremes differ rather than forcing every
      // consecutive pair to step down.
      { kind: 'monotonic', axis: 'coverage', direction: 'increasing', minTau: 0.3 },
      { kind: 'distinct-from', a: 0, b: 4, axis: 'meanLuminance', minDelta: 0.04, note: 'dry-brush vs full coverage' },
    ],
    visualReview: [
      'Does the leftmost tile read as dry-brush/sparse and the rightmost as full coverage?',
    ],
  },
]
