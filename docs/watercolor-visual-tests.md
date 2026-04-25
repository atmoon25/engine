# Watercolor Visual Tests — Expected Behavior

Each row in `apps/demo/src/ui/visual-tests-panel.ts` isolates one watercolor
setting and sweeps it across 5 tiles. The capture script renders every row
for every brush preset; the expected behavior below is for the
`preset-watercolor-round` capture (the canonical watercolor preset).

Row filenames live in `screenshots/visual-tests/preset-watercolor-round/` and
are prefixed by their sequence number. The section names also appear in-panel
as DOM labels above each row of tiles.

## Watercolor K-M (Kubelka–Munk optics)

### `single-pigment`
Proves K-M pigment mixing beats alpha blending.
- `yellow`, `blue`, `red` — three clean single-color strokes.
- `yellow+blue (alpha ref)` — same two strokes on the *paint_raster* layer;
  classic SRC_ALPHA blending. Expected: muddy dark blue.
- `yellow+blue (K-M)` — same two strokes on the *material_raster* layer.
  Expected: **dark green**. The K contributions from yellow (K_b high,
  K_r/g low) and blue (K_r high, K_b low) average to high K_r+K_b with
  moderate K_g, whose K-M reflectance is greenish.

### `mix-pairs`
Tests three-way K-M combinations at moderate saturation.
- `Y+B → green` — dark green.
- `Y+R → orange` — warm orange. Custom-RGB back-solve of saturated primaries
  collapses; test uses mid-saturation colors (0.85 / 0.78 max) to stay in the
  K-M transition regime.
- `B+R → violet` — muted purple/violet. Similar saturation choice.
- `Y+B+R (muddy)` — neutral brown-black. All three primaries' K summed.
- `Y+B alpha ref` — contrast: paint_raster alpha-blend of the same two
  strokes. Reads as dark blue, NOT green.

### `pigment-presets`
Each tile uses a calibrated pigment preset (distinct K,S triplets from
`packages/core/src/materials/pigment-presets.ts`). Expected: five distinct
rich hues — ultramarine saturated blue, burnt-sienna warm brown, phthalo-blue
deep staining blue, hansa-yellow rich yellow, cadmium-red vivid red.

## Wet-Pigment (per-stroke pigment params)

### `pigment load` (0.10 → 1.00)
How much pigment per stamp. Monotonic darkening from very light wash at 0.10
to saturated deposit at 1.00.

### `pigment density` (0.30 → 2.00)
K scaled quadratically — same pigment mass absorbs more light per thickness
at higher density. Monotonic darkening: 0.30 almost transparent wash,
2.00 deep saturated paint.

### `flow` (0.15 → 1.00)
Water volume per stamp. Higher flow = more mass deposited. Monotonic from
thin dry-brush at 0.15 to full saturated coverage at 1.00.

### `dilution` (0.00 → 1.00)
Water:pigment ratio on the brush. Scales K by `(1 - dilution)` — at 0
full-strength paint, at 1 pure water (zero pigment). Monotonic lightening
to effectively-invisible at 1.0.

### `deposit rate` (0.10 → 1.00)
Fraction of brush pigment transferred per stamp. Scales pigmentLoad
downstream. Expected: 0.10 = dry-brush (sparse pale stroke), 1.00 = full
coverage. Monotonic darkening.

## Wet-Paper (paper interaction)

### `paper id`
Five paper textures: `no paper` (uniform solid), `synthetic` (near-uniform
faint noise), `hot-press` (fine subtle grain), `cold-press` (medium chunky
grain), `rough-300` (strong coarse grain). Each should show a visibly
different texture pattern inside the stroke.

### `grain strength` (0.00 → 1.00)
How much the paper's height field modulates coverage + final alpha. 0.00
clean uniform stroke; 1.00 strongly grained with paper valleys visible as
lighter patches.

### `paper scale` (0.50 → 4.00)
Paper-texture tile frequency. Low scale = chunky coarse grain; high scale =
fine tight grain. Grain pattern size varies, not intensity.

## Wet-Drying (drying dynamics over time)

### `spread over time` (0, 8, 24, 60, 120 ticks)
Same stroke captured at increasing simulation tick counts. Tile 1 is the
just-deposited silhouette; later tiles show pigment spreading via diffusion
+ capillary and water evaporating via the decay pass. By tile 5 the pigment
is diluted and paper shows through.

### `drying rate` (1.0 → 0.02)
Fixed tick budget, varying how fast wetness decays per tick. Fast drying
(1.0) = stroke stays sharp; slow drying (0.02) = wetness persists for all
60 ticks so the stroke spreads heavily. Isolates the drying knob from the
time-series view.

