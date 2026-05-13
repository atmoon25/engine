# Production Risk Register

This register captures architecture risks for production Live Materials and the
rules reviewers should use to prevent drift. It applies to oil, acrylic,
watercolor alignment, and future material families.

## Anti-Drift Rules

- PaintSource remains the canonical incoming visible color/content model.
- Brush texture and custom tips modulate coverage, deposit, contact, pickup, or
  smear contact only. They must not recolor paint.
- Surface/canvas/paper texture belongs to the receiving layer or document
  surface, not to brush texture.
- Production oil/acrylic behavior must live in engine/material/renderer paths,
  not in QA renderers.
- Preview and final commit must share material logic and state.
- Material state changes must be undoable, redoable, and save/loadable before
  behavior depends on them.
- Unsupported material features must reject or report explicit degradation. No
  hidden fallback.
- Watercolor behavior is a stability boundary until a dedicated alignment PR.
- Every behavior PR needs screenshot evidence from the real production engine
  once that behavior is implemented.

## Risk Table

| Risk | Why it matters | How to detect it | How to prevent it | Guards |
| --- | --- | --- | --- | --- |
| Building another demo-only renderer | The project already has deterministic QA renderers. A second fake path would not give users real engine behavior. | New oil/acrylic logic appears only under `apps/demo/src/qa/live-material` or screenshot scripts. Production stroke tests do not exercise it. | Require production engine tests and route through `packages/core` plus renderer APIs before claiming behavior. Keep QA renderers as references. | PR checklist, production integration tests, screenshots from real engine output. |
| Merging material behavior into PaintSource | PaintSource is an input model, not material state. Overloading it would break gradients/patterns and future materials. | New PaintSource fields mention height, wetness, tack, pickup, drying, or material channels. | Keep material state on `material_raster` layers. Convert PaintSource samples into material deposit color at route boundaries. | PaintSource tests, code review, `current-engine-reuse-audit.md`. |
| Brush texture recolors paint | Existing docs and code define brush texture as coverage-only. Recoloring would break user expectations and existing tests. | Texture RGB is sampled for deposited color or pigment hue. Tests show texture color changing output color. | Ignore RGB for brush texture/custom tip except alpha/contact. Use PaintSource for color. | `paint-source-stroke-brush-assets.test.ts`, watercolor texture tests, new oil/acrylic texture tests. |
| Canvas texture confused with brush texture | Surface tooth must be document/layer-fixed; brush texture moves with brush mapping. Mixing them makes QA and UX unpredictable. | Surface response changes when brush texture mapping changes. Layer texture registered through brush asset APIs. | Generalize paper/surface texture store or layer params separately from brush texture. | Watercolor paper texture tests, new oil/acrylic surface texture tests. |
| `stroke-ops.ts` becomes a giant material switchboard | Adding oil/acrylic/smudge branches there will make route behavior fragile and hard to test. | More family-specific branches appear in begin/append/finalize. | Add a route resolver and material pipeline boundary. Keep `stroke-ops.ts` lifecycle-focused. | Phase A route tests and review rule. |
| Breaking preview/final parity | Users notice strokes changing on pen-up. History may capture different state than preview. | Multi-batch strokes preview one color/height/workability and finalize to another. | Use temporary material stroke tiles as the source for both preview and commit. Mirror PaintSource paint-aware cache design. | Existing PaintSource parity tests, new material preview/final parity tests. |
| Breaking watercolor | Watercolor is the strongest existing production material precedent and has broad tests. | Existing watercolor integration or renderer tests fail. Visual output changes without a watercolor migration PR. | Preserve watercolor route and renderer behavior until Phase K. Add route wrappers only with parity tests. | Existing watercolor tests and before/after screenshots for migration. |
| Hidden renderer fallback | Silent fallback can make screenshots pass on one machine and fail on another, or collapse material behavior to flat RGBA. | Renderer capability missing but stroke succeeds with simplified output and no diagnostic. | Gate material features through explicit capabilities and `unsupported_feature` errors or documented degradation. | Capability tests, renderer capability reports, PR checklist. |
| Impossible undo/redo | Material behavior that mutates height/wetness/workability without history cannot be shipped safely. | Undo restores visible RGBA but not material channels; redo produces different future strokes. | Implement material tile deltas before dependent behavior. Transaction visible and material payloads together. | Material history tests, save/load tests, dirty tile no-op tests. |
| Memory blowups | Full-layer multi-channel material textures can exceed budgets quickly. | Material state allocated for entire canvas or all channels up front. Memory stats omit material state. | Sparse tiles, channel-on-demand allocation, packed formats, debug on demand, memory stats. | Memory stat tests, large-canvas smoke tests, history byte budget checks. |
| Overbuilding abstraction too early | A broad abstract material framework can slow delivery and harden wrong assumptions. | Phase A adds large interfaces that no implementation uses. Oil/acrylic work blocked on generic framework details. | Keep Phase A to route resolution and behavior-preserving seams. Add abstractions only when two families share real code. | Phase stop conditions, small PR review. |
| Underbuilding and painting into a corner | A quick one-off oil path can make acrylic/smudge/history/watercolor alignment hard later. | Oil/acrylic code bypasses route, history, material state, or PaintSource contracts. | Build the minimum shared state/history/router first, then family modules. | Roadmap phases B-C-D, architecture docs, route tests. |
| Visual metrics pass while screenshots look wrong | Metrics can be gamed or miss perceptual failures. | QA says pass but evidence screenshots show wrong texture, edge, height, or family distinction. | Require screenshot review plus debug overlays. Use metrics as prompts, not sole acceptance. | `ai-visual-qa-strategy.md`, screenshot requirements per phase. |
| Production output drifts from QA references | QA renderers are acceptance targets. If production ignores them, phases lose meaning. | Production scenarios lack side-by-side evidence against QA references. | Keep QA renderers as golden references until production output replaces each behavior with evidence. | Phase H comparison plan, screenshot scripts. |
| Public API churn before behavior exists | Changing public APIs early increases migration cost without user value. | Engine API changes appear in Phase A/B without behavior need. | Keep early route/state work internal. Document proposed APIs before implementing them. | API review, semver/change-log review if applicable. |
| Non-deterministic material time | Drying/tack/workability tests and save/load become flaky. | Tests require wall-clock sleeps or produce different lifecycle state per run. | Use deterministic material clock in tests and serialize time state where behavior depends on it. | Lifecycle tests, deterministic tick harness. |

