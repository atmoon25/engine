# Prompt 01 — Build Live Material QA Infrastructure Only

Use this prompt as the first handoff to Hermes/Codex/Claude after the docs-only PR lands.

---

## Prompt

You are working in the Drawing-Engine repo.

Your task is **only** to build the Live Material QA infrastructure described in `docs/live-materials/`.

Do **not** implement the final oil or acrylic material simulation in this task.

Read these docs first, in order:

```text
docs/live-materials/README.md
docs/live-materials/ux-north-star.md
docs/live-materials/property-behavior-reference.md
docs/live-materials/oil-acrylic-ux-matrix.md
docs/live-materials/ai-visual-qa-strategy.md
docs/live-materials/phase-gates-and-review-checklist.md
docs/live-materials/builder-handoff.md
```

Then summarize the intended architecture and constraints back in your plan before writing code.

## Mission

Create the runway that lets future AI agents build oil/acrylic Live Materials through deterministic scenarios, screenshot captures, debug overlays, and staged acceptance checks.

This PR should make the QA loop real. It should not make the final paint behavior real yet.

## Required deliverables

Add the Live Material QA harness:

```text
apps/demo/src/qa/live-material/
  live-material-types.ts
  live-material-scenarios.ts
  live-material-harness.ts
  live-material-global.ts
  live-material-debug-views.ts
```

Add a demo tab:

```text
Live Material QA
```

Add a screenshot capture script:

```text
scripts/capture-live-material-tests.mts
```

## Browser global

Expose:

```ts
window.__LIVE_MATERIAL_QA__ = {
  listScenarios(): LiveMaterialScenarioMeta[]
  runScenario(id: string): Promise<LiveMaterialScenarioResult>
  runAll(): Promise<LiveMaterialQAReport>
}
```

Optional if easy, but not required in this PR:

```ts
captureScenario(id: string): Promise<LiveMaterialCaptureResult>
```

## Scenario registry

Create scenario definitions for the following ids.

They may return `not_implemented` for now, but they must be listable, runnable, and visible in the demo QA tab.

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

## Each scenario must include

```text
id
title
material
stage
surfaceState
brush setup description
PaintSource setup description
stroke pattern description
userExpectation
failureSigns
requiredDebugViews
status/result shape
```

The scenario definitions must be user-experience oriented. Do not define them only as technical renderer tasks.

## Demo tab minimum UX

The Live Material QA tab should show:

```text
scenario list
material/stage filters if easy
selected scenario details
expected user behavior
failure signs
required debug views
run scenario button
run all button
status/result panel
normal preview placeholder
debug view placeholder panels
copy result JSON button
```

If a scenario is not implemented, show a diagnostic card with:

```text
scenario id
status: not_implemented
expected behavior
failure signs
required debug views
```

Do not show an empty/blank panel that could be mistaken for a renderer bug.

## Screenshot capture

Create `scripts/capture-live-material-tests.mts` following the style of `scripts/capture-visual-tests.mts`.

Output to:

```text
screenshots/live-material/
```

The script should capture diagnostic cards for not-yet-implemented scenarios. This keeps the screenshot loop alive before material rendering exists.

## Do not change

Do not change these unless absolutely necessary for compile wiring:

```text
PaintSource semantics
brush texture/color separation
watercolor behavior
base visual tests
PaintSource QA behavior
existing acrylic presets beyond wiring them as labels/metadata
```

Do not make oil/acrylic material behavior claims without screenshots.

## Acceptance criteria

```text
[ ] Existing tests pass.
[ ] PaintSource QA still works.
[ ] Visual Tests capture still works.
[ ] Live Material QA tab appears.
[ ] window.__LIVE_MATERIAL_QA__.listScenarios() returns the initial scenarios.
[ ] window.__LIVE_MATERIAL_QA__.runScenario(id) returns structured results.
[ ] window.__LIVE_MATERIAL_QA__.runAll() completes without throwing.
[ ] Not-yet-implemented scenarios return status `not_implemented`, not errors.
[ ] Capture script creates per-scenario screenshot/diagnostic artifacts.
[ ] PR description states explicitly that final oil/acrylic simulation is not implemented yet.
```

## Stop condition

Stop after the infrastructure works.

Do not proceed to oil/acrylic rendering in this PR.

The next PR can target exactly one real scenario, likely:

```text
acrylic-blank-low-flow
```

## PR description template

Use this in your PR description:

```text
## Phase

Phase 1 — Live Material QA infrastructure only.

## What changed

- Added scenario registry
- Added Live Material QA browser global
- Added Live Material QA demo tab
- Added screenshot capture script
- Added placeholder scenario cards/results

## What is intentionally not implemented

- Final oil simulation
- Final acrylic simulation
- Height/lighting behavior
- Pickup/smear behavior
- Acrylic wet/tacky/dry lifecycle

## Evidence

- Existing tests:
- PaintSource QA:
- Visual Tests capture:
- Live Material QA runAll:
- Screenshot output path:

## Scenario ids added

[List scenario ids]

## Follow-up

Next PR should implement exactly one scenario: `acrylic-blank-low-flow`.
```
