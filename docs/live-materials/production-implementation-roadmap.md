# Production Implementation Roadmap

This roadmap moves from the current engine to production oil/acrylic Live
Materials without changing PaintSource semantics, brush texture semantics,
watercolor behavior, or existing QA expectations. Each phase should be a small
PR with tests and screenshot evidence where behavior changes.

## Acceptance Test Strategy

The current Live Material QA scenarios in `apps/demo/src/qa/live-material/*` and
`scripts/capture-live-material-tests.mts` are acceptance targets. They are not
the reusable production engine.

First production acceptance scenarios:

- Acrylic blank deposit.
- Oil blank deposit.
- Brush texture/custom tip deposit breakup without recoloring.
- Body/height/lighting.
- Oil pickup/smear/workability.
- Acrylic wet/tacky/dry lifecycle.
- Oil/acrylic side-by-side comparisons.
- Combined boss fights only after earlier phases pass.

How to avoid keeping fake deterministic renderers forever:

- Keep deterministic QA renderers as golden visual references during buildout.
- Add production-backed scenario variants as each material behavior ships.
- Require PR evidence that names whether the screenshot came from QA reference
  rendering or the production engine.
- Retire or freeze reference-only scenarios once production output and debug
  views cover the same behavior.

Production comparison policy:

- Metrics are useful for catching regressions, but screenshots and debug views
  are required for acceptance.
- Production output should be compared against UX expectations and QA reference
  images with tolerances appropriate to the implemented phase.
- Debug views must come from real material channels, not duplicated demo-only
  calculations.
- AI iteration should be judged by final screenshots, focused crops, debug
  overlays, and failure analysis, not by optimizing one metric in isolation.

Required evidence once production behavior changes:

- Final visible screenshot.
- Focused evidence crop for the changed behavior.
- Relevant material debug view, such as color/mass, height, wetness,
  workability, tack/dry, pickup/smear, surface state, or constraint/contact.
- Test names or commands run.
- Explicit confirmation that PaintSource, brush texture, watercolor, and
  existing QA behavior were not changed unless the PR is specifically scoped to
  those areas.

## Phase A: Docs, Types, Router With No Behavior Change

Goal:

- Introduce the production architecture plan and a behavior-preserving route
  decision boundary.

Likely files:

- `docs/live-materials/*`
- `packages/core/src/engine/operations/stroke-ops.ts`
- `packages/core/src/engine/operations/material-routing.ts` (new)
- `packages/core/src/types/*` only if internal route types need a home
- `packages/core/test/engine/operations/*routing*.test.ts` (new)

Implementation notes:

- Extract route resolution into a helper without changing existing behavior.
- Preserve classic, PaintSource, and watercolor paths exactly.
- Keep oil/acrylic routes unsupported unless future material state support is
  present.
- Add tests that route decisions match current behavior and error conditions.

Acceptance scenarios:

- Existing PaintSource tests pass unchanged.
- Existing watercolor tests pass unchanged.
- Existing classic stroke tests pass unchanged.

Tests:

- Route decision tests for paint raster, PaintSource raster, watercolor wet,
  incompatible family, and unsupported material families.
- Existing integration suites for PaintSource and watercolor.

Screenshot requirements:

- None required if there is truly no behavior change.

Risks:

- Accidentally changing capability gate wording or route order.
- Making route types too abstract before oil/acrylic needs are proven.

Stop condition:

- Route helper exists, tests pass, and behavior is byte-for-byte unchanged.

## Phase B: Material State Model And Layer Params

Goal:

- Add dormant material layer state storage and history-ready tile structures
  without changing visible behavior.

Likely files:

- `packages/core/src/types/layer.ts`
- `packages/core/src/types/history.ts`
- `packages/core/src/materials/*`
- `packages/core/src/history/payloads/*`
- `packages/core/src/engine/operations/history-ops.ts`
- `packages/core/src/document/*`
- `packages/core/test/history/*`
- `packages/core/test/document/*`

Implementation notes:

- Add sparse material tile state for `material_raster` layers.
- Add channel defaults and versioned serialization types.
- Implement no-op material tile delta apply/undo/redo tests against synthetic
  tiles before any stroke writes material channels.
- Do not make watercolor use the new state yet.

Acceptance scenarios:

- Creating acrylic/oil material layers does not affect rendering.
- Saving/loading a document with empty material state round-trips.
- Synthetic material tile deltas undo/redo correctly.

Tests:

- Material tile allocation/default tests.
- Material tile delta apply/undo/redo tests.
- Rich package save/load tests for empty and touched material state.
- No-op suppression tests.

Screenshot requirements:

- None unless debug views are added.

