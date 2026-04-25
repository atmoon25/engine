# Watercolor Parity Swatches

This doc describes the five canonical Fresco-parity swatches in the
`Wet-Reference › parity swatches` row of the visual tests panel. Each
swatch isolates one signature of real watercolor behaviour. If any of
these regress, watercolor authenticity is broken regardless of what
per-row numeric diffs say — these are the acceptance tests.

Swatches are rendered via `apps/demo/src/ui/visual-tests-panel.ts` at
50 px stamp size, straight-line strokes. Capture them by running:

```
pnpm demo
# In browser: open Visual Tests tab, view the Wet-Reference row.
```

Or via deterministic screenshot capture:

```
pnpm capture:visual-tests   # first preset only (default)
ALL_PRESETS=1 pnpm capture:visual-tests   # all 9 presets
```

Swatches reference Curtis et al. "Computer-Generated Watercolor"
(SIGGRAPH 1997) figures 7, 9, 10, and 12 for the target appearance.

---

## 1. Granulating wash

**What it shows**: heavy pigment settling into paper troughs, producing
the speckled / sedimenting look that rough paper + granulating pigments
(ultramarine, cerulean, earth pigments) produce in real watercolor.

**Params**:
- `pigmentKS: 'ultramarine'` (pigment preset carries its own granulation character)
- `pigmentLoad: 0.7`, `pigmentDensity: 1.3`
- `paperId: 'rough-300'`, `paperScale: 2.5`
- `paperGrainStrength: 0.95`
- `edgeDarkening: 0.35`
- `tickCount: 25` (let evaporation amplify the paper bias)

**Expected appearance**: a blue-violet stroke body with clearly
non-uniform interior — darker flecks where paper troughs caught pigment,
lighter spots on peaks. Stroke edges have mild darkening from the
Curtis boundary layer, but the dominant read is "grainy", not "sharp".

**Regression signals**:
- Flat / uniform interior → paper height not modulating stamp alpha.
- No darker speckles → ultramarine's preset-level granulation not being
  applied at evaporation-settle time.
- Washy and pale → ultramarine K/S preset broken (fallback to custom-rgb).

**Reference**: Curtis 1997 fig. 9 (granulation).

---

## 2. Soft bloom

**What it shows**: the classic watercolor "cauliflower" — water pushed
back into a drying pigment area by the capillary-flow pass, carrying
pigment outward into a scalloped bloom.

**Params**:
- Two overlapping strokes in one wet session:
  1. Burnt-umber pigment at `pigmentLoad: 0.5`, full flow, full wetness.
  2. Near-white water stroke to introduce fresh water into the drying
     tail.
- `backrunStrength: 1.0`, `capillaryRadius: 2.8`, `bleed: 0.9`
- `dryingRate: 0.08` (slow, so the capillary pass has time to develop)
- `tickCount: 60`

**Expected appearance**: the pigment stroke is surrounded by a ragged,
blotchy edge where the water pushed pigment outward. You should see
fuzzy outer "fingers" of colour beyond the original stamp path, and a
slightly lighter interior where water diluted the mass.

**Regression signals**:
- Stroke stays pencil-sharp → capillary program not running, no
  wetness gradient building up.
- Outer fingers collapsed to a flat ring → `backrunStrength` not wired
  into `wet-capillary.frag`.

**Reference**: Curtis 1997 fig. 12 (backrun).

---

## 3. Hard-edge wet-on-dry

**What it shows**: detail work painted on top of a dried wash. Clean,
knife-sharp stroke silhouette, no bleed. Fresco artists do this with a
low-wetness brush on a fully dry underlayer.

**Params**:
- Pale lilac stroke baked first (substrate).
- Dark indigo stroke on top: `flow: 0.4`, `wetness: 0.35`,
  `bleed: 0.2`, `capillaryRadius: 0.6`, `dryingRate: 0.8`.
