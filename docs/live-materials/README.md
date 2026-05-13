# Live Materials UX + QA

This folder defines the user-experience North Star and AI-led build process for **Live Material** brushes: watercolor, oil, acrylic, and future smudge/paint materials.

The purpose is to keep material work grounded in visible behavior instead of broad technical guesses.

## Read in this order

1. [`ux-north-star.md`](./ux-north-star.md) — what a Live Material brush is, how watercolor/oil/acrylic differ, and which existing engine concepts must be reused.
2. [`property-behavior-reference.md`](./property-behavior-reference.md) — property-by-property expectations for flow, load, body, height, wetness, pickup, smear, texture, pressure, speed, layering, lighting, and more.
3. [`oil-acrylic-ux-matrix.md`](./oil-acrylic-ux-matrix.md) — the scenario matrix for what users should see across flow/load/body/wetness/surface states.
4. [`ai-visual-qa-strategy.md`](./ai-visual-qa-strategy.md) — how the AI builder should build with deterministic scenarios, screenshots, debug overlays, and staged acceptance checks.
5. [`phase-gates-and-review-checklist.md`](./phase-gates-and-review-checklist.md) — strict phase gates, PR evidence requirements, and anti-drift review rules.
6. [`builder-handoff.md`](./builder-handoff.md) — paste-ready instructions for Hermes/Codex/Claude to start with docs + QA infrastructure before implementation.
7. [`prompts/01-build-live-material-qa-infrastructure.md`](./prompts/01-build-live-material-qa-infrastructure.md) — the strict first implementation prompt. Use this before asking any AI builder to write code.

## Production engine research

These docs connect the UX/QA North Star to the current production engine and the
recommended implementation path:

- [`current-engine-reuse-audit.md`](./current-engine-reuse-audit.md) - current production paint pipeline audit and reuse/build-new recommendations.
- [`production-engine-architecture.md`](./production-engine-architecture.md) - proposed Live Material router/pipeline architecture and module boundaries.
- [`material-state-model.md`](./material-state-model.md) - material layer state, channel, history, serialization, and memory model.
- [`production-implementation-roadmap.md`](./production-implementation-roadmap.md) - phased production plan with tests and screenshot gates.
- [`production-risk-register.md`](./production-risk-register.md) - anti-drift risks, detection rules, and review checklist.
- [`watercolor-alignment-plan.md`](./watercolor-alignment-plan.md) - how watercolor can stay stable now and align later if safe.

## Core principle

Do not ask the AI to “build oil and acrylic” in one broad pass.

Ask it to make one screenshoted scenario match one expected visible behavior, then protect that behavior with regression tests before moving to the next scenario.

```text
Define expected visible behavior
→ generate deterministic scenario
→ render in the demo/browser
→ capture screenshot/debug overlays
→ compare to expectation
→ tune one property/system
→ re-run
→ only then build the next layer
```

## Non-negotiables

- `PaintSource` remains the canonical incoming color/content model.
- Brush texture/custom tip remains coverage/deposit modulation only; it must not recolor paint.
- Canvas/surface texture is a separate document/layer surface input. It should be configurable independently from brush texture so QA scenarios can vary flow/load without accidentally varying the receiving tooth.
- Shape, spacing, smoothing, pressure, tilt, jitter, constraints, and preview/final parity are existing strengths and should be reused.
- Watercolor is already a Live Material family and should be treated as the architectural proof pattern, not copied blindly into oil/acrylic behavior.
- Oil/acrylic must be built as sibling material behaviors, not siloed renderers.
- UX expectations come before implementation.
- Visual tests and screenshots must be created before or alongside every material behavior.

## Phase safety

The work must proceed through phase gates:

```text
Phase 1 — QA infrastructure only
Phase 2 — blank canvas deposit
Phase 3 — body, height, and lighting
Phase 4 — oil surface interaction
Phase 5 — acrylic surface interaction and lifecycle
Phase 6 — oil vs acrylic comparisons
Phase 7 — combined boss fights
```

Do not skip directly to Phase 4+ behavior without passing earlier screenshot-based gates.