### `wetness` (0.10 → 1.00)
Seeds the G channel of wetMap (paper moisture). Low wetness = diffusion
gate blocks most spread regardless of drying; high wetness = full spread
window. Distinct from `flow`, which seeds the R channel (standing water).

### `capillary radius` (0.5 → 5.0)
Diffusion kernel sample offset in texels. Small radius = tight fine-grained
spread; large radius = broad blurry spread that dilutes the stroke faster.
Isolated from `bleed` which controls mix rate per iteration.

## Wet-Flow (capillary + advection + backruns)

### `capillary × paper`
Same wet stroke, 60 ticks, paper swept no-paper → synthetic → hot-press →
cold-press → rough-300. Expected: no-paper keeps the stroke compact
(diffusion only); rough-300 shows dramatic grain-following flow where
pigment has migrated into paper valleys. The Fresco-on-Arches look.

### `backrun strength` (0.00 → 1.00)
Same stroke, 70 ticks, backrun swept. Higher values pull pigment inward
from the drying edge toward the still-wet centre, producing the cauliflower
bloom signature. Subtle but progressive concentration.

## Wet-Layering (K-M over dry substrate)

### `wet-on-dry glaze`
Five staged comparisons. Tiles 3 and 4 both show Y+B green via K-M
(glaze vs. wet-on-wet); tile 5 shows the alpha-blend muddy-blue baseline.
- `Y only` — baked yellow alone.
- `B only` — blue alone at matching load.
- `Y dry + B glaze` — yellow baked to dry substrate, then wet blue on
  top. K-M compositor reads yellow as substrate and mixes blue through
  it → **green glaze**.
- `Y+B wet-on-wet` — both strokes wet at once, K accumulates in pigmentA
  → green (formed differently).
- `Y+B alpha ref` — paint_raster alpha blend of same two strokes →
  muddy blue. Proves tiles 3–4 are doing real K-M work.

### `three-way K-M`
Rigorous multi-pigment K-M verification.
- `Y only` — clean yellow baseline.
- `Y+B (green)` — K-M green as in `single-pigment`.
- `Y+B+R (tertiary)` — three primaries mixed. Dark muted tertiary hue.
- `Y+B+W (light green)` — adding white (high S, low K) should LIGHTEN the
  mix — titanium white's scattering dominates. Expected: pale green, NOT
  grey. Opposite of alpha-blend toward white.
- `R+R+R (deepening)` — same pigment stacked three times. K accumulates,
  mass accumulates. Expected: deeper red than single stroke, NOT washed
  out or changed in hue.

## Wet-Interactions (brush awareness)

### `pickup` (0.00 → 1.00)
Two strokes per tile: yellow underlay, blue on top. Second stroke samples
pigmentA under each stamp and blends its effective K toward the sampled
value by `pickup · (1 - staining)`. Expected: 0.00 = blue stays blue;
1.00 = blue completely absorbs yellow and effectively deposits yellow
pigment instead.

### `staining` (0.00 → 1.00)
Same two strokes, pickup fixed at 0.9. Staining resists pickup.
Expected: 0.00 = cobalt-like, second stroke fully picks up first;
1.00 = phthalo-like, second stroke slides over without absorbing.

### `rewetting` (0.00 → 1.00)
First stroke bakes into dry substrate (`bakeBetweenColors`), then second
stroke with rewetting enabled samples the RGBA8 and lifts pigment back
into its wet deposit. Expected: 0.00 = wet brush ignores dry pigment;
1.00 = wet brush lifts the dry base's color into its own, muddying the
overlay.

## Wet-Debug (sim-internal diagnostics)

The Wet-Debug rows don't sweep a parameter — each tile bakes a false-
color view of one wet-sim internal channel in place of the K-M composite.
They exist so the specific regressions the watercolor polish plan is
chasing (center-pooling, weak rim, phantom boundary) have a capturable
signal, not a subjective judgement call.

### `center-pooling diagnostic`
Same wet stroke rendered five times at the same tick count, swapping
what gets baked at the end:
- `normal (K-M)` — the production K-M output for context.
- `wetness map` — wetMap.g painted as a magenta ramp.
- `pigment mass` — pigmentA.a painted as a white ramp.
- `mask-mismatch` — red where wet without pigment, green where pigment
  without wet. Should be near-black on a healthy run.
- `velocity` — velocity-field direction + magnitude as a false-color
  image. Arrows pointing outward at the stroke edge prove the outward
  water-spread term is carrying pigment, not just backrun pulling it in.

### `edge-darkening diagnostic`
Drying stroke with `edgeDarkening=1.0` viewed through four channels
plus the normal K-M output. The `edge factor` tile is the evaporate
shader's live edge calculation; the `pigment mass` tile is the
front-deposition pass output. These two bands should align with the
visible silhouette in the `normal (K-M)` tile — Phase 3 of the polish
plan was about making them align.

