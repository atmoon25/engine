# Brush evaluation system

This repo ships a reusable brush-evaluation system that takes a
documented intention for a brush setting, renders real strokes with the
actual engine, extracts per-tile pixel metrics, runs structured checks,
and produces a clear report. It works two ways:

1. A visible **Brush Eval** tab in the demo that a human can open and
   inspect manually.
2. A CLI (`pnpm eval:brushes`, `pnpm eval:brushes:fast`) that Codex /
   other automation can run headless.

> Think of it as a productised internal tool, not a hidden dev script.

---

## Quick start

```sh
pnpm install
pnpm run build

# Option A — open it in your browser and click around.
pnpm demo
# then open http://localhost:5174 and click the "Brush Eval" tab.

# Option B — run it from the command line (while `pnpm demo` is running
# in another terminal).
pnpm eval:brushes:fast        # ~1-2 min, reduced tick counts
# or
pnpm eval:brushes              # full tick counts, richer screenshots

# Results land in:
#   eval-artifacts/<timestamp>/report.md
#   eval-artifacts/<timestamp>/metrics.json
#   eval-artifacts/<timestamp>/screenshots/<intentId>/...
#   eval-artifacts/latest           (symlink to the latest run)
```

Open `eval-artifacts/latest/report.md` in any markdown viewer to read
the verdict per scenario with metrics and screenshot paths.

---

## What the system is for

Drawing engines are easy to break in subtle ways — a diffusion tweak
changes how pigment spreads, a Kubelka–Munk coefficient change shifts a
mix's hue, a paper-grain change makes rough-surface strokes look
identical. "Does it still work?" is usually answered by squinting at a
screenshot. That's fragile.

The brush-evaluation system replaces squinting with:

- **Documented intention** in a machine-readable registry.
- **Real render** using the production engine and renderer, not mocks.
- **Extracted metrics** (mean colour, coverage, hue, variance, …) read
  from the layer framebuffer.
- **Signal checks** (monotonic, distinct, coverage, hue-within, …) that
  either pass or fail against the documented intention.
- **A verdict** per scenario: PASS · PARTIAL · FAIL · UNCLEAR.
- **A report** combining intent + render + metrics + verdict, optionally
  reviewed by an AI using the prompt template in the artifact dir.

Screenshots are still produced but they are supporting evidence, not
the source of truth.

---

## Source of truth

| File | Role |
|------|------|
| `apps/demo/src/eval/intent-registry.ts` | Barrel that aggregates all intents |
| `apps/demo/src/eval/intents/*.ts` | One file per section (watercolor-km, wet-pigment, wet-paper, …) |
| `apps/demo/src/eval/types.ts` | Shared `EvalIntent`, `Signal`, `TileMetrics`, `Verdict` types |
| `apps/demo/src/eval/metrics.ts` | Pixel-to-metrics extraction |
| `apps/demo/src/eval/checks.ts` | Signal evaluators (pure functions) |
| `apps/demo/src/eval/verdict.ts` | Roll-up into PASS/PARTIAL/FAIL/UNCLEAR |
| `apps/demo/src/eval/runtime.ts` | Browser-side orchestrator (drives engine + renderer) |
| `apps/demo/src/eval/scenario-renderer.ts` | Renders one intent's row |
| `apps/demo/src/eval/render-harness.ts` | Low-level stroke rendering (shared with visual-tests panel) |
| `apps/demo/src/eval/report.ts` | Markdown + JSON emitters |
| `apps/demo/src/ui/eval-panel.ts` | **Brush Eval** tab UI |
| `scripts/eval-brushes.mts` | Playwright CLI |

Prose-level expectations still live in `docs/watercolor-visual-tests.md`
and `apps/demo/VISUAL_TESTS_SPEC.md`. The intent registry encodes the
same knowledge as checkable signals — when they disagree, update the
registry and the doc together.

---

## The manual (demo) workflow

