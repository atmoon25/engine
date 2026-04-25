# Brush Authoring Guide

This guide covers the `BrushDefinition` shape — especially `material.params`,
which drives paint-family behaviour (wet-paint simulation for watercolor;
forward-compatible slots for acrylic / oil / smudge in later milestones).

For the runtime types, see `packages/core/src/types/brush.ts`. For the
visual reference of each parameter, open the **Visual Tests** tab in the
demo.

---

## Brush structure

```ts
type BrushDefinition = {
  id: string
  name: string
  family: 'sketch' | 'acrylic' | 'watercolor' | …
  description?: string
  stamp:     { size: number; opacity: number }
  path:      { spacing: {...}; smoothing: {...} }
  shape:     { kind: 'soft-circle' | 'circle' | 'rectangle' | 'ring' | 'custom'; … }
  dynamics?: { pressure: {...}; jitter?: {...}; curves?: [...] }
  texture?:  { kind, mapping, assetRef, scale, … }
  composite?:{ strokeOpacity?: number; blendMode?: … }
  material?: { family: 'watercolor' | …; params?: {...} }
}
```

`material.family` decides the paint policy. `material.params` is the
policy's parameter bag — forward-compatible; unknown keys are ignored so
old presets survive schema growth.

---

## Watercolor `material.params` reference

Every knob the wet-paint simulation reads. All numeric params are clamped
to `[0, 1]` at the param-resolver boundary unless otherwise noted.
Inheritance: runtime params = `{ ...layerParams, ...brushParams }` — brush
wins for every per-brush field, layer wins for paper identity.

| Param                | Range | Default | Scope | What it does |
|----------------------|-------|---------|-------|--------------|
| `flow`               | 0–1   | 0.7     | brush | Water volume per stamp. Seeds the `wetMap.r` channel (standing water). High → pooling, slower dry, wider bleed. |
| `wetness`            | 0–1   | 0.8     | brush | Paper moisture per stamp. Seeds the `wetMap.g` channel. Gates diffusion — below ~0.01 the diffuse pass skips. |
| `pigmentLoad`        | 0–1   | 0.6     | brush | Pigment mass per stamp. Multiplies K at deposit time. |
| `pigmentDensity`     | 0.2–3 | 1.0     | brush | K-M S multiplier. Scales stain strength / dilution tolerance. |
| `dilution`           | 0–1   | 0.3     | brush | Water-to-pigment at pickup. Applied as `Keff = K · (1 - dilution)`. |
| `bleed`              | 0–1   | 0.5     | brush | Advection velocity scale. How far pigment travels per tick in standing water. |
| `edgeDarkening`      | 0–1   | 0.6     | brush | Curtis boundary-layer deposit multiplier. Rims of drying strokes. |
| `dryingRate`         | 0–1   | 0.3     | brush | Evaporation per tick. Shorter/longer bleed window. |
| `backrunStrength`    | 0–1   | 0.4     | brush | Capillary push into drying areas. Produces blooms / cauliflowers. |
| `rewetting`          | 0–1   | 0.5     | brush | Wet brush lifts dry pigment from the RGBA8 substrate back into the sim. |
| `pickup`             | 0–1   | 0.2    | brush | Brush samples existing `pigmentA` under each stamp. Muddies on overpaint. |
| `depositRate`        | 0–1   | 0.6    | brush | Fraction of brush's pigment mass that transfers per stamp. |
| `paperGrainStrength` | 0–1   | 0.5    | brush | How strongly `paperHeight` modulates stamp alpha. Tooth in light washes. |
| `pigmentStaining`    | 0–1   | 0.4    | brush | Fraction of dried pigment that resists `rewetting`. High for phthalo, low for cobalt. |
| `pigmentKS`          | enum  | `custom-rgb` | brush | K/S preset id. See *Pigment presets* below. `custom-rgb` derives K/S from the stroke color. |
| `capillaryRadius`    | 0.5–4 | 1.5    | brush | Diffusion kernel radius in pixels. Feather width. |
| `paperTooth`         | 0–1   | 0      | brush | Peak-resistance vs trough-pooling bias on the paper height field used by the capillary pass. 0 = paper sampled flat. Higher = sharper peak/valley contrast → channelised, irregular flow. Distinct from `paperGrainStrength` (coverage modulation, not flow geometry). |
| `surfaceTension`     | 0–1   | 0      | brush | Wet-edge cohesion. Damps capillary velocity in proportion to the local Laplacian of wetness, smoothing high-curvature regions of the wet front. Counterweight to `paperTooth` — pair them to land between "perfect circle" and "incoherent fingering". |
| `granulation`        | 0–1   | 0      | brush | Pigment settling into paper troughs as water evaporates, on top of the front-deposition pass. Adds interior speckle/sediment. Distinct from `PigmentPreset.granulation` (per-pigment K/S character, untouched). |
| `absorbency`         | 0–1   | 0.5    | layer | Paper water capacity — hot-press (low) vs cold-press (medium) vs rough (high). |
| `paperId`            | asset ref | `cold-press-140` | layer | Which paper height-map to sample. |
| `paperScale`         | 0.5–4 | 1.0    | layer | Paper tile frequency multiplier. |
| `initialWetness`     | 0–1   | 0      | layer | Pre-wet the sheet before any stroke. |

