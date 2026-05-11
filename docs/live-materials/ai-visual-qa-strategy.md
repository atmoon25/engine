# AI Visual QA Strategy for Live Materials

## Purpose

This document describes how an AI builder should develop oil/acrylic Live Materials without guessing.

The system should force an iterative loop:

```text
Define expected visible behavior
→ generate deterministic scenario
→ render it in the browser
→ capture screenshot/debug overlays
→ compare against expectation
→ tune/fix one behavior
→ rerun adjacent regressions
→ only then proceed
```

The AI should never implement a broad oil/acrylic material system without screenshot-based scenario feedback.

## Existing repo patterns to reuse

### PaintSource QA harness

The existing PaintSource QA harness is the model for scenario registry + browser global + deterministic runs.

A Live Material QA harness should mirror that structure:

```ts
window.__LIVE_MATERIAL_QA__.listScenarios()
window.__LIVE_MATERIAL_QA__.runScenario(id)
window.__LIVE_MATERIAL_QA__.runAll()
```

Add screenshot/debug capture support as needed:

```ts
window.__LIVE_MATERIAL_QA__.captureScenario(id)
```

### Visual Tests capture script

The existing `scripts/capture-visual-tests.mts` pattern should be reused for live material captures.

New script target:

```text
scripts/capture-live-material-tests.mts
```

Output target:

```text
screenshots/live-material/
```

Expected output shape:

```text
screenshots/live-material/
  index.json
  acrylic/
    acrylic-blank-low-flow.png
    acrylic-blank-high-flow.png
    acrylic-heavy-body-height.png
    acrylic-dry-brush-over-dry-thick.png
  oil/
    oil-blank-low-flow.png
    oil-blank-high-flow.png
    oil-high-body-height.png
    oil-over-wet-thick.png
```

### Watercolor visual tests

Watercolor already has expected visual behavior docs. Oil/acrylic should follow that style, but with material interaction scenarios instead of only parameter sweeps.

## New Live Material QA harness

Recommended location:

```text
apps/demo/src/qa/live-material/
```

Suggested files:

```text
live-material-types.ts
live-material-scenarios.ts
live-material-harness.ts
live-material-assertions.ts
live-material-global.ts
live-material-debug-views.ts
```

Optional later:

```text
live-material-screenshot.ts
live-material-mock-renderer.ts
```

## Scenario model

Every scenario should include UX expectations and failure signs, not only code setup.

```ts
type LiveMaterialScenario = {
  id: string
  title: string
  material: 'watercolor' | 'oil' | 'acrylic' | 'smudge'
  stage:
    | 'blank-deposit'
    | 'height-lighting'
    | 'surface-interaction'
    | 'drying-lifecycle'
    | 'combined'
  userExpectation: string[]
  failureSigns: string[]
  setup: {
    surfaceState:
      | 'blank'
      | 'wet-thin'
      | 'wet-thick'
      | 'tacky'
      | 'dry-thin'
      | 'dry-thick'
      | 'ridged'
    brushPreset: string
    paintSource: 'solid' | 'gradient' | 'rainbow' | 'pattern' | 'image'
    strokePattern:
      | 'single-stroke'
      | 'straight'
      | 'pressure-ramp'
      | 'crossing-stroke'
      | 'scrub'
      | 's-curve'
      | 'two-pass'
    controls?: Record<string, number | string | boolean>
  }
  requiredDebugViews: DebugViewId[]
  assertions: LiveMaterialAssertion[]
}
```

Debug view ids should include:

```text
color
coverage
height
normal
wetness
workability
dryness
tackiness
pickup
surface-state
preview-final-diff
```

Some debug views will start as placeholders. That is okay. Placeholder debug views should be visible and marked `not implemented yet`, not silently absent.

## Result packet

Every scenario run should return a structured result that the AI can reason over.

```ts
type LiveMaterialScenarioResult = {
  scenarioId: string
  status: 'pass' | 'warning' | 'fail' | 'not_implemented'
  summary: string
  expected: string[]
  observed: string[]
  failureSigns: string[]
  screenshots?: {
    normal?: string
    height?: string
    wetness?: string
    dryness?: string
    pickup?: string
    previewFinalDiff?: string
  }
  metrics?: Record<string, number | boolean | string>
  nextAction?: string
}
```

The important part is that the result tells the AI what it saw, not only whether tests passed.

## Demo UI requirements

Add a Live Material QA tab with:

- scenario list
- stage/category filter
- material filter
- expected behavior panel
- failure signs panel
- run scenario
- run all
- normal render preview
- debug view preview slots
- status badge: pass / warning / fail / not implemented
- copy result JSON
- copy AI follow-up prompt

This tab is both for humans and AI agents.

## Development phases

### Phase 0 — inventory and guardrails

Before any material implementation:

```text
[ ] Run existing tests.
[ ] Run PaintSource QA.
[ ] Run visual-tests capture.
[ ] Confirm current acrylic presets are treated as legacy/basic opaque presets, not the final live material.
[ ] Confirm oil is a placeholder material family.
[ ] Identify existing material/wet-sim modules and what can be reused.
```

