# Engine Tuning Wizard — Scope & Consolidation Audit

## 1. Current Tuning Wizard Scope

The Engine Tuning Wizard lives at `apps/demo/src/tuning/` and provides a
4-phase, 22-step workflow for interactive brush + paint engine tuning:

### Phases & Steps

**Phase 1 — Individual Systems (10 steps)**
| Step ID | Stage | Has Live Lab? | Has PSQA Inline? |
|---|---|---|---|
| `setup-baseline` | composite | Yes (watercolor) | 1 scenario |
| `brush-size` | coverage | Yes | 1 scenario |
| `brush-spacing` | coverage | Yes | 1 scenario |
| `brush-hardness` | coverage | Yes | 1 scenario |
| `brush-smoothing` | coverage | Yes | 1 scenario |
| `brush-texture` | coverage | Yes | 11 scenarios |
| `custom-tip` | coverage | No (fallback) | 2 scenarios |
| `paintsource-solid-gradient-rainbow` | paintSource | No (fallback) | 4 scenarios |
| `paintsource-pattern-image` | paintSource | No (fallback) | 4 scenarios |
| `sampling-spaces` | paintSource | No (fallback) | 4 scenarios |
| `constraints-regions` | constraint | No (fallback) | 7 scenarios |
| `watercolor-flow` | material | Yes | 2 scenarios |
| `watercolor-wetness` | material | Yes | 2 scenarios |
| `watercolor-drying` | material | Yes | 1 scenario |
| `watercolor-edge-darkening` | material | Yes | 1 scenario |
| `paper-surface` | surface | Yes | 1 scenario |
| `eraser-composite-history` | composite | No (fallback) | 2 scenarios |

**Phase 2 — Interactions (6 steps)**
| Step ID | Has Live Lab? | Has PSQA Inline? |
|---|---|---|
| `paintsource-plus-brush-texture` | No | 3 scenarios |
| `paintsource-plus-sampling-space` | No | 3 scenarios |
| `watercolor-plus-paintsource` | No | 3 scenarios |
| `watercolor-plus-brush-texture-plus-paper` | No | 2 scenarios |
| `constraints-plus-fill-plus-brush` | No | 4 scenarios |
| `preview-final-pen-up` | No | 2 scenarios |

**Phase 3 — Combined Confidence Tests (6 steps)**
- `combined-rainbow-watercolor-rough-paper-step`
- `combined-two-tone-stamp-watercolor-custom-tip-step`
- `combined-region-fill-constrained-brush-step`
- `combined-document-pattern-document-texture-step`
- `combined-stroke-rainbow-per-stroke-texture-step`
- `combined-boss-fight-step`

**Phase 4 — Export (1 step)**
- `final-review-export`

### What the wizard does

1. **Live tuning labs** — Each of the 12 lab-enabled steps spawns its own
   `createDrawingEngine` + WebGL renderer on a private canvas with N strips
   side-by-side, each showing the same stroke at a different parameter value.
   Sliders mutate the brush definition and re-render in-place. Watercolor
   labs run wet-sim ticks to show drying behavior.

2. **Scenario registry** — 33 declarative scenarios (`tuning-scenarios.ts`)
   across 4 categories (`focus`, `interaction`, `combined`, `boss`).
   27 delegate to the PaintSource QA harness via `delegate: { kind: 'paint-source-qa' }`.
   6 are marked `manual` (the user replays on the canvas tab and marks pass/fail).

3. **Scenario delegation** — The wizard calls `runPaintSourceQAScenario()` from
   `qa/paint-source-scenarios.ts` in-process and renders pass/fail badges.

4. **Per-step QA checklists** — Declarative check items per step with
   `unchecked | pass | warning | fail` buttons.

5. **Debug overlay registry** — Per-step debug overlay toggles. All currently
   `wired: false` (documented but not live).

6. **Per-step notes** — Freeform textarea per step.

7. **State persistence** — `localStorage` key `drawtopia.tuningWizard.v1`.

8. **Export panel** — Phase 4 provides 4 export modes:
   - JSON report (full structured session)
   - Codex prompt (Markdown handoff)
   - Bug/debug report (warnings + failures only)
   - TS preset snippet

9. **Cross-tab bridging** — Custom events (`tuning-wizard:open-eval-intent`,
   `tuning-wizard:open-vtest-row`) deep-link into the Brush Eval and Visual
   Tests tabs.

10. **Inline PSQA panel** (`PsqaPanel.ts`) — Runs step-scoped PSQA scenarios
    in-process, rendering pass/fail badges, assertion lists, metrics, and
    thumbnails. The dedicated PSQA tab runs the full registry (40+ scenarios).