### Scope notes

Layer-scoped fields (`paperId`, `paperScale`, `absorbency`, `initialWetness`)
are set on `MaterialRasterLayer.materialParams` when the layer is created.
They are **never** overridden by brush params — a single sheet has one
paper identity, even if ten different brushes paint into it.

Per-brush fields go on `BrushDefinition.material.params`.

### Phase 3 shape knobs (shipped)

`paperTooth`, `surfaceTension`, and `granulation` were forward-compat
placeholders for several milestones; their shader wirings landed in
Phase 3 (capillary pass for the first two, front-deposition pass for
the third). All three default to **0** so existing presets and the
five `Wet-Reference` parity swatches see no behavioural drift on
upgrade — opt in per-preset when you want the effect.

Authoring guidance:

- **`paperTooth` is the asymmetry source.** It sharpens the
  paper-height profile sampled by the capillary pass, which steepens
  the gradient driving flow into troughs. Without it the wet front
  has no symmetry-breaking signal and reads as a circle regardless of
  bleed/capillary tuning.
- **`surfaceTension` is its counterweight.** A `paperTooth > 0` brush
  with `surfaceTension = 0` produces wild fingers; raising
  surfaceTension restores coherence. Tune them together — Round
  ships at `(0.45, 0.55)` as a sane starting point.
- **`granulation` is independent.** It deposits extra pigment in
  paper valleys during the drying window. Visually orthogonal to the
  silhouette knobs — works fine without paperTooth/surfaceTension and
  composites cleanly with `pigmentKS` presets that carry their own
  granulation character.

---

## Pigment presets

Selected by `material.params.pigmentKS`. See
`packages/core/src/materials/pigment-presets.ts` for the full K/S table.

| ID                | Character                                             |
|-------------------|-------------------------------------------------------|
| `custom-rgb`      | K/S back-solved from the stroke color. Default.       |
| `generic`         | Neutral test pigment.                                 |
| `ultramarine`     | Violet-blue, strong granulator, moderate staining.    |
| `burnt-sienna`    | Earth red-brown, low granulation, low staining.       |
| `phthalo-blue`    | Cyan-blue, HIGH staining, fine.                       |
| `cadmium-red`     | Opaque scarlet, moderate staining, no granulation.    |
| `hansa-yellow`    | Transparent yellow, low staining, smooth.             |
| `ivory-black`     | High-K neutral, moderate staining.                    |
| `titanium-white`  | Opaque, high S. Use sparingly — K-M will lighten.     |

`custom-rgb` is the right default for preset authoring unless you
specifically want the character of a real pigment. Hardcoding a
specific preset overrides the UI color picker for that brush.

---

## Recipe: how each preset dials in

The five shipping watercolor presets in
`apps/demo/src/brushes/families.ts` illustrate common starting points:

- **Round** — balanced defaults. Good general-purpose wet brush.
- **Flat** — wider + slightly angled, raised `depositRate` and `pickup`
  so it picks up substrate and lays down mass aggressively (mimics a
  flat brush dragging across paper).
- **Wash** — large stamp, high flow, low pigment density, slow drying.
  Good for gradients and large washes.
- **Detail** — small stamp, low water (`flow 0.4`, `wetness 0.55`),
  high pigment density. Stays put, dries fast — for sharp accents.
- **Bloom** — maximum `backrunStrength` + slow drying. Tuned to
  produce cauliflowers; the `Wet-Reference › soft bloom` swatch uses
  this character.

When authoring a new preset, pick the nearest shipping preset and
adjust 2–4 params rather than starting from all defaults — the params
interact, and one-at-a-time authoring tends to produce muddy results.

---

## Visual validation

The visual-tests panel (`apps/demo/src/ui/visual-tests-panel.ts`)
sweeps each param across its range in isolation. If you change a
preset, open the `Wet-Pigment`, `Wet-Paper`, `Wet-Drying`,
`Wet-Layering`, `Wet-Interactions`, and `Wet-Reference` sections and
eyeball that:

1. The sweeps still transition smoothly across their range.
2. The five `Wet-Reference` parity swatches still match
   `docs/watercolor-parity.md`.

Capture deterministic screenshots with `pnpm capture:visual-tests`
(defaults to first preset; `ALL_PRESETS=1` for all nine). Diff with
`odiff` once visual-diff infrastructure lands.