Risks:

- Memory usage if full-layer state is allocated eagerly.
- Serialization shape locking too early.

Stop condition:

- Dormant material state and history are proven independently of stroke
  behavior.

## Phase C: Real Acrylic Blank Deposit Through Production Path

Goal:

- Implement the first real acrylic material stroke on blank material layers
  using PaintSource, coverage, constraints, preview/final parity, history, and
  material state.

Likely files:

- `packages/core/src/engine/material-pipelines/acrylic-material-pipeline.ts`
- `packages/core/src/engine/operations/material-routing.ts`
- `packages/core/src/materials/acrylic-*`
- `packages/core/src/engine/operations/stroke-coverage.ts`
- `packages/core/src/engine/operations/paint-source.ts`
- `packages/renderer-webgl/src/renderer.ts`
- `packages/renderer-webgl/src/surfaces/*`
- `packages/core/test/integration/*acrylic*.test.ts`
- `apps/demo/src/qa/live-material/*`

Implementation notes:

- Start with blank canvas deposit only.
- Use resolved PaintSource for color.
- Use brush coverage/custom tip/texture only for mass/contact.
- Use CPU sparse material tiles for preview/final parity.
- Upload preview tiles through a material preview path.
- Build visible RGBA and material channel deltas on finalize.
- Reject unsupported acrylic features explicitly.

Acceptance scenarios:

- Acrylic blank deposit scenarios from the QA harness.
- Solid PaintSource.
- Gradient PaintSource.
- Stamp-space PaintSource when supported.
- Custom tip and brush texture contact breakup.
- Constraint-limited deposit.

Tests:

- Preview/final parity.
- Undo/redo material and visible channels.
- Save/load material state.
- Brush texture does not recolor paint.
- PaintSource sampling spaces match existing PaintSource tests.

Screenshot requirements:

- Focused final screenshot.
- Material color/mass debug view.
- Constraint/contact debug view when relevant.

Risks:

- Accidentally building behavior in the demo renderer instead of production.
- Re-sampling PaintSource at finalize differently from preview.

Stop condition:

- Acrylic blank deposit passes production tests and QA screenshot review without
  height, lifecycle, or pickup claims.

## Phase D: Real Oil Blank Deposit Through Production Path

Goal:

- Implement oil blank deposit through the same material route shape, with oil
  family params and behavior differences limited to deposit response.

Likely files:

- `packages/core/src/engine/material-pipelines/oil-material-pipeline.ts`
- `packages/core/src/materials/oil-*`
- Shared material pipeline utilities from Phase C
- `packages/core/test/integration/*oil*.test.ts`
- `apps/demo/src/qa/live-material/*`

Implementation notes:

- Reuse PaintSource, coverage, constraints, material tiles, history, and preview
  logic from acrylic.
- Keep oil-specific behavior small: smoother deposit, higher body potential,
  slower initial workability decay defaults.
- Do not implement pickup/smear yet.

Acceptance scenarios:

- Oil blank deposit QA scenarios.
- Oil vs acrylic side-by-side blank deposit comparison only for properties that
  are implemented.

Tests:

- Same contract tests as acrylic blank deposit.
- Family route compatibility tests.
- Oil/acrylic parameter default tests.

Screenshot requirements:

- Focused oil blank deposit screenshot.
- Side-by-side oil/acrylic blank deposit evidence.
- Material mass/debug view.

Risks:

- Duplicating acrylic pipeline code instead of sharing the route shape.
- Claiming oil behavior before workability/smear exists.

Stop condition:

- Oil blank deposit is production-path, undoable, save/loadable, and visibly
  distinct only where implemented.

## Phase E: Height, Body, And Lighting Through Production Path

Goal:

- Add height/body channels and material-derived lighting/debug output for oil
  and acrylic.

Likely files:

- `packages/core/src/materials/*height*`
- `packages/core/src/engine/material-pipelines/*`
- `packages/renderer-webgl/src/programs/*material*`
- `packages/renderer-webgl/src/surfaces/*`
- `packages/core/src/types/renderer.ts`
- `packages/core/test/integration/*height*.test.ts`

Implementation notes:

- Add height as a persisted material channel.
- Derive normals from height.
- Generate lit preview from material state.
- Keep debug views separate from committed material channels.
- Preserve preview/final parity for height and lit output.

Acceptance scenarios:

- Body/height/lighting QA scenarios.
- High-body acrylic.
- Oil thick stroke.
- Low-body transparent/flat stroke.

Tests:

- Height channel delta and undo/redo tests.
- Normal derivation deterministic tests.
- Lighting preview/final parity tests.
- Memory stats include height surfaces.

