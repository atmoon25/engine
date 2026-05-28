import type {
  SubstrateQAScenario,
  SubstrateQAScenarioId,
} from './substrate-qa-types.js'
import {
  generateSmoothPaperSurface,
  generateColdPressSurface,
  generateFineCanvasSurface,
} from '@drawtopia/engine-core'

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
    title: 'Smooth paper blank',
    surface: 'smooth-paper',
    expected: [
      'Fine, uniform paper formation with subtle texture',
      'Warm-white tint, not clinical white',
      'No visible fibers or tooth at normal zoom',
      'Smooth but not flat or plastic-looking',
      'Subtle enough to not distract from paint',
    ],
    failureSigns: [
      'Flat white noise with no paper character',
      'Visible grid or repeating pattern',
      'Looks like smooth plastic, not paper',
      'Pixelation or blur at 100% zoom',
      'Too much contrast/noise for smooth paper',
    ],
  },
  {
    id: 'substrate-cold-press-blank',
    title: 'Cold press blank',
    surface: 'cold-press',
    expected: [
      'Irregular paper formation with visible fiber clumps',
      'Warm off-white tone',
      'Moderate tooth visible at close zoom',
      'Valleys and peaks in the surface formation',
      'Supports granulation character',
    ],
    failureSigns: [
      'Uniform noise with no formation structure',
      'Visible grid or repeating tile pattern',
      'Looks like rough sandpaper texture, not paper',
      'Artifacts or seams at tile boundaries',
      'Too smooth — indistinguishable from smooth paper',
    ],
  },
  {
    id: 'substrate-fine-canvas-blank',
    title: 'Fine canvas blank',
    surface: 'fine-canvas',
    expected: [
      'Clear woven thread pattern visible',
      'Slight linen/warm tint',
      'Directional weave character (not isotropic)',
      'Thread texture visible but not overpowering',
      'Good balance of tooth and weave visibility',
    ],
    failureSigns: [
      'Checkerboard grid pattern, not woven threads',
      'Uniform noise or static, no weave',
      'Weave too strong or too faint',
      'Tiling seams visible at weave boundaries',
      'Canvas looks like paper with lines drawn on it',
    ],
  },
  {
    id: 'substrate-channel-debug',
    title: 'Channel debug',
    surface: 'cold-press',
    expected: [
      'Height channel reveals micro-peaks and valleys',
      'Absorbency channel differs from height',
      'Tooth channel shows different distribution from height',
      'Weave channel shows directional variation',
      'Each channel is independently meaningful',
    ],
    failureSigns: [
      'All channels are identical (same R repeated)',
      'Channel data is flat/zero with no variation',
      'Channels look like random noise, not physical properties',
      'Channel values outside 0-1 normalized range',
      "Channels don't match the expected surface type",
    ],
  },
  {
    id: 'substrate-grid-artifact-sweep',
    title: 'Grid artifact sweep',
    surface: 'cold-press',
    thresholds: {
      gridAutocorrelationMax: 0.5,
    },
    expected: [
      'Autocorrelation grid score below configured threshold',
      'No visible repeating pattern at any zoom level',
      'Seam energy within acceptable range',
      'Multi-scale variation with no periodic repetition',
    ],
    failureSigns: [
      'Secondary autocorrelation peaks above 50% of center',
      'Visible grid or tile repetition at any zoom level',
      'Seam energy ratio above 2.0x',
      'Periodic structure detectable by visual inspection',
    ],
  },
]

const buildScenario = (seed: ScenarioSeed): SubstrateQAScenario => {
  let debugChannel: SubstrateQAScenario['debugChannel']
  if (seed.id === 'substrate-channel-debug' || seed.id === 'substrate-grid-artifact-sweep') {
    debugChannel = 'height'
  } else {
    debugChannel = 'beauty'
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

export function getScenarioReviewPrompt(scenarioId: SubstrateQAScenarioId): string {
  const scenario = getSubstrateScenario(scenarioId)
  if (!scenario) {
    return `Inspect the screenshot for scenario '${scenarioId}'. Check for: visible tiling, seams, grid repetition, paper/canvas realism, pixelation, noise-like artifacts. Rate as pass, warning, or fail.`
  }
  return `Inspect the screenshot for scenario '${scenario.title}' (${scenario.surface}, ${scenario.debugChannel} channel). Check for: visible tiling, seams, grid repetition, paper/canvas realism, pixelation, noise-like artifacts. Expected qualities: ${scenario.expected.join('; ')}. Failure signs: ${scenario.failureSigns.join('; ')}. Rate as pass, warning, or fail.`
}
