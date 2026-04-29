# Engine Tuning Wizard

The **Engine Tuning Wizard** is a designer-facing, web-based tuning,
debug, and QA workflow for the entire drawing engine. It lives inside
the Vercel demo and is the place to tune visually, validate behavior,
capture notes, and export precise configs / prompts back to Codex.

## Why it exists

Codex Web has no local environment. Without a hosted, designer-grade
tuning surface, the user can only tune by guessing parameters in
prose and hoping Codex applies them correctly. The wizard replaces
that loop with one consolidated workflow:

> learn → tune → validate → debug → run combined confidence tests →
> export a Codex-ready handoff.

It is intentionally a **demo / dev-tool UX layer**. It does not change
core rendering semantics or add new engine features. It reuses the
existing engine, demo APIs, visual tests, and PaintSource QA
infrastructure.

## How to open it

1. Run the demo locally (`pnpm run demo`) or open the Vercel preview.
2. Click the **Engine Tuning Wizard** tab on the top tab bar.

The wizard is mounted lazily on first open so it does not affect
non-wizard tabs.

## Workflow overview

```
Phase 1 — Individual systems
Phase 2 — Interactions
Phase 3 — Combined confidence tests
Phase 4 — Final review / export
```

The side nav lists every step grouped by phase. The center pane
renders the active step with a consistent template:

- header (title, plain-English summary, pipeline-stage badge)
- explanation (why it matters, what to look for, ideal result, common
  failure signs)
- live tuning controls
- focused QA checklist
- contextual debug overlays
- per-step notes
- step-decision buttons

Every step takes one of these statuses:

```
not_started | in_progress | passed | warning | failed
needs_revisit | complete
```

Status pills in the side nav reflect those values at a glance.

## How statuses work

- **passed / complete** — system behaves as expected.
- **warning** — works but has caveats; included in Codex handoff.
- **failed** — broken; included in the bug report export.
- **needs_revisit** — flagged for follow-up.

QA checks inside a step have their own four-way state:
`unchecked | pass | warning | fail`. They contribute to the bug
report and to the JSON export, but the step's own status is
independent — you can mark a step "passed" with a single
known-warning QA item, for example.

## Pipeline coverage

Every step is tagged with a pipeline-stage badge from the canonical
pipeline:

> **Coverage × PaintSource × Constraint × Material × Composite ×
> History** plus **Surface** for paper.

Phase 1 walks each stage. Phase 2 pairs stages that historically
collide (PaintSource + texture, watercolor + paper, etc.). Phase 3
runs combined "boss-fight" scenarios that exercise the entire
pipeline at once.

## Combined confidence tests

The wizard ships with the following combined scenarios:

1. **Rainbow watercolor on rough paper grain**
2. **Two-tone stamp watercolor with custom tip**
3. **Region fill + constrained brush**
4. **Document pattern + document brush texture**
5. **Stroke rainbow + per-stroke texture**
6. **Max complexity boss fight**

Each scenario card lists `expectedBehavior`, `failureSigns`,
`recommendedOverlays`, and a status selector. Where a scenario maps
to an existing PaintSource QA scenario, the **Run scenario** button
delegates to that harness; otherwise the scenario is marked manual
and the user replays it on the canvas tab and marks pass / fail.

## Persistence

State persists in `localStorage` under the key
`drawtopia.tuningWizard.v1`. Persisted fields:

- active step id
- step statuses
- per-step QA results
- per-step notes
- scenario results (status + notes)
- tuned config map
- saved variants
- per-overlay enabled flags

Persistence is best-effort: a quota error or disabled storage falls
through silently. The wizard still works in-memory for the rest of
the session.

## Exporting to Codex

The export panel (Phase 4) provides four copy buttons:

- **Copy JSON report** — full structured session, including step
  statuses, QA results, notes, scenario results, tuned config, saved
  variants, and environment info.
- **Copy Codex prompt** — paste-ready Markdown prompt with summary,
  tuned config (as JSON), step statuses by phase, combined QA, notes,
  and the standard command suite Codex should run.
- **Copy bug / debug report** — Markdown report focused on warning /
  failed scenarios and steps. Each entry includes scenario id,
  systems covered, expected behavior, failure signs, recommended
  overlays, user notes, exact config, and repro steps.
- **Copy TS preset snippet** — TypeScript snippet exporting the
  current `tunedConfig` so Codex can splice it into the relevant
  preset.

All exports use `navigator.clipboard.writeText`. If clipboard access
is denied (e.g. headless browser), the export falls back to a
read-only textarea the user can manually copy from.

## Adding a new tuning step

Steps are declarative data. To add a step:

1. Open the file matching the step's phase under
   `apps/demo/src/tuning/`:
   - `tuning-steps-individual.ts`
   - `tuning-steps-interaction.ts`
   - `tuning-steps-combined.ts`
   - `tuning-steps-export.ts`
2. Append a `TuningStep` object to the exported array. Every step
   needs a stable `id`, a `phase`, a `stage`, a summary, why-it-
   matters / what-to-look-for / ideal / common-problems lists, an
   array of control groups, an array of scenario refs, an array of
   QA checks, and an array of debug overlays.
3. The step automatically appears in the side nav and renders through
   the standard step template; no UI changes required.

## Adding a new combined scenario

Scenarios live in `apps/demo/src/tuning/tuning-scenarios.ts`.

1. Append a `TuningScenario` to `TUNING_SCENARIOS`. Pick the right
   `category` (`focus`, `interaction`, `combined`, `boss`).
2. If the scenario already has a wired harness, point `delegate` at
   it (`{ kind: 'paint-source-qa', scenarioId: ... }`). Otherwise
   set `delegate: { kind: 'manual' }` and the user marks pass / fail
   manually.
3. Reference the new scenario id from any step's `scenarios` array.

The unit test
`apps/demo/src/tuning/tuning-steps.test.ts` enforces that every
step's scenario refs resolve and that all paint-source-qa delegates
point at known scenario ids.

## Limitations of V1

- Live tuning controls capture and persist values into `tunedConfig`
  but do not yet drive the host engine — the user still tunes the
  canvas tab manually and the wizard records the chosen values for
  the Codex handoff. Controls explicitly marked `wired: false` are
  rendered as documented placeholders.
- Debug overlays are listed per step but most are not yet wired into
  the host renderer. The wizard tracks which overlays the user wants
  enabled and includes them in the bug report so Codex knows which
  overlays the next investigation needs.
- Scenario delegates only support the in-memory PaintSource QA
  harness for now. Visual-tests and manual scenarios surface a status
  message and require the user to replay on the corresponding tab.
- No screenshot diffing in this PR. The PaintSource QA harness
  already produces thumbnails / metrics; the wizard surfaces them via
  the existing PaintSource QA tab when desired.

## Related docs

- [`docs/paint-application-pipeline.md`](./paint-application-pipeline.md)
- [`docs/paint-source-strokes.md`](./paint-source-strokes.md)
- [`docs/paint-source-qa.md`](./paint-source-qa.md)
- [`docs/constraints.md`](./constraints.md)
- [`docs/region-maps.md`](./region-maps.md)
- [`docs/watercolor-parity.md`](./watercolor-parity.md)
