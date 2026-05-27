# Phase 3 Plan - Substrate QA Harness

## Goal

Build a trustworthy QA harness before production substrate visuals. The harness must catch tiling/grid artifacts, expose physical channels, support deterministic screenshot automation, and avoid PR 108/109's misleading QA outcomes.

## Architectural Options

| Option | Approach | Pros | Cons | Primary Risks |
| --- | --- | --- | --- | --- |
| A | Unit tests on substrate generation only | Fast and deterministic; good for histograms and seam metrics | Cannot prove blank-page beauty or visual artifacts | A visually bad substrate can pass numeric tests |
| B | Screenshot-only QA board | Catches visible artifacts and reviewer concerns | Flaky without deterministic setup; hard to diagnose channel errors | Aesthetic screenshots can hide wrong physical channels |
| C | Layered QA: metrics + debug channels + screenshots | Catches numeric, channel, and visual regressions; strongest peer-review evidence | More infrastructure; requires new QA scenarios and capture script | Harness itself can become complex if it tries to implement substrate behavior |

## Selected Approach

Use **Option C: layered QA**.

Substrate QA should produce three evidence types for each surface:

- **Metrics**: seam energy, autocorrelation grid score, histogram stats.
- **Debug views**: height, absorbency, tooth, weave, and visual tint/relief.
- **Screenshots**: blank page and painted probe rows.

## Implementation Steps

1. Add pure metrics utilities in `apps/demo/src/qa/substrate/substrate-metrics.ts`.
   - `measureEdgeSeamEnergy(pixels, width, height)` asserts opposite edges are not visibly discontinuous for wrapped sources.
   - `measureGridAutocorrelation(channel, width, height, periods)` returns peak scores at candidate periods.
   - `measureChannelHistogram(channel)` returns min/max/mean/stdDev/p01/p99.
   - Unit test assertions:
     - smooth paper height stddev `< 0.12`.
     - cold press tooth stddev `> smooth tooth stddev`.
     - fine canvas weave autocorrelation has directional signal but no square grid spike above configured threshold.

2. Add QA scenario types in `apps/demo/src/qa/substrate/substrate-qa-types.ts`.
   - `SubstrateQAScenario`
   - `SubstrateQAResult`
   - `SubstrateDebugView`
   - `SubstrateMetricPacket`

3. Add scenario registry in `apps/demo/src/qa/substrate/substrate-scenarios.ts`.
   - Initial ids:
     - `substrate-smooth-paper-blank`
     - `substrate-cold-press-blank`
     - `substrate-fine-canvas-blank`
     - `substrate-channel-debug`
     - `substrate-grid-artifact-sweep`
   - Each scenario can return `not_implemented` until Phase 4, but metrics utilities must be real.

4. Add browser global in `apps/demo/src/qa/substrate/substrate-global.ts`.
   - `window.__SUBSTRATE_QA__.listScenarios()`
   - `window.__SUBSTRATE_QA__.runScenario(id)`
   - `window.__SUBSTRATE_QA__.runAll()`
   - `window.__SUBSTRATE_QA__.captureScenario(id)`
   - Test assertion: `runAll()` resolves and every registered scenario returns `status` in `pass | warning | fail | not_implemented`.

5. Add a minimal demo panel in `apps/demo/src/ui/substrate-qa-panel.ts`.
   - Use the existing QA panel style conventions.
   - Show scenario id, status, metrics JSON, and debug canvas placeholder.
   - Do not add a separate drawing engine or alternate canvas semantics.

6. Add capture script `scripts/capture-substrate-tests.mts`.
   - Follow the pattern of `scripts/capture-live-material-tests.mts`.
   - Output to `screenshots/substrate/<timestamp>/`.
   - Capture each scenario card and write `report.json`.
   - Add root script: `"capture:substrate-tests": "node --experimental-strip-types scripts/capture-substrate-tests.mts"` or tsup equivalent if imports require bundling.

7. Add unit and registry tests.
   - `apps/demo/src/qa/substrate/substrate-metrics.test.ts`
   - `apps/demo/src/qa/substrate/substrate-scenarios.test.ts`
   - Assertions:
     - duplicate ids reject/fail test.
     - every scenario includes `expected`, `debugViews`, and `failureSigns`.
     - metric helpers detect a synthetic checkerboard as grid artifact.
     - metric helpers do not flag seeded blue-noise-like data at the same threshold.

8. Add renderer debug-view planning hooks only if needed.
   - Do not implement substrate rendering yet.
   - Define expected future debug view names in `docs/material-engine/substrate-qa.md`.

## Acceptance Criteria

- Substrate QA registry exists and is test-covered.
- Metrics catch synthetic seam/grid failures.
- Screenshot capture command exists and can produce diagnostic cards.
- Debug view names are standardized before substrate rendering.
- No production substrate visual path is introduced in this phase.

## Verification Commands

```sh
pnpm --filter @drawtopia/engine-demo test -- substrate
pnpm --filter @drawtopia/engine-demo test
pnpm -r --filter "./packages/**" run typecheck
pnpm run capture:substrate-tests
```

## Files That Will Change

- `apps/demo/src/qa/substrate/substrate-metrics.ts`
- `apps/demo/src/qa/substrate/substrate-metrics.test.ts`
- `apps/demo/src/qa/substrate/substrate-qa-types.ts`
- `apps/demo/src/qa/substrate/substrate-scenarios.ts`
- `apps/demo/src/qa/substrate/substrate-scenarios.test.ts`
- `apps/demo/src/qa/substrate/substrate-global.ts`
- `apps/demo/src/ui/substrate-qa-panel.ts`
- `apps/demo/src/main.ts`
- `scripts/capture-substrate-tests.mts`
- `package.json`
- `docs/material-engine/substrate-qa.md`

## Known Risks And Mitigations

| Risk | Mitigation |
| --- | --- |
| Numeric metrics pass while image looks bad | Require screenshots and human review notes for Phase 4 acceptance |
| Screenshots are flaky | Run demo with `?deterministic=1`, fixed viewport, fixed DPR, seeded generation |
| QA panel becomes a parallel product surface | Keep it diagnostic only; production proof remains main Canvas once visuals exist |
| Harness duplicates renderer logic | Metrics operate on generated source/debug buffers, not a separate production renderer |

## Dependencies On Other Phases

- Depends on Phase 2 design.
- Blocks Phase 4 production prototype.
- Feeds Phase 6 crayon and Phase 7 watercolor parity evidence.