11. **Inline Eval intent cards** (`EvalIntentPanel.ts`) — Documentation-only
    cards showing the intent text + signals + visual-review prompts, with a
    deep-link button to the Brush Eval tab.

12. **Inline Vtest row cards** (`VtestRowPanel.ts`) — Row descriptions with
    deep-link to the Visual Tests tab.

### Mapping infrastructure

Three `tuning-step-*-map.ts` files map wizard steps to external panels:

- `tuning-step-psqa-map.ts` — 22 steps mapped to PSQA scenario IDs
- `tuning-step-eval-map.ts` — 15 steps mapped to eval intent IDs (7 empty)
- `tuning-step-vtest-map.ts` — 17 steps mapped to visual-test row keys (5 empty)

---

## 2. Other QA/Eval/Diagnostics Panels

Six separate panels live outside the wizard, each with its own tab in the demo:

### 2a. Brush Eval (`apps/demo/src/ui/eval-panel.ts`)

**Tab:** "Brush Eval"
**DOM id:** `#eval-*` elements wired in `main.ts` (lines 393–435)

What it does:
- Full `EvalRuntime` (`apps/demo/src/eval/runtime.ts`) with its own real
  WebGL engine and canvas
- Intent registry (`apps/demo/src/eval/intent-registry.ts`) aggregating
  per-section intent files in `apps/demo/src/eval/intents/*.ts`
- Each intent has: `intention` text, `varies`/`fixed` params, 5 `sweepValues`,
  machine-checkable `Signal[]`, and `visualReview` questions
- Per-tile pixel metrics: meanLuminance, coverage, stdDev, hueDeg, saturation
- Signal evaluators: monotonic, distinctness, coverage, variance, hue-within,
  luminance-within, distinct-from
- Verdict roll-up: PASS | PARTIAL | FAIL | UNCLEAR
- Report generation: Markdown + JSON + screenshots
- CLI automation: `scripts/eval-brushes.mts` (Playwright)
- Global handle: `window.__BRUSH_EVAL__`

**Coverage:** ~40 intents across Watercolor K-M, Wet-Pigment, Wet-Paper,
Wet-Drying, Wet-Flow, Wet-Layering, Wet-Interactions, Wet-Edge, Wet-Debug,
Stamp, Path, Shape, Texture, Dynamics, Composite sections.

### 2b. Visual Tests (`apps/demo/src/ui/visual-tests-panel.ts`)

**Tab:** "Visual tests"
**DOM id:** `#visual-tests-*` elements

What it does:
- Renders the `ROWS` array (~35 rows) as a grid of 5-tile sweeps
- Each row: one brush property swept across 5 values, rendered via a real
  engine on a private canvas
- Shared render-harness (`apps/demo/src/eval/render-harness.ts`) with the
  eval system
- Row descriptions in `ROW_DESCRIPTIONS` map
- Capture script: `scripts/capture-visual-tests.mts`

### 2c. PaintSource QA (`apps/demo/src/ui/paint-source-qa-panel.ts`)

**Tab:** "PaintSource QA"
**DOM id:** `#ps-qa-*` elements

What it does:
- Runs 40+ deterministic scenarios on an in-memory mock renderer
- Categories: stroke-basics, sampling-space, image-texture, selected-region,
  bucket-fill, cancel, brush-assets, texture-library, dynamic-paint
- Each scenario produces: pass/fail assertions, optional metrics, optional
  thumbnail
- Global handle: `window.__PAINT_SOURCE_QA__`
- Also runnable via vitest tests

### 2d. Diagnostics Overlay (`apps/demo/src/ui/diagnostics-overlay.ts`)

**DOM id:** `#diagnostics-panel`, toggled by `#toggle-diagnostics`

What it does:
- Real-time FPS display
- Frame timing (average + p95)
- Stroke latency (average + worst)
- Performance tier + degraded flag
- Layer count + texture memory
- Scratch slot count + pool bytes
- Total GPU memory + history bytes
- Driven by `engine.getDiagnostics().snapshot()` via requestAnimationFrame loop

### 2e. Cursor Preview (`apps/demo/src/ui/cursor-preview.ts`)

**DOM id:** `#brush-cursor`

What it does:
- Floating ring matching brush stamp diameter at current zoom
- Sized via `engine.getViewport().scale * brushDef.stamp.size`
- Color from palette
- Hidden for pen/touch input

### 2f. Coloring Page Region Test (`apps/demo/src/ui/coloring-page-region-test.ts`)