Screenshot requirements:

- Final lit composite.
- Height debug view.
- Normal debug view.

Risks:

- Persisting normals and creating stale derived state.
- Lighting changing on finalize.
- Excess memory from eager height allocation.

Stop condition:

- Height/body/lighting are material-state driven, undoable, and screenshoted.

## Phase F: Oil Pickup, Smear, And Workability

Goal:

- Add oil surface interaction: pickup existing workable paint, smear it along the
  stroke, and blend with incoming PaintSource color.

Likely files:

- `packages/core/src/materials/oil-*`
- `packages/core/src/engine/material-pipelines/oil-material-pipeline.ts`
- `packages/core/src/engine/material-pipelines/material-scratch-*`
- `packages/renderer-webgl/src/programs/*material*`
- `packages/core/test/integration/*oil*surface*.test.ts`

Implementation notes:

- Add stroke-local pickup/smear scratch state.
- Existing material color/mass/workability is sampled from the layer.
- Incoming PaintSource remains the incoming color, not state replacement.
- Brush texture/contact controls pickup contact and deposit mass, not color.
- The stroke-local "new paint" distinction may be needed to prevent unrealistic
  self-pickup.

Acceptance scenarios:

- Oil pickup/smear/workability QA scenarios.
- Smear across existing paint.
- Low pickup brush does not drag much paint.
- Dry or non-workable material resists pickup when implemented.

Tests:

- Pickup changes material state and visible output.
- Undo/redo restores source and destination material channels.
- Preview/final parity across multi-batch appends.
- Brush texture affects smear contact only.

Screenshot requirements:

- Final focused smear screenshot.
- Pickup influence debug view.
- Workability debug view.
- Before/after comparison.

Risks:

- Making smear depend on current preview pixels instead of material state.
- Hidden CPU/GPU divergence.
- History payloads growing too large.

Stop condition:

- Oil pickup/smear works through production material state with undo/redo and
  clear debug evidence.

## Phase G: Acrylic Wet, Tacky, And Dry Lifecycle

Goal:

- Add acrylic lifecycle transitions and behavior differences across wet, tacky,
  and dry states.

Likely files:

- `packages/core/src/materials/acrylic-*`
- `packages/core/src/engine/material-pipelines/acrylic-material-pipeline.ts`
- `packages/core/src/modules/*material-clock*` if lifecycle ticks are modular
- `packages/core/test/integration/*acrylic*lifecycle*.test.ts`

Implementation notes:

- Use deterministic material time in tests.
- Add tackiness/dryness or derived lifecycle channels.
- Ensure save/load preserves lifecycle state.
- Define whether lifecycle ticks are history-producing or deterministic derived
  state from material clock.

Acceptance scenarios:

- Acrylic wet/tacky/dry QA scenarios.
- Fresh acrylic blends/picks up.
- Tacky acrylic drags differently.
- Dry acrylic resists reactivation.

Tests:

- Deterministic lifecycle transition tests.
- Save/load lifecycle round-trip.
- Undo/redo across lifecycle-affecting strokes.
- Preview/final parity at lifecycle boundaries.

Screenshot requirements:

- Wet, tacky, and dry debug views.
- Side-by-side lifecycle comparison.
- Focused final output.

Risks:

- Non-deterministic time causing flaky QA.
- Drying state not included in history or persistence.
- Too much lifecycle behavior before core deposit is stable.

Stop condition:

- Acrylic lifecycle changes future strokes predictably and survives undo/redo
  and save/load.

## Phase H: Oil vs Acrylic Comparisons From Production Engine

Goal:

- Replace demo-only comparison evidence with production-engine oil/acrylic
  output for implemented behaviors.

Likely files:

- `apps/demo/src/qa/live-material/*`
- `scripts/capture-live-material-tests.mts`
- Production test helpers that drive real engine strokes
- `packages/core/test/integration/*comparison*.test.ts`

Implementation notes:

- Keep deterministic QA renderers as golden references, not implementation.
- Add production-engine scenario runner output and debug captures.
- Compare behavior only for features implemented in Phases C-G.

Acceptance scenarios:

- Oil/acrylic comparison batch from QA harness.
- Blank deposit comparison.
- Height/body comparison.
- Workability/lifecycle comparison where implemented.

Tests:

- Scenario registry includes production-backed variants.
- Metrics and debug views are produced by production engine.
- Comparison tests fail if production output loses family distinction.

Screenshot requirements:

- Side-by-side final output.
- Side-by-side material debug views.
- Focused evidence crops.

Risks:

- Letting metrics pass while screenshots look wrong.
- Keeping fake deterministic renderers as the only evidence.

Stop condition:

- Production engine produces comparison evidence and QA references remain
  reference targets.

## Phase I: Combined Boss Fights

Goal:

- Validate realistic mixed scenarios that combine PaintSource, textures,
  constraints, height, pickup/smear, lifecycle, and family comparisons.

Likely files:

- `apps/demo/src/qa/live-material/*`
- `packages/core/test/integration/*live-material*boss*.test.ts`
- Renderer debug capture utilities

Implementation notes:

- Use existing phase-gated QA strategy.
- Each boss fight must expose debug views, not only final RGBA.
- Do not introduce new behavior inside boss-fight-only code.

Acceptance scenarios:

- Oil over wet oil with textured brush.
- Acrylic wet-to-dry overpaint.
- PaintSource gradient plus material behavior.
- Constrained region material stroke.
- Canvas/surface texture variation independent from brush texture.

Tests:

- End-to-end production scenario tests.
- Undo/redo after combined scenario.
- Save/load after combined scenario.
- Performance/memory smoke tests.

Screenshot requirements:

- Full screenshot.
- Focused crop.
- Debug overlays for material channels.
- Before/after or step sequence where relevant.

Risks:

- Boss fights hiding which subsystem failed.
- Too many changes in one PR.

Stop condition:

- Combined scenarios pass with actionable debug evidence and no hidden fallback.

## Phase J: Performance, Tiling, And GPU Optimization

Goal:

- Optimize material state and rendering after correctness is proven.

Likely files:

- `packages/renderer-webgl/src/surfaces/*material*`
- `packages/renderer-webgl/src/programs/*material*`
- `packages/core/src/performance/*`
- `packages/core/src/types/renderer.ts`
- `packages/core/src/history/payloads/*material*`

Implementation notes:

- Profile CPU sparse tile costs and history payload size.
- Add GPU material textures and shaders where they match CPU reference output.
- Add material memory stats and degradation policy.
- Compress history payloads if byte budgets require it.
- Keep CPU reference path for tests or fallback where practical.

Acceptance scenarios:

- Large canvas strokes.
- Dense textured strokes.
- Height-heavy strokes.
- Smear-heavy oil strokes.
- Acrylic lifecycle batches.

Tests:

- CPU/GPU parity tests for representative material updates.
- Memory stats tests.
- Capability fallback/rejection tests.
- Performance budget tests where the repo supports them.

Screenshot requirements:

- Before/after optimization output match evidence.
- Debug view parity.

Risks:

- GPU readback stalls for history.
- Hidden precision differences changing appearance.
- Renderer fallback masking unsupported behavior.

Stop condition:

- Optimized path matches reference output within accepted tolerance and reports
  honest capabilities/memory.

## Phase K: Watercolor Alignment And Migration, Only If Safe

Goal:

- Align watercolor with shared Live Material routing, history, debug, and
  persistence seams without changing watercolor visual behavior.

Likely files:

- `packages/core/src/engine/operations/material-routing.ts`
- `packages/core/src/engine/material-pipelines/watercolor-wet-pipeline.ts`
- `packages/core/src/modules/wet-simulation-module.ts`
- `packages/renderer-webgl/src/renderer.ts`
- `packages/core/test/integration/watercolor-*.test.ts`
- `packages/renderer-webgl/test/*wet*.test.ts`

Implementation notes:

- Start with route wrapping only.
- Do not change K-M, wet-front, paper, granulation, or deposit behavior.
- Add material history/persistence only if a safe snapshot model exists.
- Preserve all existing watercolor tests and screenshots.

Acceptance scenarios:

- Existing watercolor PaintSource scenarios.
- Watercolor paper texture scenarios.
- Wet brush texture/custom tip scenarios.
- Watercolor debug/bake behavior.

Tests:

- Existing watercolor tests unchanged.
- Route wrapper parity tests.
- Optional watercolor material history tests if implemented.

Screenshot requirements:

- Before/after watercolor parity screenshots for any migration PR.
- Wet debug view parity if touched.

Risks:

- Breaking production watercolor while aligning abstractions.
- Forcing oil/acrylic state assumptions onto K-M wet simulation.

Stop condition:

- Watercolor is either safely wrapped with no behavior change or left untouched.

## Recommended First Implementation PR

The first implementation PR should be Phase A only:

- Add `material-routing` helper/types.
- Move no behavior into oil/acrylic.
- Keep PaintSource, brush coverage, watercolor, history, and renderer behavior
  unchanged.
- Add route decision tests.
- Run the existing PaintSource and watercolor suites.

The stop condition for that PR is confidence that future material work can plug
into a named route without making `stroke-ops.ts` a material switchboard.
