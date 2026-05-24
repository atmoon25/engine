# Phase 2 — Crayon Vertical Slice Implementation Spec

## Overview

Prove the full starter-brush-quality loop on one brush: Crayon. This spec
describes every change needed to go from the current state (a crayon preset
using `grain` texture + `rolling` mapping) to a production-quality brush
with a proper QA board, reference image, and eval intent.

## Current State Audit

### What exists today

1. **Preset** (`packages/core/src/brush/presets.ts` lines 56-79):
   `crayonPreset` with `id: 'preset-crayon'`, `family: 'sketch'`.
   Uses `texture: { kind: 'grain', mapping: 'rolling', scale: 1.6 }`.
   Stamp size 22, opacity 0.55, soft-circle hardness 0.45.
   Dynamics: pressure sizeInfluence 0.2, opacityInfluence 0.35;
   jitter position 0.7, size 0.12, opacity 0.15.

2. **Texture kind** (`packages/core/src/types/brush.ts` line 40):
   `'crayon'` is already defined in the `BrushTextureKind` union.

3. **Texture sampler** (`packages/core/src/engine/operations/brush-coverage-assets.ts`
   lines 463-473): The `sampleProceduralTextureAlpha` function has a
   `case 'crayon'` branch producing directional streaks along U:
   ```
   const streaks = 0.5 + 0.5 * Math.cos(u * Math.PI * 6)
   const grain = valueNoise2(u * 3, v * 18)
   return clamp01(0.3 + 0.7 * streaks * (0.65 + 0.35 * grain))
   ```
   This is the correct wax-streak feel — it just needs the preset to USE it.

4. **UI families** (`apps/demo/src/brushes/families.ts` line 620):
   The Sketch group currently only lists `[pencilPreset, markerPreset]`.
   Crayon is NOT included in the demo brush families.

5. **Eval system**: The eval intent registry, scenario renderer, render
   harness, and CLI screenshot script all exist and are proven by the
   watercolor and other-families intents.

### Key problem

The crayon preset's texture is `kind: 'grain'` with `mapping: 'rolling'`.
The dedicated `'crayon'` texture kind exists in the sampler but is unused.
The rolling mapping is also unused by the preset; the correct mapping for
crayon streaks is either `'per-stroke'` or `'per-stamp'` so the directional
U-axis streaks align with the stroke direction.

## Changes Required

### 1. Fix the crayon preset (`packages/core/src/brush/presets.ts`)

Replace the texture block:

```typescript
// Current:
texture: {
  kind: 'grain',
  mapping: 'rolling',
  scale: 1.6,
},

// Target:
texture: {
  kind: 'crayon',
  mapping: 'per-stroke',
  scale: 1.2,
},
```

**Rationale:**
- `kind: 'crayon'` activates the directional cos-streak sampler that creates
  wax-streak striation along the U axis.
- `mapping: 'per-stroke'` ensures the U axis follows the stroke tangent
  direction, so streaks naturally align with the stroke path. Each stroke
  gets its own continuous streak phase that resets on `beginStroke`.
- `scale: 1.2` (slightly tighter than the prior `1.6`) — the crayon sampler
  has 6 cos periods per unit U at the current scale; at scale 1.2 the
  streak frequency will be ~7.2 cycles per texture unit, which is in the
  right range for a visible but not overly dense wax texture at stamp size 22.

**Consider tuning scale during iteration.** Starting values:
- scale 0.8 → ~4.8 streak cycles per unit = chunky, bold streaks
- scale 1.6 → ~9.6 cycles = fine, hair-like streaks
- scale 1.2 → ~7.2 cycles = moderate (recommended start)

**Dynamics tuning (suggested start):**
The current jitter.position of 0.7 is reasonable for a crayon's irregular
edge. Keep it. Consider bumping jitter.size from 0.12 to 0.18 so the stamp
size varies more noticeably under pressure, enhancing the "smooshing the
wax harder" feel. Keep opacity jitter at 0.15.

### 2. Add crayon to Sketch family (`apps/demo/src/brushes/families.ts`)

**Change line 620** from:
```typescript
presets: [pencilPreset, markerPreset],
```
to:
```typescript
presets: [pencilPreset, markerPreset, crayonPreset],
```