**Tab:** "Coloring Page"
**DOM id:** `#coloring-page-*` elements

What it does:
- Isolated engine + canvas for region-map validation
- Region loading, sample, fill, brush, region-cleanup workflows
- Debug overlay toggles for region-map, selected mask, expanded mask, line-art

### 2g. Brush Settings Panel (`apps/demo/src/ui/brush-settings-panel.ts`)

Not a tab — a panel within the Canvas tab. Opens per-brush settings for
the active draw brush. Mutates the active brush definition live.

### 2h. PaintSource Stroke Panel (`apps/demo/src/ui/paint-source-stroke-panel.ts`)

Not a tab — a sidebar within the Canvas tab. Supplies a PaintSource +
sampling space for canvas strokes.

### 2i. Validation Overlay (`apps/demo/src/ui/validation-overlay.ts`)

Not a tab — toggleable overlays within the Canvas tab (smoothing dots,
spacing rings). Shows stroke path debugging on the overlay canvas.

### 2j. QA test files (not panels, but test harnesses)

- `apps/demo/src/qa/watercolor-paper-qa.test.ts` — paper texture integration
- `apps/demo/src/qa/watercolor-polish-phase4-qa.test.ts` — watercolor polish
- `apps/demo/src/qa/paint-source-assertions.test.ts` — PSQA assertion helpers
- `apps/demo/src/qa/paint-source-scenarios.test.ts` — PSQA scenario registry
- `packages/core/test/...` — core-level unit + integration tests (viewport,
  materials, operations, paint, regions)

---

## 3. Overlap & Gaps Analysis

### Overlap

| Area | Wizard | Brush Eval | Visual Tests | PSQA Panel |
|---|---|---|---|---|
| PSQA scenario execution | Inline per-step (subset) | No | No | Full registry |
| Brush parameter documentation | Per-step reference cards | Full intent docs | Row descriptions | No |
| Machine-checkable signals | No | Full signal pipeline | No | Assertion-based |
| Tuning controls (live) | Live lab canvas | No | Parameter sweep grid | No |
| Metrics extraction | No | Per-tile pixel metrics | No | Thumbnail + metrics |
| Verdicts | Manual pass/fail/warning | PASS/PARTIAL/FAIL/UNCLEAR | No | Pass/fail assertions |
| Export | JSON + Codex + bug report | JSON + Markdown report | Screenshots | JSON |

The wizard reuses the PSQA harness directly (calls `runScenario` from the
same registry) but does NOT reuse the Brush Eval runtime or the Visual Tests
grid inline. Instead it provides deep-link buttons.

### Gaps

1. **No inline Brush Eval execution.** The wizard shows EvalIntent cards with
   documentation + signals + visual-review prompts, but the user must click
   "Open in Brush Eval" to actually run the sweep. No verdict is produced
   inside the wizard.

2. **No inline Visual Tests rendering.** The wizard shows row descriptions
   with deep-link only. No 5-tile grid inside the wizard step.

3. **All debug overlays are unwired.** Every `debugOverlay` entry has
   `wired: false`. The wizard tracks which overlays the user wants enabled
   but does not actually render them.

4. **Diagnostics overlay is entirely outside the wizard.** FPS, frame timing,
   stroke latency, memory stats — none of this is surfaced inside the wizard.

5. **Brush Settings panel is separate.** The user must switch to the Canvas
   tab to fine-tune brush params that aren't covered by the live labs. The
   wizard's controls are documentation + intent-registry-driven; live control
   bindings (`wired: false`) are not connected to the engine.

6. **No automated regression detection.** The wizard relies on manual
   pass/fail marking. There is no screenshot diffing, no byte-comparison
   against baseline, no signal-based verdict pipeline.

7. **Watercolor-specific QA tests not surfaced.** The paper QA and polish QA
   integration tests (`watercolor-paper-qa.test.ts`,
   `watercolor-polish-phase4-qa.test.ts`) are not accessible from the wizard
   UI. They run only via vitest.

8. **No cross-step status roll-up.** The Phase 4 export panel summarizes step
   statuses but doesn't highlight conflicting signals (e.g. step A says "water
   flow passes" but step B's PSQA scenarios are failing).

9. **Several steps have empty eval/vtest mappings.** 7 steps have empty eval
   intent lists, 5 have empty vtest row lists — these steps lack bridging to
   the automated check infrastructure.

### What the wizard covers that nothing else does

- **End-to-end tuning workflow** with phase progression (individual →
  interaction → combined → export)
