# Substrate QA Harness

The Substrate QA harness provides a structured framework for validating
substrate material rendering in the Drawing Engine. It is modelled on the
existing Live Material QA harness and follows the same pattern: types,
scenarios, metrics, harness, global API, and capture scripts.

## QA architecture

The harness is composed of four layers:

### Metrics layer (`substrate-metrics.ts`)

Pure functions that operate on raw pixel arrays to measure rendering quality:

- **`measureEdgeSeamEnergy`** — computes the ratio of edge-adjacent gradient
  magnitude to within-tile gradient magnitude. High values indicate visible
  seams at tile boundaries.
- **`measureGridAutocorrelation`** — computes 2D autocorrelation and returns
  the maximum secondary peak amplitude as a fraction of the central peak.
  Values above 0.3 suggest visible tiling patterns.
- **`measureChannelHistogram`** — returns min, max, mean, and stddev for a
  float channel. Used to validate that height/tooth channels have plausible
  value distributions.
- **`makeCheckerboardTestPattern`** — creates an 8×8 checkerboard grid for
  testing autocorrelation detection.
- **`makeBlueNoiseLikeTestPattern`** — creates a seeded pseudo-random pattern
  as a non-gridded control.

### Scenario registry (`substrate-scenarios.ts`)

Defines 5 scenarios that specify surface types, debug channels, expected
behaviours, and failure signs:

| Scenario ID | Surface | Debug Channel |
|---|---|---|
| `substrate-smooth-paper-blank` | smooth-paper | beauty |
| `substrate-cold-press-blank` | cold-press | beauty |
| `substrate-fine-canvas-blank` | fine-canvas | beauty |
| `substrate-channel-debug` | cold-press | height |
| `substrate-grid-artifact-sweep` | cold-press | height |

### Harness (`substrate-harness.ts`)

Exports `listScenarios()`, `runScenario(id)`, and `runAll()`. In Phase 3,
all scenarios return `status: 'not_implemented'` and `metrics: null`.
Phase 4 will populate these with real renderer output.

### Global API (`substrate-global.ts`)

Installs `window.__SUBSTRATE_QA__` so Playwright scripts (e.g., the capture
script) can drive the harness through the browser console.

### Capture script (`scripts/capture-substrate-tests.mts`)

A Playwright script that opens the demo app, calls `__SUBSTRATE_QA__.runAll()`,
captures screenshots, and writes a `report.json` to `screenshots/substrate/`.

## Debug view names

Six substrate debug channels are defined for future rendering phases:

| Channel | Description |
|---|---|
| `height` | Surface height displacement map |
| `absorbency` | How readily the surface accepts paint |
| `tooth` | Micro-texture grain that catches dry/dragged strokes |
| `weave` | Directional thread or fibre pattern |
| `beauty` | Full lit composite of all surface channels |
| `exaggerated-beauty` | Amplified beauty channel for inspection |

## Metric failure thresholds

Each scenario may specify thresholds that, when exceeded, indicate a quality
failure:

- **`seamEnergyRatio`** — edge-to-interior gradient ratio; higher values
  mean visible seams.
- **`gridAutocorrelationMax`** — maximum allowed autocorrelation peak; values
  above this indicate repeating tiling patterns.
- **`channelStddevMin`** / **`channelStddevMax`** — bounds on channel
  standard deviation to ensure plausible surface variation.

## How Phase 4 will populate scenarios

Phase 4 will wire the production substrate renderer (surface generation,
smooth paper, cold press, fine canvas) into the harness. Each scenario will
then produce a rendered canvas, extract per-channel data, and run the metrics
functions to populate `SubstrateMetricPacket` with real values. Scenarios
will transition from `not_implemented` to `pass`, `warning`, or `fail` based
on metric thresholds.

## How to run

```bash
# Terminal A: start the dev server
pnpm demo

# Terminal B: run unit tests
pnpm --filter @drawtopia/engine-demo test -- src/qa/substrate/

# Terminal B: capture screenshots (requires dev server running)
pnpm capture:substrate-tests
```

Screenshots are written to `screenshots/substrate/` with a `report.json`
summarising each scenario's status.

## Known limitations

- All scenarios return `status: 'not_implemented'` until Phase 4 renders
  actual substrate surfaces.
- The capture script captures the full page rather than individual scenario
  diagnostic cards, since no dedicated substrate QA UI exists yet.
- Metric functions are unit-tested with synthetic patterns but have not
  been validated against production-renderer output.

## Phase 3 Review Readiness

Phase 3 prepares the review infrastructure for Phase 4. Current state:
- All scenarios return status 'not_implemented' — no substrate rendering exists yet
- The QA review board is functional but shows placeholders
- Metrics utilities are tested and working (8/8 tests pass)
- Capture script is ready but captures placeholder cards
- Manual review rubric: docs/material-engine/substrate-manual-review-rubric.md
- LLM review rubric: docs/material-engine/substrate-llm-review-rubric.md

Phase 4 will populate scenarios with real rendered substrate visuals.

## Phase 4 Gate

Phase 4 may NOT be approved unless:
- [ ] capture:substrate-tests produces real rendered substrate screenshots
- [ ] metrics are populated (not null)
- [ ] Austin can manually review screenshots using the rubric
- [ ] GPT-5.5/vision reviewer can inspect artifacts using the rubric
- [ ] Beauty screenshots pass subjective review
- [ ] Anti-grid metrics pass objective thresholds
- [ ] No "not_implemented" status in final review