1. `pnpm demo` (dev server on http://localhost:5174).
2. Click **Brush Eval** in the top tab bar.
3. Left pane: scenarios grouped by section. Click one to select.
4. Main pane shows:
   - documented intention
   - which params vary / stay fixed
   - the 5 sweep values
   - an empty render canvas + metrics placeholder
5. Click **Run scenario**. The panel renders the row, reads per-tile
   pixels, computes metrics, runs checks, and fills in the verdict +
   metrics table + checks list.
6. **Run all** sweeps every intent. Use the **Family filter** dropdown
   to scope to e.g. just watercolor.
7. **Download report** writes the same markdown the CLI produces, so
   you can hand it to an AI reviewer directly from the browser.
8. **Copy JSON** copies the full `ReportPayload` to your clipboard.

Toggle **Fast mode (lower tick counts)** if you're just sanity-checking
— it scales wet-sim tick counts down by ~4× so the run finishes
noticeably faster at the cost of compressed drying progressions.

---

## The CLI (Codex) workflow

1. In terminal A: `pnpm demo` (keep running).
2. In terminal B: `pnpm eval:brushes:fast` or `pnpm eval:brushes`.
3. When the CLI finishes, check `eval-artifacts/latest/`:
   - `report.md` — human-readable summary with per-scenario metrics
     tables, failing checks, and visual review questions.
   - `metrics.json` — the full `ReportPayload` (intents + results).
   - `screenshots/<intentId>/row.png` + `tile-00.png`..`tile-04.png`.
   - `ai-review-prompt.md` — copy-paste prompt for an AI reviewer.
4. Exit code: **non-zero if any scenario verdict is FAIL**. PARTIAL and
   UNCLEAR exit zero but are surfaced in the report summary.

### Filtering runs

```sh
# Watercolor family only
EVAL_FAMILIES=watercolor pnpm eval:brushes:fast

# A specific scenario id
EVAL_SCENARIO=wet-pigment.pigment-load pnpm eval:brushes:fast

# Skip screenshots for the fastest possible run
EVAL_SCREENSHOTS=0 pnpm eval:brushes:fast
```

---

## The AI evaluation loop

Explicit and inspectable:

```
┌─ intent registry ───┐         ┌─ demo tab / CLI ──┐       ┌─ AI reviewer ─┐
│ apps/demo/src/eval/ │────▶    │ render + metrics  │──────▶│ reads report  │
│ intents/*.ts        │         │ + checks + PASS…  │       │ flags issues  │
└─────────────────────┘         └───────────────────┘       └───────────────┘
         ▲                                                             │
         └─────────────── tune intent or engine ───────────────────────┘
```

1. **Read** `apps/demo/src/eval/intent-registry.ts` (or `report.md` for
   a specific iteration).
2. **Adjust** either the engine, a scenario, or the intent — depending
   on what the report shows is wrong.
3. **Run** `pnpm eval:brushes:fast`.
4. **Review** `eval-artifacts/latest/report.md`.
5. Optionally, feed the report + screenshots to an AI using the prompt
   template in `ai-review-prompt.md`. Save the AI response as
   `ai-review.md` in the same artifact directory so each run is a
   self-contained snapshot.

The repo does **not** call the Claude API itself — that's left to the
caller so there's no hidden cost per CLI run and no SDK dependency.

---

## Pass / Fail / Partial / Unclear

| Verdict | Meaning |
|---------|---------|
| `PASS` | Every check passed; render completed; the intent holds. |
| `PARTIAL` | Some checks failed but the intent is tagged with `knownLimitations`, so the failure isn't a new regression. |
| `FAIL` | One or more checks failed and the intent is not tagged with known limitations. |
| `UNCLEAR` | The render itself didn't produce usable output (engine error, no strokes succeeded). Not a tuning question — a plumbing question. |

The CLI exits non-zero only for `FAIL`.

---

## Adding a new evaluated setting

1. **Pick a section + name** that matches the corresponding visual-tests
   row. If there's no existing row, add one to `ROWS` in
   `apps/demo/src/ui/visual-tests-panel.ts`.
2. **Pick a family** (`watercolor`, `stamp`, `path`, `shape`,
   `texture`, `dynamics`, or `composite`) and a stable `id` slug.
3. **Write an `EvalIntent`** in the appropriate `apps/demo/src/eval/intents/<section>.ts`
   file (or create a new one and export from `intent-registry.ts`). Be
   explicit about:
   - What single thing varies across the sweep (`varies`).
   - What stays fixed (`fixed`) — this keeps the diff focused.
   - The 5 sweep values.
   - At least one structured `Signal` (e.g. monotonic luminance, hue
     within a band, coverage inside a range).
   - 2-3 `visualReview` questions a human/AI reviewer can answer just
     by looking at the row.
   - `knownLimitations` only if a failing check is expected (PARTIAL,
     not FAIL).
4. **Run** `pnpm eval:brushes:fast`. If the new scenario comes back
   `UNCLEAR`, the render broke — check the page console. If the
   scenario comes back `FAIL`, decide whether the intent is wrong, the
   thresholds are too strict, or the engine is actually broken.
5. **Commit** the new intent, the updated visual-tests row (if any),
   and an updated `report.md` from a representative `eval-artifacts/`
   run.

---

## Local GPU vs. cloud / headless use

- **Local GPU-backed** (preferred): `pnpm demo` + an open browser
  window. The real GPU is fast and the colour profile is consistent
  with what users will see.
- **Headless / CI / Codex**: `pnpm eval:brushes:fast` drives a
  Playwright chromium with `--use-gl=swiftshader`. The renderer is
  WebGL2 so pure-Node execution isn't viable; Playwright is the seam.
- **Fast mode** is the recommended default for automation. Full mode is
  worth running locally before declaring a tuning change done.

---

## Known limitations

- Wet-sim tick counts in **fast mode** are roughly quartered, so
  drying-over-time sweeps compress into fewer distinguishable steps.
  Verdicts tagged with `knownLimitations` may read `PARTIAL` in fast
  mode and `PASS` in full mode.
- Coverage and variance signals are sensitive to the 170×82 tile
  geometry. Changing `TILE_W`/`TILE_H` in `render-harness.ts` will
  require revisiting thresholds.
- Hue and saturation metrics are noisy near pure-black and
  near-paper-white; those zones get ~0° hue by convention.
- Not every brush family is covered yet — the registry ships all
  watercolor sections plus a representative sample of stamp / path /
  dynamics rows. Add more using the recipe above.
- Screenshot capture can flake on cold cache / slow CI without killing
  the run — metrics + report are the authoritative artefacts. If a
  screenshot is missing, the metrics still land.
- The AI review step itself is not automated in-repo. The CLI produces
  the structured inputs and a prompt template; wiring them to Claude
  or another LLM is the caller's responsibility.
