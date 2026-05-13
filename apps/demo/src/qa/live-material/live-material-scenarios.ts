import type {
  LiveMaterialDebugViewId, LiveMaterialFamily, LiveMaterialPaintSourceKind,
  LiveMaterialScenario, LiveMaterialScenarioId, LiveMaterialScenarioMeta,
  LiveMaterialStage, LiveMaterialStrokePattern, LiveMaterialSurfaceState,
} from './live-material-types.js'

type ScenarioSeed = {
  readonly id: LiveMaterialScenarioId
  readonly title: string
  readonly material: LiveMaterialFamily
  readonly stage: LiveMaterialStage
  readonly surfaceState: LiveMaterialSurfaceState
  readonly brush: string
  readonly paintSource?: LiveMaterialPaintSourceKind
  readonly paintSourceDescription: string
  readonly strokePattern: LiveMaterialStrokePattern
  readonly strokePatternDescription: string
  readonly controls?: Readonly<Record<string, number | string | boolean>>
  readonly userExpectation: readonly string[]
  readonly failureSigns: readonly string[]
  readonly requiredDebugViews: readonly LiveMaterialDebugViewId[]
}

const commonBlankViews: readonly LiveMaterialDebugViewId[] = ['color', 'coverage', 'height', 'wetness', 'workability', 'surface-state', 'preview-final-diff']
const heightViews: readonly LiveMaterialDebugViewId[] = ['height', 'normal', 'lit-composite']
const wetViews: readonly LiveMaterialDebugViewId[] = ['color', 'coverage', 'wetness', 'workability', 'pickup', 'height', 'surface-state', 'preview-final-diff']
const oilSurfaceViews: readonly LiveMaterialDebugViewId[] = ['color', 'wetness', 'workability', 'pickup', 'height', 'surface-state', 'preview-final-diff']
const acrylicLifecycleViews: readonly LiveMaterialDebugViewId[] = ['color', 'coverage', 'wetness', 'tackiness', 'dryness', 'pickup', 'height', 'surface-state']
const comparisonBlankViews: readonly LiveMaterialDebugViewId[] = ['color', 'coverage', 'height', 'normal', 'wetness', 'workability', 'surface-state', 'preview-final-diff']
const comparisonWetViews: readonly LiveMaterialDebugViewId[] = ['color', 'coverage', 'height', 'normal', 'wetness', 'workability', 'pickup', 'surface-state', 'preview-final-diff']
const comparisonRidgeViews: readonly LiveMaterialDebugViewId[] = ['color', 'coverage', 'height', 'normal', 'wetness', 'workability', 'dryness', 'pickup', 'surface-state', 'preview-final-diff']
const bossViews: readonly LiveMaterialDebugViewId[] = ['color', 'coverage', 'height', 'normal', 'wetness', 'workability', 'dryness', 'pickup', 'surface-state', 'preview-final-diff']

const buildScenario = (seed: ScenarioSeed): LiveMaterialScenario => ({
  ...seed,
  status: 'not_implemented' as const,  // Renderer-backed status is returned by the harness; later phase scenarios remain not_implemented.
  setup: {
    surfaceState: seed.surfaceState,
    brush: seed.brush,
    paintSource: seed.paintSource ?? 'solid',
    paintSourceDescription: seed.paintSourceDescription,
    strokePattern: seed.strokePattern,
    strokePatternDescription: seed.strokePatternDescription,
    ...(seed.controls ? { controls: seed.controls } : {}),
  },
})

