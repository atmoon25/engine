# Builder Handoff: Live Materials UX + Visual QA

## Mission

Build the environment that lets an AI agent safely develop oil and acrylic Live Materials through visible, screenshot-based iteration.

Do **not** start by implementing the full oil/acrylic simulation.

Start by creating the UX matrix, scenario registry, demo QA surface, browser global, and screenshot capture flow that will make implementation evidence-driven.

## Context

Drawing-Engine already has a strong foundation:

- canonical paint pipeline: `Coverage × PaintSource × Constraint × Composite × History`
- `PaintSource` as the only incoming visible color/content model
- brush texture/custom tip as coverage-only breakup
- visual tests and screenshot capture for base brush mechanics
- PaintSource QA harness with scenario registry + browser global
- watercolor as an existing Live Material-style system
- material raster layer support for `watercolor`, `acrylic`, `oil`, and `smudge`

Preserve those strengths.

## Product direction

Live Material means:

```text
A brush that reads/writes material state over time, not just color pixels.
```

Material identities:

```text
Watercolor = pigment/water diffusion through paper
Oil        = persistent wet mixing + pickup + smear + height movement
Acrylic    = opaque buildup + limited wet blend + tacky drag + dry layering
```

## Non-goals for the first implementation PR

Do not:

- implement final oil physics
- implement final acrylic physics
- remove or redesign PaintSource
- merge brush texture into color
- remove existing brush properties
- rewrite the renderer broadly
- create a giant all-in-one material PR
- silently approximate unsupported behavior

The first PR should focus on docs + QA infrastructure.

## First PR goal

Create the Live Material QA foundation.

Expected new files/folders:

```text
docs/live-materials/
  README.md
  ux-north-star.md
  oil-acrylic-ux-matrix.md
  ai-visual-qa-strategy.md
  builder-handoff.md

apps/demo/src/qa/live-material/
  live-material-types.ts
  live-material-scenarios.ts
  live-material-harness.ts
  live-material-global.ts
  live-material-debug-views.ts

scripts/capture-live-material-tests.mts
```

The docs already describe the desired UX and QA approach. The implementation should now make the QA harness real.

## Initial scenario set

Add these scenarios first. They may initially return `not_implemented`, but they must exist, be listable, and expose expected behavior/failure signs.

### Acrylic

```text
acrylic-blank-low-flow
acrylic-blank-high-flow
acrylic-low-load-runs-dry
acrylic-high-load-long-stroke
acrylic-high-body-height
acrylic-over-wet-thin-blend
acrylic-over-wet-thick-partial-smear
acrylic-over-tacky-drag
acrylic-over-dry-thin-layer
acrylic-dry-brush-over-dry-thick
acrylic-wet-tacky-dry-lifecycle
```

### Oil

```text
oil-blank-low-flow
oil-blank-high-flow
oil-low-load-runs-dry
oil-high-load-long-stroke
oil-high-body-height
oil-over-wet-thin-mix
oil-over-wet-thick-smear
oil-high-pickup-color-carry
oil-dry-brush-through-wet-thick
oil-blender-existing-paint
oil-remains-workable
```

### Comparisons

```text
oil-vs-acrylic-blank
oil-vs-acrylic-over-wet-thick
oil-vs-acrylic-dry-brush-over-ridges
```

## Scenario requirements

Every scenario must include:

- stable id
- title
- material
- stage
- surface state
- brush setup
- PaintSource setup
- stroke pattern
- userExpectation
- failureSigns
- requiredDebugViews
- status/result shape

Do not make scenarios only technical. They must describe what the user should see.

## Browser global

Expose:

```ts
window.__LIVE_MATERIAL_QA__ = {
  listScenarios(): LiveMaterialScenarioMeta[]
  runScenario(id: string): Promise<LiveMaterialScenarioResult>
  runAll(): Promise<LiveMaterialQAReport>
}
```

Optional soon:

```ts
captureScenario(id: string): Promise<LiveMaterialCaptureResult>
```

## Demo tab

Add a `Live Material QA` tab.

Minimum UI:

- scenario list
- selected scenario detail
- expected behavior
- failure signs
- run scenario button
- run all button
- result/status panel
- placeholder normal preview
- placeholder debug panels for height/wetness/dryness/pickup when not implemented
- copy result JSON button

A placeholder is acceptable if clearly labeled. Silent emptiness is not.

## Screenshot capture

Create:

```text
scripts/capture-live-material-tests.mts
```

It should follow the pattern of `scripts/capture-visual-tests.mts`.

Output:

```text
screenshots/live-material/
  index.json
  acrylic/*.png
  oil/*.png
  comparison/*.png
```

If a scenario is not implemented, capture a diagnostic card that shows:

- scenario id
- status: not implemented
- expected behavior
- required debug views

This keeps the screenshot loop alive before rendering is complete.

## Testing expectations

At minimum:

```text
[ ] existing tests still pass
[ ] PaintSource QA still runs
[ ] Visual Tests capture still works
[ ] Live Material QA scenario registry has stable ids
[ ] browser global can list/run all scenarios
[ ] not-implemented scenarios return structured results, not errors
[ ] screenshot capture script creates deterministic output
```

## Implementation sequence

### Step 1 — Docs sanity

Read these docs:

```text
docs/live-materials/README.md
docs/live-materials/ux-north-star.md
docs/live-materials/oil-acrylic-ux-matrix.md
docs/live-materials/ai-visual-qa-strategy.md
```

Summarize back the intended architecture before writing code.

### Step 2 — Scenario types

Add the type definitions and a small registry.

Do not wire UI yet.

### Step 3 — Harness

Implement `listScenarios`, `runScenario`, and `runAll` with structured `not_implemented` results.

### Step 4 — Browser global

Register `window.__LIVE_MATERIAL_QA__` from the demo boot path.

### Step 5 — Demo tab

Expose the scenario registry in the demo UI.

### Step 6 — Capture script

Add screenshot capture of the Live Material QA tab or scenario cards.

### Step 7 — First real scenario

Only after the harness works, implement one simple real scenario:

```text
acrylic-blank-low-flow
```

Then stop and evaluate.

Do not continue into oil/acrylic simulation until the loop is proven.

## AI iteration rule

For every later material feature:

```text
1. Pick exactly one scenario.
2. Run it before changes.
3. Capture screenshot.
4. Implement the smallest behavior required.
5. Run tests.
6. Capture screenshot again.
7. Compare against expected behavior.
8. Tune only the relevant system.
9. Run adjacent regression scenarios.
10. Record observed behavior and next action.
```

Never implement two material behaviors at once unless both already have passing scenarios.

## Red flags

Stop and rethink if:

- oil and acrylic look visually identical
- acrylic dry paint smears like oil
- oil stops being workable by default
- high body changes only opacity, not height/relief
- brush texture recolors paint
- PaintSource gradients collapse to solid color
- unsupported behavior silently falls back
- preview/final diverges
- the AI cannot point to a screenshot proving the behavior

## Definition of done for infrastructure PR

```text
[ ] Docs exist and link together.
[ ] Scenario registry exists with oil/acrylic/comparison scenarios.
[ ] Browser global exists.
[ ] Demo tab exists.
[ ] Capture script exists.
[ ] Placeholder screenshots are possible.
[ ] Existing tests are not broken.
[ ] No final material simulation is attempted beyond maybe one proof scenario.
```

## Definition of done for future material behavior PRs

```text
[ ] One scenario is targeted.
[ ] Expected UX is quoted in the PR description.
[ ] Before screenshot is captured.
[ ] After screenshot is captured.
[ ] Required debug overlays are captured or explicitly marked missing.
[ ] Adjacent scenarios are run.
[ ] Result packet records observed behavior.
[ ] No unrelated material behavior is changed.
```