Do not continue if base brush mechanics or PaintSource QA are broken.

### Phase 1 — UX matrix and scenario registry

Create scenario definitions from `oil-acrylic-ux-matrix.md`.

No final renderer work yet.

Acceptance:

```text
[ ] Scenario registry exists.
[ ] Live Material QA tab lists scenarios.
[ ] Each scenario shows expected behavior and failure signs.
[ ] Browser global can list/run scenarios.
[ ] Placeholder screenshots/diagnostics are captured for not-yet-implemented scenarios.
```

### Phase 2 — blank canvas deposit

Implement only basic deposit behavior on blank canvas.

Acrylic scenarios:

```text
acrylic-blank-low-flow
acrylic-blank-high-flow
acrylic-blank-low-load
acrylic-blank-high-load
acrylic-low-body
acrylic-high-body
```

Oil scenarios:

```text
oil-blank-low-flow
oil-blank-high-flow
oil-blank-low-load
oil-blank-high-load
oil-low-body
oil-high-body
```

Do not implement pickup/smear yet.

### Phase 3 — height and lighting

Implement height/buildup and visual relief.

Required debug views:

```text
height
normal
lit-composite
```

Acceptance:

```text
[ ] Low body is mostly flat.
[ ] Medium body has subtle bristle relief.
[ ] High body has visible ridges.
[ ] Highlights/shadows follow height/normal.
[ ] Debug height map explains visible result.
```

### Phase 4 — surface interaction

Implement brush-over-existing-paint behavior.

Oil first:

```text
oil-over-wet-thin
oil-over-wet-thick
oil-high-pickup
oil-dry-brush-through-wet-thick
oil-blender-existing-paint
```

Then acrylic:

```text
acrylic-over-wet-thin
acrylic-over-wet-thick
acrylic-over-tacky
acrylic-over-dry-thin
acrylic-dry-brush-over-dry-thick
```

Acceptance:

```text
[ ] Oil pickup carries old color forward.
[ ] Oil wet thick paint smears/ribbons.
[ ] Acrylic wet paint blends less than oil.
[ ] Acrylic tacky paint drags/breaks.
[ ] Acrylic dry paint does not smear.
[ ] Acrylic dry brush catches ridge tops.
```

### Phase 5 — drying/workability lifecycle

Implement acrylic wet/tacky/dry and oil persistent workability.

Acrylic:

```text
wet → tacky → dry
```

Oil:

```text
workable by default
```

Acceptance:

```text
[ ] Acrylic state changes visibly over time/ticks.
[ ] Wet acrylic blends.
[ ] Tacky acrylic resists and breaks.
[ ] Dry acrylic is stable.
[ ] Oil remains workable under equivalent delay.
```

### Phase 6 — combined boss fights

Only after earlier phases pass.

Scenarios:

```text
acrylic-gradient-high-body
acrylic-dry-brush-over-gradient-ridges
acrylic-region-constrained-heavy-body
oil-gradient-pickup
oil-thick-over-thick-ribbons
oil-blender-multicolor-impasto
oil-vs-acrylic-same-scene
```

Acceptance:

```text
[ ] PaintSource still controls incoming color.
[ ] Brush texture still controls coverage/contact.
[ ] Material behavior controls interaction.
[ ] Constraint still clips output.
[ ] Preview/final parity still holds.
```

## AI operating loop

For every implementation step, the AI must:

```text
1. Pick one scenario.
2. Read its expected visible behavior.
3. Run the scenario before changing code.
4. Capture baseline screenshot.
5. Make the smallest code change.
6. Run unit tests.
7. Run the target scenario.
8. Capture screenshot/debug overlays.
9. Compare before/after against expectations.
10. If failing, tune only the relevant system.
11. Run adjacent regression scenarios.
12. Record observed result and next action.
13. Move on only when current scenario is stable.
```

Rule:

```text
Never implement two new material behaviors in the same iteration unless both already have visual scenarios and regression coverage.
```

## What counts as a pass

A pass requires all of the following:

```text
[ ] Screenshot matches expected visible behavior.
[ ] Required debug views explain the screenshot.
[ ] No base PaintSource/brush mechanics regressions.
[ ] Adjacent scenarios still pass.
[ ] Unsupported behavior rejects or reports clearly.
[ ] Result is documented in scenario status/notes.
```

A unit test pass without screenshot alignment is not enough.

## What counts as a warning

Use warning when:

- the scenario is directionally correct but not tuned
- debug overlay is missing but the visible output is acceptable
- behavior works only on one renderer/backend
- performance is suspicious but visual result passes
- output is visually acceptable but differs from the intended material identity

Warnings must include a next action.

## What counts as failure

Use failure when:

- screenshot contradicts expected behavior
- material behaves like the wrong family
- debug view contradicts visible result
- scenario silently falls back
- unsupported behavior is accepted without warning
- preview/final diverges
- old behaviors regress

## Builder philosophy

The AI builder should optimize for a trail of evidence.

Each material capability should leave behind:

```text
expected UX text
scenario id
screenshot
required debug views
pass/fail status
adjacent regressions
implementation notes
```

This gives future AI sessions a stable context instead of relying on chat memory.
