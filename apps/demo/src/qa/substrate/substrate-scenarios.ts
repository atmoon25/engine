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
  // ===========================================================================
  // Group: Blank Surfaces
  // ===========================================================================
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

type InteractionSeed = {
  readonly id: SubstrateQAScenarioId
  readonly group: string
  readonly title: string
  readonly surface: string
  readonly brushId: string
  readonly pressure: number
  readonly passCount: number
  readonly reviewStrength: number
  readonly canvasAngle?: 'horizontal' | 'vertical' | 'diagonal'
  readonly expected: readonly string[]
  readonly failureSigns: readonly string[]
}

const interactionSeeds: readonly InteractionSeed[] = [
  // ===========================================================================
  // Group: Dry Media / Crayon
  // ===========================================================================
  {
    id: 'substrate-crayon-none',
    group: 'Crayon on surface',
    title: 'Crayon Review on None',
    surface: 'none',
    brushId: 'preset-crayon-substrate-review',
    pressure: 0.5,
    passCount: 1,
    reviewStrength: 5,
    expected: [
      'Even, uninterrupted crayon coverage',
      'No substrate-related dropout or gaps',
      'Smooth consistent pigment deposit',
      'Baseline for comparison with textured surfaces',
    ],
    failureSigns: [
      'Visible gaps or broken coverage (should be flat)',
      'Paper texture visible (no active surface)',
      'Uneven deposit unrelated to brush dynamics',
    ],
  },
  {
    id: 'substrate-crayon-smooth',
    group: 'Crayon on surface',
    title: 'Crayon Review on Smooth Paper',
    surface: 'smooth-paper',
    brushId: 'preset-crayon-substrate-review',
    pressure: 0.5,
    passCount: 1,
    reviewStrength: 5,
    expected: [
      'Mostly even coverage with very fine paper-grain dropout',
      'Subtle tooth response — nearly as even as None',
      'Fine uniform variation, not large gaps',
    ],
    failureSigns: [
      'Large irregular gaps (too rough for smooth paper)',
      'No visible difference from None (substrate not working)',
      'Cloudy/noisy texture instead of fine paper response',
    ],
  },
  {
    id: 'substrate-crayon-cold-press',
    group: 'Crayon on surface',
    title: 'Crayon Review on Cold Press',
    surface: 'cold-press-paper',
    brushId: 'preset-crayon-substrate-review',
    pressure: 0.5,
    passCount: 1,
    reviewStrength: 5,
    expected: [
      'Visibly broken irregular coverage with paper gaps',
      'Irregular fiber-clump dropout pattern',
      'White paper shows through in valleys',
      'Crisp paper-gap edges, not soft cloudy transitions',
      'Cold press reads as paper tooth, not noise',
    ],
    failureSigns: [
      'Soft cloud noise instead of crisp paper gaps',
      'Coverage is mostly even (no substrate response)',
      'Pattern looks like random noise, not paper structure',
      'Too much dropout (looks like sandblasted)',
    ],
  },
  {
    id: 'substrate-crayon-canvas',
    group: 'Crayon on surface',
    title: 'Crayon Review on Fine Canvas',
    surface: 'fine-canvas',
    brushId: 'preset-crayon-substrate-review',
    pressure: 0.5,
    passCount: 1,
    reviewStrength: 5,
    expected: [
      'Directional/woven broken coverage pattern',
      'Thread-like white gaps following weave direction',
      'Crisp paper-gap edges, not soft clouds',
      'Canvas reads as woven texture, not noise',
    ],
    failureSigns: [
      'Cloudy blobs instead of directional weave pattern',
      'No directional character (looks like rough paper)',
      'Checkerboard or grid pattern instead of weave',
      'Too much dropout (canvas texture overwhelms)',
    ],
  },
  // ===========================================================================
  // Group: Pressure and Pass Buildup
  // ===========================================================================
  {
    id: 'substrate-crayon-pressure-low',
    group: 'Pressure and pass buildup',
    title: 'Low pressure on Cold Press',
    surface: 'cold-press-paper',
    brushId: 'preset-crayon-substrate-review',
    pressure: 0.1,
    passCount: 1,
    reviewStrength: 5,
    expected: [
      'Lots of white paper gaps',
      'Only the highest peaks catch pigment',
      'Very broken, sparse coverage',
      'Recessed valleys clearly visible as white gaps',
    ],
    failureSigns: [
      'Even coverage (pressure should produce gaps)',
      'No visible difference from higher pressure',
      'Cloudy soft dropout instead of crisp gaps',
    ],
  },
  {
    id: 'substrate-crayon-pressure-medium',
    group: 'Pressure and pass buildup',
    title: 'Medium pressure on Cold Press',
    surface: 'cold-press-paper',
    brushId: 'preset-crayon-substrate-review',
    pressure: 0.5,
    passCount: 1,
    reviewStrength: 5,
    expected: [
      'Moderate coverage with visible valleys still showing',
      'More pigment than low pressure, fewer gaps',
      'Tooth response clearly visible between deposits',
    ],
    failureSigns: [
      'Same as low pressure (pressure not affecting dropout)',
      'Too much coverage (looks like flat solid)',
      'Same as high pressure (no pressure sensitivity)',
    ],
  },
  {
    id: 'substrate-crayon-pressure-high',
    group: 'Pressure and pass buildup',
    title: 'High pressure on Cold Press',
    surface: 'cold-press-paper',
    brushId: 'preset-crayon-substrate-review',
    pressure: 1.0,
    passCount: 1,
    reviewStrength: 5,
    expected: [
      'Nearly solid coverage — most valleys filled',
      'Firm press forces pigment into recesses',
      'Minimal white paper gaps',
    ],
    failureSigns: [
      'Same gaps as low/medium pressure (pressure not working)',
      'Completely solid (no texture at all)',
    ],
  },
  {
    id: 'substrate-crayon-single-pass',
    group: 'Pressure and pass buildup',
    title: 'Single pass on Cold Press',
    surface: 'cold-press-paper',
    brushId: 'preset-crayon-substrate-review',
    pressure: 0.5,
    passCount: 1,
    reviewStrength: 5,
    expected: [
      'First-pass coverage with paper gaps visible',
      'Crisp deposit on peaks only',
      'Recessed valleys remain white',
    ],
    failureSigns: [
      'Solid coverage (single pass should have gaps)',
      'No visible tooth response',
    ],
  },
  {
    id: 'substrate-crayon-multi-pass',
    group: 'Pressure and pass buildup',
    title: 'Multiple passes on Cold Press',
    surface: 'cold-press-paper',
    brushId: 'preset-crayon-substrate-review',
    pressure: 0.5,
    passCount: 4,
    reviewStrength: 5,
    expected: [
      'More coverage than single pass',
      'Repeated passes fill previously missed valleys',
      'Progressively approaches more even coverage',
      'Substrate response still visible but reduced',
    ],
    failureSigns: [
      'No change from single pass (pass buildup not working)',
      'Completely solid (too much buildup)',
    ],
  },
  {
    id: 'substrate-crayon-burnish',
    group: 'Pressure and pass buildup',
    title: 'Burnish — high pressure repeated pass',
    surface: 'cold-press-paper',
    brushId: 'preset-crayon-substrate-review',
    pressure: 1.0,
    passCount: 5,
    reviewStrength: 5,
    expected: [
      'Near-solid burnished coverage',
      'High pressure + repeated passes fill virtually all valleys',
      'Only the deepest recesses retain white',
      'Approaches flat solid coverage',
    ],
    failureSigns: [
      'Still has many visible gaps (should be mostly filled)',
      'Completely solid (no substrate texture remaining)',
      'Same as single pass (pass count not working)',
    ],
  },
  // ===========================================================================
  // Group: Canvas Direction
  // ===========================================================================
  {
    id: 'substrate-crayon-canvas-horizontal',
    group: 'Canvas direction',
    title: 'Horizontal stroke on Fine Canvas',
    surface: 'fine-canvas',
    brushId: 'preset-crayon-substrate-review',
    pressure: 0.5,
    passCount: 1,
    reviewStrength: 5,
    canvasAngle: 'horizontal',
    expected: [
      'Horizontal stroke reveals horizontal weave dropout',
      'Thread-aligned gaps run parallel to stroke direction',
      'Directional character differs from vertical stroke',
    ],
    failureSigns: [
      'No directional difference from vertical stroke',
      'Cloud noise instead of thread-aligned gaps',
    ],
  },
  {
    id: 'substrate-crayon-canvas-vertical',
    group: 'Canvas direction',
    title: 'Vertical stroke on Fine Canvas',
    surface: 'fine-canvas',
    brushId: 'preset-crayon-substrate-review',
    pressure: 0.5,
    passCount: 1,
    reviewStrength: 5,
    canvasAngle: 'vertical',
    expected: [
      'Vertical stroke reveals vertical weave dropout',
      'Thread-aligned gaps run along stroke direction',
      'Directional character differs from horizontal stroke',
    ],
    failureSigns: [
      'No directional difference from horizontal stroke',
      'Cloud noise instead of thread-aligned gaps',
    ],
  },
  {
    id: 'substrate-crayon-canvas-diagonal',
    group: 'Canvas direction',
    title: 'Diagonal stroke on Fine Canvas',
    surface: 'fine-canvas',
    brushId: 'preset-crayon-substrate-review',
    pressure: 0.5,
    passCount: 1,
    reviewStrength: 5,
    canvasAngle: 'diagonal',
    expected: [
      'Diagonal stroke shows angled weave dropout interaction',
      'Weave pattern cuts across stroke direction',
      'Different gap direction vs horizontal/vertical',
    ],
    failureSigns: [
      'Same as horizontal or vertical (no angle sensitivity)',
      'Cloud noise instead of directional weave gaps',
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
  } as SubstrateQAScenario
}

const buildInteractionScenario = (seed: InteractionSeed): SubstrateQAScenario => ({
  id: seed.id,
  group: seed.group,
  title: seed.title,
  surface: seed.surface,
  debugChannel: 'beauty',
  status: 'not_implemented',
  thresholds: {},
  expected: seed.expected,
  failureSigns: seed.failureSigns,
  brushId: seed.brushId,
  pressure: seed.pressure,
  passCount: seed.passCount,
  reviewStrength: seed.reviewStrength,
})

const blankScenarios: readonly SubstrateQAScenario[] = seeds.map(buildScenario)
const interactionScenarios: readonly SubstrateQAScenario[] = interactionSeeds.map(buildInteractionScenario)
const scenarios: readonly SubstrateQAScenario[] = [...blankScenarios, ...interactionScenarios]

export const listSubstrateScenarios = (): readonly SubstrateQAScenario[] => scenarios

export const getSubstrateScenario = (id: SubstrateQAScenarioId): SubstrateQAScenario | undefined =>
  scenarios.find(scenario => scenario.id === id)

export function getScenarioReviewPrompt(scenarioId: SubstrateQAScenarioId): string {
  const scenario = getSubstrateScenario(scenarioId)
  if (!scenario) {
    return `Inspect the screenshot for scenario '${scenarioId}'. Check for: visible tiling, seams, grid repetition, paper/canvas realism, pixelation, noise-like artifacts. Rate as pass, warning, or fail.`
  }
  let base = `Inspect the screenshot for scenario '${scenario.title}' (${scenario.surface})`
  if (scenario.brushId) {
    base += ` [brush: ${scenario.brushId}, pressure: ${scenario.pressure}, passes: ${scenario.passCount}]`
  }
  base += `. Expected qualities: ${scenario.expected.join('; ')}. Failure signs: ${scenario.failureSigns.join('; ')}. Rate as pass, warning, or fail.`
  return base
}

export { blankScenarios, interactionScenarios }