- **Persistent state** with localStorage across sessions
- **Notes per step** with freeform textarea
- **Session variant save/load**
- **Codex handoff export** (prompt + preset snippet + bug report)
- **Cross-tab orchestration** (tuning-wizard to eval/vtest/PSQA)
- **Live multi-strip tuning canvas** with real engine strokes (12 steps)

---

## 4. Consolidation Recommendations

### Priority 1: Wire debug overlays (low effort, high impact)

**Problem:** Every debug overlay is `wired: false`. The wizard asks users
which overlays they want enabled but can't actually show them.

**Recommendation:** Wire the top 5-6 overlays that already have engine support:
`stroke-path`, `stamp-centers`, `coverage-alpha`, `paint-source-sample`,
`constraint-mask`, `preview-final-comparison`. These are the same overlays
the validation overlay (`validation-overlay.ts`) already demonstrates on the
canvas overlay canvas.

**What changes:**
- `tuning-types.ts` — flip `wired` to `true` for supported overlay ids
- The wizard renderer or main.ts needs to bridge overlay toggles to the
  actual overlay rendering on the stage canvas

### Priority 2: Embed visual-tests thumbnails (medium effort)

**Problem:** The wizard shows VtestRow cards as text descriptions only.
No 5-tile sweep grid inline.

**Recommendation:** Use the shared render harness to render each referenced
visual-tests row as a small inline 5-tile strip inside the wizard step page.
The render harness (`apps/demo/src/eval/render-harness.ts`) already supports
this — it's what both the Visual Tests panel and the Eval runtime use. The
wizard's `createTuningLab` already spawns private engines; this would be a
second, simpler canvas showing the sweeps.

**What changes:**
- `VtestRowPanel.ts` — add a small canvas that calls `drawStrokeInCell` per
  tile, reusing the existing `ROWS` array and tile mutations
- Accept that watercolor rows need wet-sim ticks (can pre-bake or use the
  existing `tickCount` from the row spec)

### Priority 3: Surface diagnostics in the wizard (low effort)

**Problem:** Real-time engine diagnostics (FPS, frame time, stroke latency,
memory) are only available via the checkbox toggle in the Canvas tab.

**Recommendation:** Add a collapsible "Engine Diagnostics" section to every
wizard step, driven by the same `engine.getDiagnostics().snapshot()` API
that `diagnostics-overlay.ts` uses. This helps users spot performance
regressions while tuning.

**What changes:**
- `WizardStepPage.ts` — add a diagnostics section (or integrate into the
  reference/details area)
- Accept that the wizard's live lab engine is separate from the main canvas
  engine — diagnostics should be read from the main canvas engine, which is
  accessible via `window` or a shared export from `main.ts`

### Priority 4: Inline Brush Eval verdicts (higher effort)

**Problem:** The wizard shows EvalIntent cards as documentation only. No
verdicts, no signal checking inline.

**Recommendation:** Run the EvalRuntime's intent execution on the wizard's
own lab canvas (or a dedicated small canvas) and display the verdict +
metrics inline. The `EvalRuntime` already supports running a single intent
by id. The wizard would:
1. Spawn a small render canvas per intent (or share the lab canvas)
2. Call `runtime.global.run(intentId, { fast: true })`
3. Display the verdict chip + metrics table + checks list

**What changes:**
- `EvalIntentPanel.ts` — add a "Run inline" button that creates a lightweight
  EvalRuntime on the wizard's lab engine, runs the intent, and renders results
- The lab's `createTuningLab` already has a private engine; sharing it avoids
  creating yet another WebGL context

### Priority 5: Unify the tuning control surface (long-term)

**Problem:** The wizard's declard `TuningControl` widgets (`slider`, `select`,
`toggle`, `color`) are all documented but `wired: false` for anything beyond
the live lab strips. The Brush Settings panel (`brush-settings-panel.ts`)
has real wiring to the main canvas engine's brush definition.

**Recommendation:** Merge the wizard's control surface with the Brush Settings
panel. When a wizard step declares `controlGroups`, wire the controls to the
same `workbench.getBrush(id)` → mutate → `workbench.updateBrush()` path the
Brush Settings panel uses. This makes the wizard controls live rather than
documentation-only.

**What changes:**
- Replace the control-rendering placeholder in `WizardStepPage.ts` with the
  actual widget rendering from `brush-settings-panel.ts`
- Connect `setTunedConfigValue()` calls to real brush mutations on the
  main canvas engine

### Priority 6: Expose watercolor QA tests (medium effort)

**Problem:** The watercolor paper integration tests and polish QA tests
(`apps/demo/src/qa/watercolor-paper-qa.test.ts`,
`apps/demo/src/qa/watercolor-polish-phase4-qa.test.ts`) are vitest-only.