### `phantom boundary diagnostic`
Late-dry stroke captured at increasing tick counts. The mask-mismatch
overlay should stay almost black across `@10t / @25t / @45t`; a
growing red band means the wet front has decoupled from the visible
silhouette and Phase 2 unification is broken.

## Wet-Edge

### `edge darkening` (0.00 → 1.00)
Post-stroke pass amplifies K at the silhouette's transition band. Should
show a progressively darker rim. Currently subtle — Phase 3+ work on
wetness-gradient capillary will produce more pronounced rims.

### `edge × paper`
Matrix of (edge 0 / edge 0.5 / edge 1.0) × (no-paper / paper). Shows each
effect independently and how they compose.

---

## Deferred to Phase 3

These three were previously declared in `WatercolorParams` as forward-compat
placeholders but never wired to any shader. They have been **removed** from
the schema (and from the settings panel) until their shader wirings land;
test coverage will be added then.

- `granulation` — pigment settling into paper troughs during drying.
  (Not to be confused with `PigmentPreset.granulation`, which is a
  distinct, implemented pigment-character property.)
- `paperTooth` — paper resistance to wet stamps at peaks
- `surfaceTension` — water-edge cohesion at stroke boundaries

## Tricky cases the tests DO cover

- **K-M beats alpha blending** — `single-pigment` last two tiles directly compare.
- **Three-way primary mixing** — `three-way K-M` tile 3.
- **White lightens, doesn't desaturate** — `three-way K-M` tile 4.
- **Stacking same pigment deepens** — `three-way K-M` tile 5.
- **Wet-on-dry glazing** — `wet-on-dry glaze` row.
- **Staining resists lift** — `rewetting` + `staining` rows.
- **Pickup muddies** — `pickup` row.
- **Capillary flow along paper grain** — `capillary × paper` row.
- **Drying time-series** — `spread over time` row.

## What still looks wrong

- `B+R → violet` in `mix-pairs` — requires the mid-saturation primaries
  chosen in the row; at fully-saturated primaries it collapses to grey
  (single-constant K-M limitation).

## Capture runtime

`pnpm capture:visual-tests` renders the full grid for one preset
(default) or all nine (`ALL_PRESETS=1`). The wait-for-`ok=N` timeout
was raised from 30s to 600s so the script survives heavy wet-sim
rows on slow GL backends (swiftshader in CI / sandboxes). On a real
GPU the single-preset run still lands well under 60s; on
swiftshader it can take 6+ minutes because every tick is 5+
full-screen shader passes.

## What changed in the watercolor polish pass

Branch `claude/watercolor-simulation-audit-mUouF` replaced three
behaviours that were producing the "phantom boundary" and "weak rim"
regressions the plan audit surfaced. Downstream tiles now read:

- `edge darkening` — the rim is stronger than before at the same
  slider value. A Phase 3 front-coupled deposition pass now
  accumulates actual pigment mass at the receding wet front, so the
  rim darkening tracks the visible silhouette instead of coming from
  a drying-rate bias in the evaporate shader. Two new brush params
  shape the rim alongside the headline `edgeDarkening` slider:
  - `rimIntensity` (default 1.0) scales the per-pass mass-boost
    ceiling inside `wet-edge-deposit.frag`. 1.0 = +10% mass at the
    peak texel per tick; raise for stronger rims, lower for subtler
    ones. Acts as the "ceiling" knob; `edgeDarkening` is the
    "intensity" knob.
  - `rimWidth` (default 0.18) sets the upper smoothstep bound on the
    wetness-gradient magnitude. Narrow (~0.08) gives a crisp rim that
    only fires at sharp drying fronts; wide (~0.35) gives a soft halo
    over a broader transition.
- `backrun strength` — the centre-pooling tendency that common
  presets used to exhibit has eased up. Phase 4 added an outward
  water-spread term that shares transport budget with backrun, so at
  peak bloom the perceived cauliflower is similar but quieter
  interior pooling.
- `spread over time` / `drying rate` — wet front is continuous, not
  binary. Phase 2 replaced the `step(0.005, mass)` seed and the
  `wetness < 0.01` / `< 0.005` hard cutoffs in diffuse / capillary
  with a shared smoothstep gate. The drying transition no longer
  produces a visible phantom boundary where the wet map freezes but
  mass has moved on.
- New `Wet-Debug` rows — false-color views of wetMap, velocity,
  pigmentA mass, the evaporate edge factor, and a wet-vs-mass mask
  mismatch overlay. These are the acceptance signals for the polish
  pass; regressions in the structural checks show up here long
  before the K-M swatches read wrong.
