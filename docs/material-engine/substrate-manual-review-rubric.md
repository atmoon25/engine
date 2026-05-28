# Substrate Manual Review Rubric

## How to Run

1. Start the demo: `pnpm --filter @drawtopia/engine-demo dev`
2. Run capture: `pnpm capture:substrate-tests`
3. Open screenshots from `screenshots/substrate/`

## Where Screenshots Are Saved

`screenshots/substrate/`
- `overview.png` — full substrate QA board
- `<scenarioId>.png` — individual scenario card (e.g. `substrate-smooth-paper-blank.png`)

## What Is Automatic vs Human-Reviewed

| Check | Automatic (metrics) | Human review |
|-------|-------------------|--------------|
| Grid/tiling artifacts | measureGridAutocorrelation | Visual inspection |
| Seam energy | measureEdgeSeamEnergy | Visual inspection |
| Channel histogram ranges | measureChannelHistogram | N/A — automated |
| Blank-page beauty | N/A | Visual inspection |
| Paper/canvas realism | N/A | Visual inspection |
| Channel independence | N/A | Visual comparison |

## How to Review

1. Open `overview.png` — scan all scenarios at once
2. Open each individual scenario screenshot
3. Compare against expected/failureSigns listed on the card
4. Mark each scenario pass/warning/fail

## Blocker Criteria (Fail)

- Visible grid patterns or repeating tiles
- Obvious tiling seams at boundaries
- Paper looks like procedural noise, not real paper
- Canvas looks like a checkerboard grid, not woven threads
- Pixelation or blur at 100% zoom
- Beauty mode looks harsh, contrasty, or distracting
- Surfaces are not visually distinguishable from each other
- Debug channels all look identical (not truly independent)

## Pass Criteria

- Blank paper looks beautiful before any strokes
- Smooth paper is subtle but not sterile or plastic
- Cold press paper has believable irregular formation
- Fine canvas has woven character without grid repetition
- Debug channels reveal meaningful, distinct data
- Beauty mode and debug modes are clearly different
- No artifacts hidden by brush strokes

## How to Record

Record your verdict in:
- Human review notes on the scenario card
- Set review status to pass/warning/fail