Also add the import at the top of the file:
```typescript
import {
  type BrushDefinition,
  crayonPreset,     // <-- add this
  eraserPreset,
  markerPreset,
  pencilPreset,
} from '@drawtopia/engine-core'
```

Verify that `crayonPreset` is exported from `@drawtopia/engine-core`'s
public API barrel. If not, it needs to be added there.

### 3. Create QA eval intent (`apps/demo/src/qa/starter-brushes/crayon.ts`)

See section "Eval Intent Definition" below. The intent must be registered
in `apps/demo/src/eval/intent-registry.ts`.

### 4. Register the intent in the registry (`apps/demo/src/eval/intent-registry.ts`)

Add the import:
```typescript
import { STARTER_BRUSH_INTENTS } from '../qa/starter-brushes/crayon.js'
```

Add to the registry array:
```typescript
...STARTER_BRUSH_INTENTS,
```

Also add `'starter-brush'` to the `EvalFamily` union in `types.ts`:
```typescript
export type EvalFamily =
  | 'watercolor'
  | 'stamp'
  | 'path'
  | 'shape'
  | 'texture'
  | 'dynamics'
  | 'composite'
  | 'starter-brush'   // <-- add this
```

### 5. Create visual-tests Row (if needed)

The eval runtime (`runtime.ts` line 192) looks up a Row from
`visual-tests-panel.ts`'s `ROWS` array by matching
`${section}::${setting}`. We need to add a Row for the crayon QA board.

Add to the `ROWS` array in `apps/demo/src/ui/visual-tests-panel.ts`:

```typescript
{
  section: 'Starter Brushes',
  name: 'crayon',
  stroke: 'scurve',
  override: (d: BrushDefinition): BrushDefinition => d, // use base preset as-is
  tiles: [
    {
      label: 'light pressure',
      mutate: (d) => ({
        ...d,
        stamp: { ...d.stamp, opacity: 0.4 },
        dynamics: {
          ...d.dynamics,
          pressure: { sizeInfluence: 0.2, opacityInfluence: 0.35 },
        },
      }),
    },
    {
      label: 'medium pressure',
      mutate: (d) => d, // base preset at default pressure
    },
    {
      label: 'heavy pressure',
      mutate: (d) => ({
        ...d,
        stamp: { ...d.stamp, opacity: 0.85 },
        dynamics: {
          ...d.dynamics,
          pressure: { sizeInfluence: 0.4, opacityInfluence: 0.5 },
        },
      }),
    },
    {
      label: 'buildup',
      mutate: (d) => d,
    },
    {
      label: 'fast stroke',
      mutate: (d) => ({
        ...d,
        stamp: { ...d.stamp, size: 18, opacity: 0.35 },
        path: {
          ...d.path,
          spacing: { base: 0.25, minDistance: 1 },
        },
      }),
    },
  ],
  strokesPerTile: 1,
}
```

NOTE: For the "buildup" tile, use `strokesPerTile: 5` in the row definition
so the scenario renderer draws 5 overlapping strokes in the same cell. The
eval system will need to handle `strokesPerTile > 1` for non-watercolor
brushes (the current `renderScenario` already supports this via the
overlapping-stroke loop).

Alternatively, we can define the Row with per-tile stroke counts:

```typescript
tiles: [
  { label: 'light pressure', mutate: ... },
  { label: 'medium pressure', mutate: ... },
  { label: 'heavy pressure', mutate: ... },
  { label: 'buildup (5x)', mutate: ..., strokesPerTile: 5 },
  { label: 'fast stroke', mutate: ... },
]
```

BUT the `Tile` type in `render-harness.ts` does not have a `strokesPerTile`
property — that lives on `Row`. For the buildup tile, the simplest approach
is to set `strokesPerTile: 5` on the row and have tiles 0-3 use stroke colors
at different mutation levels. More practical: make a dedicated row-level
override that sets the stroke to 'straight' and draws 5 passes at the base
preset pressure. See the Eval Intent section below for the actual intent
definition approach.

### 6. Screenshot capture plan

Target tile layout (5 tiles wide, 1 row):