## Review Checklist

For every future Live Material PR, reviewers should ask:

- Does this PR change PaintSource semantics? If yes, stop.
- Does any brush texture/custom tip RGB affect color? If yes, stop.
- Does material state live on `material_raster` layers? If no, stop unless the PR
  is Phase A docs/types only.
- Are unsupported features rejected or explicitly degraded?
- Does preview use the same material calculation/state as final?
- Are material channel changes included in undo/redo before behavior depends on
  them?
- Does save/load preserve state needed for future strokes?
- Are existing PaintSource and watercolor tests still passing?
- Is this production behavior or QA reference behavior clearly labeled?
- Are screenshots and debug views from the real engine when behavior changes?
- Does the PR have a clear phase stop condition?

## Required Test Families By Risk

PaintSource and coverage:

- Preserve existing PaintSource sampling, preview/final, custom tip, texture, and
  constraint tests.
- Add oil/acrylic equivalents before material deposit claims.

Watercolor:

- Run existing watercolor tests for any route or renderer changes.
- Require screenshot parity for any watercolor migration.

Material state:

- Material tile allocation/default tests.
- Material tile history apply/undo/redo tests.
- Dirty tile and no-op suppression tests.
- Save/load version tests.

Renderer:

- Capability gate tests.
- Memory stat tests.
- Debug view generation tests.
- CPU/GPU parity tests once GPU acceleration exists.

QA evidence:

- Focused screenshots for each scenario.
- Debug overlays tied to real material channels.
- Side-by-side production vs QA reference where available.

## Stop Conditions

Stop a PR and split it if:

- It implements a material behavior and changes routing/history/renderer
  architecture at the same time without tests isolating each part.
- It changes watercolor while implementing oil/acrylic.
- It mutates material channels without undo/redo.
- It adds screenshots that are not backed by production engine output for the
  behavior being claimed.
- It requires hidden fallback to pass on common renderer capabilities.

## Human Review Required

These decisions should not be made implicitly inside implementation PRs:

- Exact material channel formats and precision.
- Material history payload shape.
- Surface texture registry design for oil/acrylic.
- Whether acrylic/oil share one base behavior module or two separate modules
  with shared utilities.
- When lifecycle ticks produce history entries.
- Whether watercolor material state should be migrated before or after
  oil/acrylic are production-ready.