**Recommendation:** Surface these as PSQA-style inline scenarios on the
relevant wizard steps. Each integration test that uses the mock renderer
can be wrapped in a `runScenario`-compatible function and added to the
PSQA scenario registry. Then the wizard would automatically pick them up
via `tuning-step-psqa-map.ts`.

---

## 5. What Would Need to Change

### Architecture changes

The core tension is that the wizard is a **thin UX layer** over existing
infrastructure, but the existing panels were built independently. To make
the wizard the single place for tuning + manual QA:

1. **Extend `WizardStepPage.ts` to host embedded panels** — not just
   deep-link cards. This means the wizard needs access to:
   - The EvalRuntime (for inline intent execution)
   - The render harness (for inline visual tests)
   - The main canvas engine diagnostics (for perf stats)
   - The Brush Settings panel's mutation path

2. **Share WebGL contexts** — Currently each panel creates its own engine +
   renderer (main canvas, visual tests canvas, eval canvas, tuning lab
   canvas). Adding more inline canvases would exhaust GPU resources. Either:
   - Reuse the wizard's lab canvas for inline eval + visual-tests rendering
   - Create a shared "QA canvas pool" that panels borrow from

3. **Unify the data model** — The wizard's `TuningSessionState` covers step
   statuses/notes/QA/scenarios/config/variants. The Brush Eval's
   `ReportPayload` covers intent results/verdicts/metrics/screenshots. The
   PSQA harness covers assertion results/thumbnails/metrics. A consolidated
   state model would need to hold all three.

### File changes needed per recommendation

**P1 — Wire debug overlays:**
- `tuning-types.ts` — mark overlay ids as `wired: true`
- `EngineTuningWizard.ts` — bridge `state.get().enabledOverlays` to engine
  overlay toggles (e.g. `engine.setOverlay(id, enabled)` or CustomEvents to
  main.ts)

**P2 — Embed visual-tests thumbnails:**
- `VtestRowPanel.ts` — add `HTMLCanvasElement` per row, call
  `drawStrokeInCell` from render-harness
- `tuning-labs.ts` may need to register these as additional lab strips

**P3 — Surface diagnostics:**
- `WizardStepPage.ts` — add diagnostics section, poll via
  `requestAnimationFrame` loop reading from a shared engine reference
- `main.ts` — expose the main engine (or its diagnostics handle) to the wizard

**P4 — Inline Brush Eval:**
- `EvalIntentPanel.ts` — add `EvalRuntime` integration, "Run inline" button
- May need a shared canvas or reuse the lab canvas

**P5 — Unify controls:**
- `WizardStepPage.ts` — replace `wired: false` control rendering with real
  widget bindings to `brush-settings-panel.ts`'s mutation path
- `tuning-types.ts` — controls need an `apply` callback (like `LabControl`
  already has in `lab-types.ts`)

**P6 — Watercolor QA:**
- `qa/paint-source-scenarios.ts` — wrap watercolor paper/polish QA tests as
  PSA-compatible scenarios
- `tuning-step-psqa-map.ts` — add mappings for the relevant wizard steps

### What stays separate

Some panels should remain independent because their purpose diverges from
the wizard's "tune + validate + export" workflow:

- **Cursor Preview** — UX affordance for the Canvas tab, not a QA tool
- **Brush Settings Panel** — fine-grained brush authoring, orthogonal to
  the wizard's guided tuning workflow (though the wiring overlap noted in
  P5 should be resolved)
- **Coloring Page Region Test** — deep region-map debugging with its own
  engine instance; specialized enough to warrant its own tab
- **Core unit/integration tests** — these are CI-level tests, not interactive
  QA surface

---

## Summary

| Panel | In Wizard? | Should Consolidate? | Difficulty |
|---|---|---|---|
| Brush Eval (intents + signals) | Deep-link only | Partially (inline verdicts) | Medium |
| Visual Tests (5-tile grid) | Deep-link only | Partially (inline thumbnails) | Medium |
| PaintSource QA (assertions) | Inline (subset) | Already done | — |
| Diagnostics overlay (FPS/memory) | No | Yes, add section | Low |
| Brush Settings (live controls) | No | Yes, wire controls | High |
| Debug overlays (stroke-path, etc.) | Unwired | Yes, flip wired flag | Low |
| Watercolor QA tests (vitest) | No | Yes, wrap as scenarios | Medium |
| Coloring Page Region Test | No | Keep separate | — |
| Cursor Preview | No | Keep separate | — |
| Core unit/integration tests | No | Keep separate | — |