- `edgeDarkening: 0.75` so the edge reads crisp.
- `paperGrainStrength: 0.1` (tooth doesn't dominate the proof).
- `bakeBetweenColors: true`.

**Expected appearance**: a pale lilac rectangle filling the tile, with
a sharp dark-indigo stroke across it — hard edges, no feathering or
bleed into the substrate, mild edge-darkening rim at the stroke
silhouette. The underlayer shows through only where the top stroke
thins out.

**Regression signals**:
- Indigo bleeds into lilac → low-wetness wet-sim not clamping diffusion.
- Underlayer disappears → bake step composited badly; check
  `bakeDryWetLayer` uses `blitFramebuffer` for pure copy.
- Pencil-sharp but missing rim → `edgeDarkening` pass skipped.

**Reference**: Curtis 1997 fig. 7 (edge-darkening demonstration).

---

## 4. Glazed layer

**What it shows**: the single strongest tell that Kubelka–Munk is
running. Yellow is baked into the layer. A thin blue glaze is
painted over it. K-M multiplies through the substrate and the result
reads **green** — the physical mixing behaviour of real pigment.

If you did the same thing with alpha blending, you'd get a muddy
blue-brown: the blue paints over the yellow, not through it.

**Params**:
- Hansa-yellow-tone stroke baked first.
- Ultramarine-tone stroke over it at `pigmentLoad: 0.45`,
  `pigmentDensity: 1.1`.
- `pickup: 0`, `rewetting: 0` (so the green comes purely from K-M
  substrate, not from the wet brush lifting yellow into itself).
- `paperGrainStrength: 0`, `edgeDarkening: 0` (noise off).

**Expected appearance**: a strong green stroke across a yellow
underlayer. The green is clearly closer to spectral green than to
teal or olive — the yellow's reflectance spectrum modulates the blue
pigment's transmittance.

**Regression signals**:
- Muddy blue-grey → K-M compositor reverted to alpha blend.
- Flat yellow where the glaze went → glaze's K too low / pickup
  mistakenly on.
- Dull olive → K/S ratio wrong in `kubelka-munk.ts` back-solve.

**Reference**: Curtis 1997 §4.2 (K-M compositor), fig. 10 (glazing).

---

## 5. Lift-off

**What it shows**: a wet brush dragging already-dried pigment back into
the wet simulation. Non-staining pigments (cobalt, burnt sienna) lift
easily; staining pigments (phthalo) don't. This swatch demonstrates the
easy case — the hard case is covered by `Wet-Interactions › staining`.

**Params**:
- Burnt-sienna-tone stroke baked first.
- Very pale, very wet second stroke on top: `flow: 0.9`,
  `wetness: 1.0`, `pigmentLoad: 0.15`, `pickup: 0.85`,
  `rewetting: 1.0`, `pigmentStaining: 0`, `depositRate: 0.2`.
- `bakeBetweenColors: true`.

**Expected appearance**: the burnt-sienna stroke is visibly softened
and lightened where the second stroke passed over it — the wet brush
lifted pigment from the dried substrate and redistributed it into the
wet simulation. Unswept portions of the first stroke stay at full
saturation.

**Regression signals**:
- First stroke stays dark everywhere → `rewetting` not wired into
  `wet-deposit.frag`'s substrate sample.
- First stroke disappears entirely → `pickup` grabbing too aggressively,
  or low `depositRate` not throttling re-deposit.
- Pale stroke deposits as solid blue-grey over burnt sienna →
  `pigmentLoad` too high or K-M compositor ignoring substrate.

**Reference**: Curtis 1997 §3.4 (pigment pickup / deposition model).

---

## Boundary alignment (Phase 2+ acceptance)

Independent of the five canonical swatches, every wet stroke must also
pass two structural checks introduced by the watercolor polish pass
(branch `claude/watercolor-simulation-audit-mUouF`). If either check
regresses, the sim has slipped back toward the phantom-boundary state
the unification work was designed to fix.

### Wet mask / pigment mass coherence

**What it shows**: the wetMap envelope (green channel of `wetMap`) must
track the visible K-M silhouette over the drying window. A wet cell
with no pigment mass is a "phantom wet" pixel — transport still fires
there, but nothing deposits, which produces drifting boundaries that
confuse downstream mask-based tools.

**How to verify**: use the `Wet-Debug › phantom boundary diagnostic`
row in the visual-tests panel. The three `mask-mismatch` tiles (at 10,
25, 45 ticks) should be almost black. Red pixels = wet without mass;
those should be ≤1 texel wide on a healthy run.

**Regression signal**: visible red band growing over time → the wet
front has decoupled from the pigment silhouette. Check:
- Seed shader uses a `smoothstep` ramp, not `step(0.005, pig.a)`.
- Diffuse shader gates on a wet-gate smoothstep, not a hard
  `wetness < 0.01` cutoff.
- Capillary shader gates its source terms by the same wet-gate.

### Edge-darkening rim placement

**What it shows**: the rim darkening produced by `edgeDarkening`
should land on the visible pigment silhouette, not on an offset band.
Previous versions drove the rim through evaporate-shader drying bias,
which made the rim track the wetMap gradient — visibly offset from
the K-M silhouette.

**How to verify**: use `Wet-Debug › edge-darkening diagnostic`. The
`edge factor` tile (red channel overlay) should light up in the same
band the `pigment mass` tile shows as the silhouette's outer edge,
not one step inward.

**Regression signal**: edge-factor band sits one or two texels inside
the mass band → the front-deposition pass (`wet-edge-deposit.frag`)
isn't running, or the evaporate shader's edge coefficient has crept
back above 0.6.

## Determinism

All five swatches are stable under `?deterministic=1`. Tick counts are
fixed, sim-shader seeds are derived from `(stampIndex, strokeId,
brushId)` (no `Math.random()` in wet shaders), and the scheduler feeds a
fixed 16 ms dt. Byte-identical RGBA8 output across Chromium runs is the
acceptance bar.

## Known limitations

- B+R → violet (in `Watercolor K-M › mix-pairs`) requires mid-saturation
  primaries because the single-constant K-M back-solve at pure-primary
  saturation pushes mixed K past R∞. The Wet-Reference swatches avoid
  this by using muted primaries where the math stays in-regime.
- `granulation`, `paperTooth`, and `surfaceTension` shipped in Phase 3
  with shader wirings in the capillary and front-deposition passes.
  All three default to 0 so the parity swatches keep their original
  tuning; presets opt in per-brush. The granulating-wash swatch still
  relies on ultramarine's preset-level granulation character plus
  `paperGrainStrength` — the new `granulation` knob layers on top.
- Low-tier devices bypass the wet sim entirely — watercolor brushes
  fall back to classic stamps. These swatches are only meaningful on
  `medium` / `high` tiers.
