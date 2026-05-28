import type {
  SubstrateQAScenario,
  SubstrateQAScenarioId,
} from './substrate-qa-types.js'

type ScenarioSeed = {
  readonly id: SubstrateQAScenarioId
  readonly title: string
  readonly surface: string
  readonly expected: readonly string[]
  readonly failureSigns: readonly string[]
  readonly thresholds?: {
    readonly seamEnergyRatio?: number
    readonly gridAutocorrelationMax?: number
    readonly channelStddevMin?: number
    readonly channelStddevMax?: number
  }
}

const seeds: readonly ScenarioSeed[] = [
  {
    id: 'substrate-smooth-paper-blank',
    title: 'Smooth paper blank — uniform absorbency and minimal tooth',
    surface: 'smooth-paper',
    expected: [
      'Rendered height channel shows mild uniform roughness with no visible weave pattern.',
      'Absorbency is consistent across the surface with no grid artifacts.',
      'Beauty view renders a clean, evenly lit paper surface without seams or tiling lines.',
    ],
    failureSigns: [
      'Visible tile seams or repeating grid artifacts in the beauty view.',
      'Absorbency varies dramatically in a grid pattern rather than smoothly.',
      'Height channel is perfectly flat (no surface texture at all).',
    ],
  },
  {
    id: 'substrate-cold-press-blank',
    title: 'Cold press blank — moderate tooth and directional weave',
    surface: 'cold-press',
    expected: [
      'Height channel shows a visible weave pattern with moderate amplitude variation.',
      'Tooth has directional character reflecting the paper manufacturing process.',
      'Beauty view shows natural paper texture without seams or grid artifacts at tile boundaries.',
    ],
    failureSigns: [
      'Seam lines visible at tile boundaries in height or beauty channels.',
      'Weave pattern is too regular (looks like a checkerboard rather than natural paper).',
      'No directional difference in tooth (isotropic noise instead of paper grain).',
    ],
  },
  {
    id: 'substrate-fine-canvas-blank',
    title: 'Fine canvas blank — pronounced weave and high tooth',
    surface: 'fine-canvas',
    expected: [
      'Height channel shows a pronounced cross-hatch weave pattern with high amplitude.',
      'Tooth is significantly larger than paper substrates with visible thread structure.',
      'Beauty view renders a textured fabric surface without visible tile seams.',
    ],
    failureSigns: [
      'Canvas looks identical to paper (no weave differentiation).',
      'Grid artifacts appear at tile repeat boundaries.',
      'Height amplitude is unrealistically low for canvas weave.',
    ],
  },
  {
    id: 'substrate-channel-debug',
    title: 'Channel debug — height channel validation on cold press',
    surface: 'cold-press',
    expected: [
      'Debug height channel renders with measurable stddev in a plausible range.',
      'Height values vary smoothly without quantization steps or obvious bands.',
      'No tile-boundary seams or grid artifacts visible in the height view.',
    ],
    failureSigns: [
      'Height channel is flat or nearly flat (stddev near zero).',
      'Visible 0-255 banding suggesting unnormalized or quantized height data.',
      'Seam lines or autocorrelation peaks indicating tiling artifacts.',
    ],
  },
  {
    id: 'substrate-grid-artifact-sweep',
    title: 'Grid artifact sweep — tiling seam and autocorrelation check',
    surface: 'cold-press',
    expected: [
      'Autocorrelation peak remains below the 0.5 threshold across the surface.',
      'Edge seam energy is low, indicating seamless tile blending.',
      'No visual seam lines appear across multiple tiles in the height channel.',
    ],
    failureSigns: [
      'Autocorrelation peak exceeds 0.5, indicating strong repeating patterns.',
      'Seam energy is elevated at tile boundaries.',
      'Visible horizontal or vertical lines at regular intervals in the render.',
    ],
    thresholds: {
      gridAutocorrelationMax: 0.5,
    },
  },
]

const buildScenario = (seed: ScenarioSeed): SubstrateQAScenario => {
  // Derive the debugChannel from the scenario id
  let debugChannel: SubstrateQAScenario['debugChannel']
  if (seed.id.includes('beauty') || seed.id === 'substrate-smooth-paper-blank' || seed.id === 'substrate-cold-press-blank' || seed.id === 'substrate-fine-canvas-blank') {
    debugChannel = 'beauty'
  } else {
    debugChannel = 'height'
  }

  return {
    ...seed,
    debugChannel,
    status: 'not_implemented',
    thresholds: seed.thresholds ?? {},
  }
}

const scenarios: readonly SubstrateQAScenario[] = seeds.map(buildScenario)

export const listSubstrateScenarios = (): readonly SubstrateQAScenario[] => scenarios

export const getSubstrateScenario = (id: SubstrateQAScenarioId): SubstrateQAScenario | undefined =>
  scenarios.find(scenario => scenario.id === id)