const seeds: readonly ScenarioSeed[] = [
  {
    id: 'acrylic-blank-low-flow', title: 'Acrylic blank canvas — low flow dry texture', material: 'acrylic', stage: 'blank-deposit', surfaceState: 'blank',
    brush: 'Acrylic round, low flow, moderate body, low-to-medium load', paintSourceDescription: 'Opaque solid acrylic color; PaintSource supplies color only.', strokePattern: 'straight', strokePatternDescription: 'Single left-to-right stroke with steady medium pressure.',
    controls: { flow: 0.18, load: 0.45, body: 0.55 },
    userExpectation: ['Faint, broken acrylic mark with visible canvas tooth.', 'Paint should feel direct and opaque where it lands, not watery or blooming.'],
    failureSigns: ['Smooth airbrush fade with no tooth.', 'Watercolor-like diffusion beyond the stroke.', 'PaintSource color treated as material behavior.'],
    requiredDebugViews: commonBlankViews,
  },
  {
    id: 'acrylic-blank-high-flow', title: 'Acrylic blank canvas — high flow opaque block-in', material: 'acrylic', stage: 'blank-deposit', surfaceState: 'blank',
    brush: 'Acrylic flat, high flow, high load, medium body', paintSourceDescription: 'Solid bright acrylic paint for coverage review.', strokePattern: 'straight', strokePatternDescription: 'Broad stroke across blank canvas with steady pressure.',
    controls: { flow: 0.9, load: 0.9, body: 0.5 },
    userExpectation: ['Bold opaque coverage appears quickly.', 'Canvas texture is mostly overpowered while edges retain slight brush character.'],
    failureSigns: ['Transparent marker-like stacking.', 'No visible difference from low-flow acrylic.', 'Color changes with brush texture instead of PaintSource.'],
    requiredDebugViews: commonBlankViews,
  },
  {
    id: 'acrylic-low-load-runs-dry', title: 'Acrylic low load runs dry', material: 'acrylic', stage: 'blank-deposit', surfaceState: 'blank',
    brush: 'Acrylic brush with low load and high initial transfer', paintSourceDescription: 'Solid acrylic color to reveal run-out over distance.', strokePattern: 's-curve', strokePatternDescription: 'Long S-curve with constant pressure and speed.',
    controls: { flow: 0.72, load: 0.18, body: 0.45 },
    userExpectation: ['Strong start quickly transitions into scratchy dry tail.', 'Dry tail reveals tooth and bristle breakup.'],
    failureSigns: ['Stroke remains equally wet from start to finish.', 'Run-out appears as simple alpha fade with no texture.'],
    requiredDebugViews: commonBlankViews,
  },
  {
    id: 'acrylic-high-load-long-stroke', title: 'Acrylic high load sustains a long stroke', material: 'acrylic', stage: 'blank-deposit', surfaceState: 'blank',
    brush: 'Loaded acrylic round, medium flow, high load', paintSourceDescription: 'Solid acrylic color for sustained deposit review.', strokePattern: 's-curve', strokePatternDescription: 'Long S-curve matching the low-load run-dry scenario.',
    controls: { flow: 0.45, load: 0.95, body: 0.5 },
    userExpectation: ['Coverage remains controlled and opaque over a longer distance.', 'Buildup increases gradually without sudden dry tail.'],
    failureSigns: ['Looks identical to low-load run-dry scenario.', 'Paint never consumes load or all dabs look cloned.'],
    requiredDebugViews: commonBlankViews,
  },
  {
    id: 'acrylic-high-body-height', title: 'Acrylic heavy body height holds shape', material: 'acrylic', stage: 'height-lighting', surfaceState: 'blank',
    brush: 'Heavy-body acrylic brush with high stiffness/body', paintSourceDescription: 'Solid acrylic color; height must not be faked by color alone.', strokePattern: 'pressure-ramp', strokePatternDescription: 'Pressure ramps from light to firm then back to light.',
    controls: { flow: 0.75, load: 0.85, body: 0.95 },
    userExpectation: ['Raised ridges/grooves appear under heavier pressure.', 'Acrylic relief holds a crisp, buildable shape.'],
    failureSigns: ['Body only darkens color without height/normal evidence.', 'Ridges look like oil smear instead of acrylic buildup.'],
    requiredDebugViews: heightViews,
  },
  {
    id: 'acrylic-over-wet-thin-blend', title: 'Acrylic over wet thin paint blends briefly', material: 'acrylic', stage: 'surface-interaction', surfaceState: 'wet-thin',
    brush: 'Fresh acrylic over thin wet acrylic film', paintSourceDescription: 'Contrasting solid color over existing wet thin paint.', strokePattern: 'crossing-stroke', strokePatternDescription: 'One stroke crosses an existing thin wet band.',
    controls: { blend: 0.45, pickup: 0.2, wetness: 0.75 },
    userExpectation: ['New acrylic blends somewhat at the crossing but stays more direct than oil.', 'Existing color does not travel far forward.'],
    failureSigns: ['Oil-like long creamy carry.', 'No local wet interaction at all.', 'Watercolor bloom around the crossing.'],
    requiredDebugViews: wetViews,
  },
  {
    id: 'acrylic-over-wet-thick-partial-smear', title: 'Acrylic over wet thick paint partially smears', material: 'acrylic', stage: 'surface-interaction', surfaceState: 'wet-thick',
    brush: 'Acrylic brush crossing fresh thick ridges', paintSourceDescription: 'Contrasting solid color to expose partial smear.', strokePattern: 'crossing-stroke', strokePatternDescription: 'Firm stroke crosses a raised wet acrylic ridge.',
    controls: { blend: 0.35, pickup: 0.28, body: 0.8, wetness: 0.7 },
    userExpectation: ['Fresh thick acrylic drags and smears locally, but less luxuriously than oil.', 'Some ridge structure survives or breaks roughly.'],
    failureSigns: ['Old ridge is totally untouched.', 'Everything melts into oil-like ribbons.', 'Height debug does not correspond to final color.'],
    requiredDebugViews: wetViews,
  },
  {
    id: 'acrylic-over-tacky-drag', title: 'Acrylic over tacky paint drags and breaks', material: 'acrylic', stage: 'drying-lifecycle', surfaceState: 'tacky',
    brush: 'Acrylic brush over partially set sticky acrylic', paintSourceDescription: 'Contrasting solid color over tacky underpaint.', strokePattern: 'scrub', strokePatternDescription: 'Short scrub pass through a tacky patch.',
    controls: { tackiness: 0.8, blend: 0.18, pickup: 0.12 },
    userExpectation: ['Tacky paint resists, creates rough streaks, and feels grippy.', 'New paint catches and breaks rather than smoothly mixing.'],
    failureSigns: ['Behaves like fully wet oil.', 'Behaves like fully dry clean layering.', 'No tackiness/dryness diagnostic state.'],
    requiredDebugViews: acrylicLifecycleViews,
  },
  {
    id: 'acrylic-over-dry-thin-layer', title: 'Acrylic over dry thin paint creates a clean layer', material: 'acrylic', stage: 'drying-lifecycle', surfaceState: 'dry-thin',
    brush: 'Acrylic brush over dry thin acrylic base', paintSourceDescription: 'Contrasting solid color to verify dry-layer stability.', strokePattern: 'crossing-stroke', strokePatternDescription: 'Clean stroke over a dry flat underlayer.',
    controls: { dryness: 1, blend: 0, pickup: 0 },
    userExpectation: ['New acrylic sits cleanly on top.', 'Dry underpaint does not smear or contaminate normal strokes.'],
    failureSigns: ['Dry paint picks up like oil.', 'Underlayer disappears or diffuses.', 'Layering looks transparent/marker-like.'],
    requiredDebugViews: ['color', 'coverage', 'dryness', 'surface-state', 'preview-final-diff'],
  },
  {
    id: 'acrylic-dry-brush-over-dry-thick', title: 'Acrylic dry brush catches dry thick ridges', material: 'acrylic', stage: 'surface-interaction', surfaceState: 'dry-thick',
    brush: 'Low-load dry acrylic brush skimming heavy dried ridges', paintSourceDescription: 'Light contrasting color to show ridge-top catching.', strokePattern: 'straight', strokePatternDescription: 'Light pressure stroke across dried ridges.',
    controls: { flow: 0.22, load: 0.16, pressure: 0.18, dryness: 1 },
    userExpectation: ['New paint catches ridge tops beautifully while troughs remain visible.', 'Existing dry thick paint does not physically smear.'],
    failureSigns: ['Dry ridges smear as if wet.', 'Paint fills every trough despite low load/light pressure.', 'No height map explaining the ridge catches.'],
    requiredDebugViews: ['color', 'coverage', 'height', 'normal', 'dryness', 'surface-state'],
  },
  {
    id: 'acrylic-wet-tacky-dry-lifecycle', title: 'Acrylic wet → tacky → dry lifecycle', material: 'acrylic', stage: 'drying-lifecycle', surfaceState: 'tacky',
    brush: 'Acrylic lifecycle strip with timed interaction probes', paintSourceDescription: 'Three solid colors mark wet, tacky, and dry probe strokes.', strokePattern: 'two-pass', strokePatternDescription: 'Base stroke, simulated wait checkpoints, then interaction strokes.',
    controls: { wetCheckpoint: 0, tackyCheckpoint: 0.5, dryCheckpoint: 1 },
    userExpectation: ['Wet, tacky, and dry acrylic read as distinct material states.', 'Workability decreases over time until clean dry layering wins.'],
    failureSigns: ['All checkpoints behave identically.', 'Acrylic remains oil-workable forever.', 'Dryness/tackiness debug views are absent.'],
    requiredDebugViews: acrylicLifecycleViews,
  },
  {
    id: 'oil-blank-low-flow', title: 'Oil blank canvas — low flow scumble', material: 'oil', stage: 'blank-deposit', surfaceState: 'blank',
    brush: 'Oil brush with low flow, medium body, low-to-medium load', paintSourceDescription: 'Solid oil color; material behavior should stay brush-driven.', strokePattern: 'straight', strokePatternDescription: 'Single slow stroke across blank canvas.',
    controls: { flow: 0.18, load: 0.45, body: 0.55 },
    userExpectation: ['Thin soft oil scumble with canvas texture visible.', 'Mark feels creamy, not chalky acrylic or watery bloom.'],
    failureSigns: ['No difference from acrylic low flow.', 'Autonomous watercolor spread.', 'Texture recolors the PaintSource.'],
    requiredDebugViews: commonBlankViews,
  },
  {
    id: 'oil-blank-high-flow', title: 'Oil blank canvas — high flow buttery deposit', material: 'oil', stage: 'blank-deposit', surfaceState: 'blank',
    brush: 'Loaded oil brush with high flow and high load', paintSourceDescription: 'Solid rich oil color.', strokePattern: 'straight', strokePatternDescription: 'Broad stroke with steady pressure.',
    controls: { flow: 0.9, load: 0.9, body: 0.7 },
    userExpectation: ['Rich buttery stroke deposits heavily with soft ridges.', 'Oil feels wet and workable immediately.'],
    failureSigns: ['Flat opaque acrylic block with no creaminess.', 'Simple alpha stamp with no material evidence.'],
    requiredDebugViews: commonBlankViews,
  },
  {
    id: 'oil-low-load-runs-dry', title: 'Oil low load runs dry into scumble', material: 'oil', stage: 'blank-deposit', surfaceState: 'blank',
    brush: 'Low-load oil brush with high initial transfer', paintSourceDescription: 'Solid oil color for run-out review.', strokePattern: 's-curve', strokePatternDescription: 'Long S-curve that should exhaust paint.',
    controls: { flow: 0.68, load: 0.16, body: 0.5 },
    userExpectation: ['Juicy start transitions into softer dry oil scumble.', 'Tail remains oily/creamy rather than chalky acrylic.'],
    failureSigns: ['Stroke never consumes load.', 'Tail is identical to acrylic dry brush.', 'Run-out is only uniform transparency.'],
    requiredDebugViews: commonBlankViews,
  },
  {
    id: 'oil-high-load-long-stroke', title: 'Oil high load sustains creamy stroke', material: 'oil', stage: 'blank-deposit', surfaceState: 'blank',
    brush: 'High-load oil brush, controlled flow', paintSourceDescription: 'Solid oil color for long creamy deposit.', strokePattern: 's-curve', strokePatternDescription: 'Long S-curve matching the low-load oil scenario.',
    controls: { flow: 0.45, load: 0.95, body: 0.65 },
    userExpectation: ['Stroke stays creamy and workable over distance.', 'Ridge/coverage gradually changes rather than abruptly ending.'],
    failureSigns: ['Indistinguishable from low-load oil.', 'Indistinguishable from acrylic high load.'],
    requiredDebugViews: commonBlankViews,
  },
  {
    id: 'oil-high-body-height', title: 'Oil high body height remains buttery', material: 'oil', stage: 'height-lighting', surfaceState: 'blank',
    brush: 'High-body oil brush with wet stiffness', paintSourceDescription: 'Solid oil color; height should explain lighting.', strokePattern: 'pressure-ramp', strokePatternDescription: 'Pressure ramp to reveal ridges and flattening.',
    controls: { flow: 0.75, load: 0.85, body: 0.95, wetness: 0.9 },
    userExpectation: ['Thick oil builds dimensional ridges that remain movable/buttery.', 'Pressure can push/flatten wet ridges somewhat.'],
    failureSigns: ['Height is just color darkening.', 'Acrylic-like crisp frozen ridges with no workability.'],
    requiredDebugViews: heightViews,
  },
  {
    id: 'oil-over-wet-thin-mix', title: 'Oil over wet thin paint mixes locally', material: 'oil', stage: 'surface-interaction', surfaceState: 'wet-thin',
    brush: 'Oil brush crossing thin wet oil underpaint', paintSourceDescription: 'Contrasting solid color to expose creamy mixing.', strokePattern: 'crossing-stroke', strokePatternDescription: 'Stroke crosses a thin wet band and continues forward.',
    controls: { blend: 0.78, pickup: 0.55, wetness: 0.9 },
    userExpectation: ['New and existing oil mix creamily at contact.', 'Some old color is carried forward in stroke direction.'],
    failureSigns: ['Only flat alpha compositing.', 'Watercolor bloom instead of directional mixing.', 'No pickup channel.'],
    requiredDebugViews: oilSurfaceViews,
  },
  {
    id: 'oil-over-wet-thick-smear', title: 'Oil over wet thick paint smears ridges', material: 'oil', stage: 'surface-interaction', surfaceState: 'wet-thick',
    brush: 'Oil brush through thick wet ridged paint', paintSourceDescription: 'Contrasting solid color crossing wet thick underpaint.', strokePattern: 'crossing-stroke', strokePatternDescription: 'Firm crossing stroke through raised wet ridge.',
    controls: { blend: 0.82, pickup: 0.68, body: 0.9, wetness: 0.95 },
    userExpectation: ['Wet thick oil pushes into ribbons, grooves, ridges, and directional smears.', 'Height and color both move under the brush.'],
    failureSigns: ['Only color blurs while height stays frozen.', 'Acrylic-like partial scratch instead of buttery smear.', 'Undirected radial diffusion.'],
    requiredDebugViews: oilSurfaceViews,
  },
  {
    id: 'oil-high-pickup-color-carry', title: 'Oil high pickup carries old color', material: 'oil', stage: 'surface-interaction', surfaceState: 'wet-thin',
    brush: 'High-pickup oil brush moving through wet colored bands', paintSourceDescription: 'New solid color over existing contrasting wet stripes.', strokePattern: 's-curve', strokePatternDescription: 'S-curve enters one color band then another.',
    controls: { pickup: 0.9, blend: 0.72, wetness: 0.9 },
    userExpectation: ['Old color enters the brush and travels forward as directional streaks.', 'Overwork can begin to muddy, but movement remains painterly.'],
    failureSigns: ['No color carry beyond contact point.', 'Pickup replaces PaintSource entirely with old color.', 'Random noisy contamination.'],
    requiredDebugViews: oilSurfaceViews,
  },
  {
    id: 'oil-dry-brush-through-wet-thick', title: 'Oil dry brush pulls wet thick paint', material: 'oil', stage: 'surface-interaction', surfaceState: 'wet-thick',
    brush: 'Low-load dry oil brush pulled through wet thick paint', paintSourceDescription: 'Minimal new solid color; existing wet paint should dominate movement.', strokePattern: 'straight', strokePatternDescription: 'Light-to-medium dry brush through wet ridges.',
    controls: { flow: 0.15, load: 0.08, pickup: 0.75, body: 0.85 },
    userExpectation: ['Dry brush drags and pulls existing wet oil into streaks.', 'Incoming PaintSource is weak but still defined separately from pickup.'],
    failureSigns: ['Dry brush only deposits new pixels and leaves wet paint untouched.', 'PaintSource semantics are changed to mean blender/pickup.'],
    requiredDebugViews: oilSurfaceViews,
  },
  {
    id: 'oil-blender-existing-paint', title: 'Oil blender moves existing paint', material: 'oil', stage: 'surface-interaction', surfaceState: 'wet-thick',
    brush: 'No-paint oil blender with strong pickup/smear', paintSourceDescription: 'Solid PaintSource intentionally disabled by blender setup; no new visible color should be added.', strokePattern: 'scrub', strokePatternDescription: 'Short scrub over existing wet oil patches.',
    controls: { load: 0, pickup: 0.85, smear: 0.85, blender: true },
    userExpectation: ['Existing paint is pushed and blended with little or no new color.', 'Brush feels like a material-aware blender, not a blur filter.'],
    failureSigns: ['Adds unexpected new color.', 'Gaussian blur with no directional material motion.', 'Height remains static while color smears.'],
    requiredDebugViews: oilSurfaceViews,
  },
  {
    id: 'oil-remains-workable', title: 'Oil remains workable after time passes', material: 'oil', stage: 'surface-interaction', surfaceState: 'wet-thin',
    brush: 'Oil revisit stroke after simulated wait', paintSourceDescription: 'Contrasting solid color probes old oil workability.', strokePattern: 'two-pass', strokePatternDescription: 'Base oil stroke, simulated wait, then crossing rework stroke.',
    controls: { workabilityAfterWait: 0.85, dryness: 0.05 },
    userExpectation: ['Oil remains reworkable by default after the wait checkpoint.', 'Revisit stroke can still mix/pick up existing oil.'],
    failureSigns: ['Oil dries into acrylic-like stable layer immediately.', 'No workability debug state.', 'Revisit behaves as simple overpaint.'],
    requiredDebugViews: oilSurfaceViews,
  },
  {
    id: 'oil-vs-acrylic-blank', title: 'Oil vs acrylic on blank canvas', material: 'comparison', stage: 'comparison', surfaceState: 'blank',
    brush: 'Matched oil and acrylic brushes with equivalent flow/load labels', paintSource: 'gradient', paintSourceDescription: 'Same PaintSource gradient enters both material families.', strokePattern: 'straight', strokePatternDescription: 'Side-by-side matched strokes on blank canvas.',
    controls: { flow: 0.7, load: 0.8, body: 0.6 },
    userExpectation: ['Oil side reads creamier and more workable.', 'Acrylic side reads more direct, opaque, and controlled.', 'PaintSource color/content remains shared across both sides.'],
    failureSigns: ['Both sides are visually identical.', 'Differences come only from different PaintSources.', 'One side uses watercolor-like spread.'],
    requiredDebugViews: comparisonBlankViews,
  },
  {
    id: 'oil-vs-acrylic-over-wet-thick', title: 'Oil vs acrylic over wet thick paint', material: 'comparison', stage: 'comparison', surfaceState: 'wet-thick',
    brush: 'Matched strokes crossing wet thick material patches', paintSource: 'gradient', paintSourceDescription: 'Same contrasting gradient enters oil and acrylic comparison lanes.', strokePattern: 'crossing-stroke', strokePatternDescription: 'Side-by-side crossing strokes through wet thick ridges.',
    controls: { blend: 0.7, pickup: 0.55, body: 0.85 },
    userExpectation: ['Oil smears/ribbons more and carries old color farther.', 'Acrylic partially smears while retaining a more resistant direct feel.'],
    failureSigns: ['Acrylic behaves as oil with a weaker knob only.', 'Oil fails to move wet height/color.', 'No side-by-side debug parity.'],
    requiredDebugViews: comparisonWetViews,
  },
  {
    id: 'oil-vs-acrylic-dry-brush-over-ridges', title: 'Oil vs acrylic dry brush over ridges', material: 'comparison', stage: 'comparison', surfaceState: 'ridged',
    brush: 'Low-load dry brush over ridged material surfaces', paintSource: 'solid', paintSourceDescription: 'Light solid color for ridge interaction comparison.', strokePattern: 'straight', strokePatternDescription: 'Light dry-brush stroke across ridged oil/acrylic lanes.',
    controls: { flow: 0.18, load: 0.12, pressure: 0.16 },
    userExpectation: ['Acrylic dry ridges catch new paint on tops without moving old paint.', 'Oil wet/workable ridges are pulled and contaminated more readily.'],
    failureSigns: ['Acrylic dry ridge smears like wet oil.', 'Oil does not carry/pull existing wet material.', 'Height debug does not explain ridge contact.'],
    requiredDebugViews: comparisonRidgeViews,
  },
  {
    id: 'boss-acrylic-gradient-over-dry-thick-textured', title: 'Boss fight — acrylic gradient over dry thick textured ridges', material: 'acrylic', stage: 'combined', surfaceState: 'dry-thick',
    brush: 'Textured low-load acrylic brush over dried heavy-body ridges', paintSource: 'gradient', paintSourceDescription: 'Shared linear PaintSource gradient; brush texture only gates contact/deposit.', strokePattern: 'straight', strokePatternDescription: 'Dry-brush stroke crosses a dried ridged acrylic base.',
    controls: { flow: 0.28, load: 0.18, body: 0.48, dryness: 1 },
    userExpectation: ['Gradient color appears only where dry-brush contact catches ridge tops.', 'Dried acrylic ridges remain stable; texture gates contact without recoloring the gradient.'],
    failureSigns: ['Dry acrylic ridge smears like oil.', 'Brush texture becomes a color source.', 'Height debug does not explain ridge-top catches.'],
    requiredDebugViews: bossViews,
  },
  {
    id: 'boss-oil-wet-thick-high-pickup-height', title: 'Boss fight — oil wet thick high pickup and height movement', material: 'oil', stage: 'combined', surfaceState: 'wet-thick',
    brush: 'High-pickup oil brush through wet thick ridges with image-pattern PaintSource', paintSource: 'image', paintSourceDescription: 'Small registered image-pattern PaintSource enters the oil route while old wet paint remains the pickup source.', strokePattern: 's-curve', strokePatternDescription: 'Loaded S-curve cuts through wet ridges and carries color/height forward.',
    controls: { flow: 0.5, load: 0.72, body: 0.82, pickup: 0.9, smear: 0.9 },
    userExpectation: ['Wet thick oil ribbons old color and height forward under the stroke.', 'Incoming image-pattern paint remains canonical source content, then mixes with picked-up material.'],
    failureSigns: ['Smear is a generic blur rather than directional pickup.', 'Height stays frozen while color moves.', 'Image pattern bypasses PaintSource semantics.'],
    requiredDebugViews: bossViews,
  },
  {
    id: 'boss-constrained-acrylic-oil-region-lock', title: 'Boss fight — constrained acrylic and oil region lock', material: 'comparison', stage: 'combined', surfaceState: 'blank',
    brush: 'Matched textured oil/acrylic brushes crossing a left-half mask', paintSource: 'image', paintSourceDescription: 'Registered image-pattern PaintSource is clipped by the same mask in both material families.', strokePattern: 'straight', strokePatternDescription: 'A stroke starts inside the allowed region and crosses into the locked region.',
    controls: { flow: 0.72, load: 0.78, body: 0.58, constraint: 'left-half-mask' },
    userExpectation: ['Visible pixels and material channels stop at the region boundary for both oil and acrylic.', 'Brush texture and image content remain visible only inside the allowed mask.'],
    failureSigns: ['Any material mass, height, or visible color escapes the mask.', 'Oil/acrylic silently fall back to classic RGBA to honor the mask.'],
    requiredDebugViews: bossViews,
  },
  {
    id: 'boss-oil-vs-acrylic-same-source-same-surface', title: 'Boss fight — oil vs acrylic same source, stroke, and surface', material: 'comparison', stage: 'combined', surfaceState: 'wet-thick',
    brush: 'Matched brushes over matched wet thick material surfaces', paintSource: 'pattern', paintSourceDescription: 'Same procedural checker PaintSource and stroke path for both families.', strokePattern: 'crossing-stroke', strokePatternDescription: 'Side-by-side crossing strokes through matched wet thick ridges.',
    controls: { flow: 0.48, load: 0.72, body: 0.76, pickup: 0.62 },
    userExpectation: ['Oil reads wetter, creamier, and more smearable under identical source and stroke inputs.', 'Acrylic resists more and retains more wet-thick structure.'],
    failureSigns: ['Family differences come from cheated colors or different strokes.', 'Both sides read as the same material.'],
    requiredDebugViews: bossViews,
  },
  {
    id: 'boss-undo-redo-material-interaction', title: 'Boss fight — undo/redo preserves material interaction state', material: 'oil', stage: 'combined', surfaceState: 'wet-thick',
    brush: 'Oil interaction stroke followed by undo, redo, and a future pickup probe', paintSourceDescription: 'Solid contrasting PaintSource verifies redo restores state for future material-aware strokes.', strokePattern: 'two-pass', strokePatternDescription: 'Build wet oil, smear it, undo/redo the smear, then run a future crossing probe.',
    controls: { pickup: 0.82, smear: 0.86, body: 0.8 },
    userExpectation: ['Undo removes both visible and material-channel changes.', 'Redo restores material state so future strokes pick up and smear exactly from the restored surface.'],
    failureSigns: ['Undo only changes RGBA while future pickup still sees stale material.', 'Redo restores pixels but not wetness/height/workability.'],
    requiredDebugViews: bossViews,
  },
  {
    id: 'boss-save-load-material-interaction', title: 'Boss fight — save/load preserves future material behavior', material: 'oil', stage: 'combined', surfaceState: 'wet-thick',
    brush: 'Oil wet material is exported, imported, and then reworked', paintSourceDescription: 'Solid contrasting PaintSource verifies imported material state affects the next stroke.', strokePattern: 'two-pass', strokePatternDescription: 'Build wet oil, export/import rich state, then run the same future pickup probe after reload.',
    controls: { pickup: 0.76, smear: 0.78, body: 0.78 },
    userExpectation: ['Rich save/load preserves sparse material channels needed for future pickup and smear.', 'Imported state remains production material state, not a baked-only screenshot.'],
    failureSigns: ['Reloaded document keeps pixels but loses pickup/workability/height.', 'Future stroke after reload behaves like blank canvas.'],
    requiredDebugViews: bossViews,
  },
]

export const LIVE_MATERIAL_SCENARIOS: readonly LiveMaterialScenario[] = seeds.map(buildScenario)

export const listLiveMaterialScenarios = (): readonly LiveMaterialScenarioMeta[] =>
  LIVE_MATERIAL_SCENARIOS.map(({ id, title, material, stage, surfaceState }) => ({
    id, title, material, stage, surfaceState,
  }))

export const getLiveMaterialScenario = (id: LiveMaterialScenarioId): LiveMaterialScenario | undefined =>
  LIVE_MATERIAL_SCENARIOS.find(scenario => scenario.id === id)