```
+-------------------+-------------------+-------------------+-------------------+-------------------+
|  light pressure   |  medium pressure  |  heavy pressure   |  repeated pass    |  fast stroke      |
|  scurve at p=0.3  |  scurve at p=0.6  |  scurve at p=0.95 |  buildup (5x)     |  scurve, wide     |
|  broken coverage  |  good streaks     |  near-solid fill  |  saturates        |  spacing, thin    |
|  high tooth       |  moderate tooth   |  faint streaks    |  max density      |  light deposit    |
+-------------------+-------------------+-------------------+-------------------+-------------------+
```

Capture command:
```
EVAL_FAMILIES=starter-brush EVAL_SCENARIO=starter-brushes.crayon pnpm eval:brushes
```

This will produce:
- `eval-artifacts/<ISO-timestamp>/screenshots/starter-brushes.crayon/row.png`
- `eval-artifacts/<ISO-timestamp>/screenshots/starter-brushes.crayon/tile-00.png` through `tile-04.png`

### 7. Iteration / tuning plan

| Iteration | Changes | Review outcome |
|-----------|---------|----------------|
| 0 (current) | kind:'grain', mapping:'rolling' | Not crayon; reads as generic grain |
| 1 | kind:'crayon', mapping:'per-stroke', scale:1.2 | First real crayon output. Check streaks visible, alignment with stroke, tooth density |
| 2 | Tune scale (0.8–1.6 range), adjust jitter, opacity, hardness | Balance streak visibility vs natural feel |
| 3 | Tune pressure curves (sizeInfluence, opacityInfluence) | Light vs heavy pressure distinction |
| 4 | Tune buildup behaviour (stamp opacity, spacing) | Repeated passes should build wax |
| 5 | Final polish | Visual judge review, score ≥7 on all axes |

## Eval Intent Definition

File: `apps/demo/src/qa/starter-brushes/crayon.ts`

The intent models the crayon QA board as a `family: 'starter-brush'` intent
with 5 sweep values representing the 5 tiles. The signals check:

1. **Coverage monotonic**: light < medium < heavy pressure tiles should show
   increasing coverage.
2. **Coverage min**: all tiles must have at least some visible deposit.
3. **Distinct-from**: light and heavy pressure tiles should differ in
   coverage and luminance.
4. **Visual review questions** capture the subjective quality checks.

## Eval Family Registration

Add `'starter-brush'` to `EvalFamily` in `apps/demo/src/eval/types.ts`.

## Visual-tests Row

Add a Row under section `'Starter Brushes'` / name `'crayon'` in
`apps/demo/src/ui/visual-tests-panel.ts` so that the eval runtime can
find it by its `${section}::${name}` key.

The tiles should use the following approach:
- Tiles 0-2: same stroke path shape, vary the pressure dynamics and
  stamp opacity to simulate light/medium/heavy pressure.
- Tile 3: `strokesPerTile: 5` (or use a straight stroke with 5 passes)
  to demonstrate wax buildup.
- Tile 4: wider spacing + smaller stamp to simulate a fast stroke that
  skips over the paper surface.

## QA File Location

`apps/demo/src/qa/starter-brushes/crayon.ts` — per the plan document's
repo structure.

## Risks and Mitigations

| Risk | Mitigation |
|------|------------|
| `per-stroke` mapping doesn't orient streaks along stroke path correctly | Test first. If broken, fall back to `per-stamp` mapping where U is stamp-local and streaks appear as radial or vertical bands |
| Crayon texture at default frequencies looks too regular / ruled-line | Reduce `Math.PI * 6` constant or add more cross-axis noise variation in the sampler |
| `strokesPerTile > 1` for non-watercolor brushes doesn't work in the eval renderer | Verify `renderScenario.ts` lines 137-141 handle this correctly — it already does |
| The eval runtime's `basePresetBrush` isn't the crayon preset | The eval panel lets the user select any base preset. CLI must set `--brush-id=preset-crayon` or the panel defaults to pencil |

## Dependencies

- None on external packages.
- Requires the crayon preset to be exported from engine-core's barrel.
- Requires `EvalFamily` union to include `'starter-brush'`.
