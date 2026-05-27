# Phase 0 Plan - Baseline Recovery And Guardrails

## Goal

Confirm the safe PR 107 baseline after the PR 108/109 revert, protect current watercolor behavior, and document that `paperId`/`PaperTextureStore` is the active watercolor path while `SurfaceRegistry`/`surface*` fields are shared future plumbing.

## Architectural Options

| Option | Approach | Pros | Cons | Primary Risks |
| --- | --- | --- | --- | --- |
| A | Documentation-only boundary reset | Fast; low code churn; clarifies legacy paper vs future substrate | Does not prevent another PR 108-style accidental renderer path | Future changes can still wire substrate visuals without tests catching it |
| B | Test-first guardrail layer plus docs | Protects watercolor, surface registry semantics, and revert boundaries; peer-reviewable evidence | Adds several regression tests before feature work; requires maintaining explicit negative assertions | Tests can overfit filenames unless assertions focus on behavior |
| C | Remove all surface scaffolding until substrate v2 | Eliminates ambiguity around `surfaceId`; smallest active runtime surface area | Breaks PR 107 public API direction; discards useful shared plumbing | Forces later phases to reintroduce APIs and increases migration churn |

## Selected Approach

Use **Option B: test-first guardrail layer plus docs**.

This keeps PR 107's cross-medium scaffolding (`surface-registry.ts`, `surface.ts`, `registerSurface`) while preventing it from being mistaken for a completed substrate renderer. It also avoids destabilizing watercolor, whose current wet path depends on `paperId`, `PaperTextureStore`, wet shaders, and K-M compositing.

## Implementation Steps

1. Add source-boundary regression tests in `packages/core/test/engine/material-baseline.test.ts`.
   - Assert `SurfaceRegistry.register('full', rgbaFullPhysical)` reports `encoding === 'full-physical'`.
   - Assert all-identical RGBA registration reports `encoding === 'legacy-height'`.
   - Assert procedural registration caches `getProceduralData(id)` and that `release(id)` removes both metadata and cached data.
   - Assert `SURFACE_ID_NONE` remains exported and equals `'none'`.

2. Add engine API guardrail tests in `packages/core/test/engine/material-baseline.test.ts`.
   - Use `MockRenderer`.
   - Assert `engine.registerPaperTexture('none', source)` returns `ok === false` and `error.code === 'invalid_argument'`.
   - Assert `engine.registerSurface('surface-a', proceduralSource)` returns `ok === true` and `engine.getSurfaceInfo('surface-a')?.procedural === true`.
   - Assert `engine.releaseSurface('surface-a')` makes `engine.getSurfaceInfo('surface-a') === null`.

3. Add watercolor capability guardrail tests in `packages/core/test/integration/watercolor-paper-boundary.test.ts`.
   - Create a watercolor material layer with `materialParams: { paperId: 'cold-press-140', paperGrainStrength: 0.5 }`.
   - Register the paper with `engine.registerPaperTexture('cold-press-140', source)`.
   - Use a renderer without `supportsWatercolorPaperTexture`; assert `beginStroke` rejects with `unsupported_feature`.
   - Repeat with `paperId: 'none'`; assert `beginStroke` succeeds without paper capability.
   - Repeat with unregistered `paperId`; assert `beginStroke` succeeds because no real paper asset is requested.

4. Add revert-boundary tests in `packages/renderer-webgl/test/material-baseline-boundary.test.ts`.
   - Assert `createWebGLRenderer().getCapabilities()` advertises `supportsWatercolorPaperTexture` only after initialize in existing capability shape.
   - Assert shader sources do not contain a standalone substrate program entry point by checking `rg`-equivalent test fixtures are not needed; use a script-level negative check in package test setup if current test runner allows filesystem access.
   - Assert `WET_PARAM_SWITCH_KEYS` contains `paperId` and `paperScale`, and does not contain `surfaceId` until Phase 7 explicitly bridges it.

5. Update architecture docs.
   - Add `docs/material-engine/baseline-boundaries.md`.
   - Document active legacy path: `WatercolorLayerParams.paperId` -> `engine.registerPaperTexture()` -> `PaperTextureStore` -> wet deposit/capillary/K-M shaders.
   - Document future plumbing: `SurfaceRegistry`, `SurfaceLayerParams`, `surfaceId`, `surfaceScale`, `surfaceStrength`, `surfaceRotation`.
   - State explicitly: `registerSurfaceTexture()` currently aliases into paper upload behavior in WebGL and must not be treated as full substrate v2.

6. Cleanup reverted PR 108/109 leftovers only if tracked.
   - Run `git ls-files apps/demo/dist/substrate-qa.html apps/demo/dist/assets`.
   - If tracked substrate QA artifacts remain, remove only those generated artifacts.
   - Do not delete watercolor, paint-source, crayon, or live-material docs that use the term "substrate" to mean K-M dry layer or future planning.

7. Add a PR checklist section to `docs/material-engine/baseline-boundaries.md`.
   - Include checks for watercolor parity, no hidden substrate visual path, no demo-only substrate tab, and no `surfaceId` behavior changes without Phase 7 gate.

## Acceptance Criteria

- Surface registry behavior is covered by unit tests.
- Legacy paper texture gates are covered by integration tests.
- Default watercolor behavior remains unchanged.
- No source file named `substrate-*`, `substrate-program.ts`, or `surface-textures.ts` is reintroduced.
- Docs clearly separate active `paperId` behavior from future substrate work.
- Any tracked generated substrate QA artifacts from PR 108/109 are removed.

## Verification Commands

```sh
pnpm --filter @drawtopia/engine-core test
pnpm --filter @drawtopia/engine-renderer-webgl test
pnpm --filter @drawtopia/engine-demo test
pnpm -r --filter "./packages/**" run typecheck
pnpm -r --filter "./packages/**" run build
rg -n "substrate-program|surface-textures|substrate-qa" packages apps docs .plans
```

## Files That Will Change

- `packages/core/test/engine/material-baseline.test.ts`
- `packages/core/test/integration/watercolor-paper-boundary.test.ts`
- `packages/renderer-webgl/test/material-baseline-boundary.test.ts`
- `docs/material-engine/baseline-boundaries.md`
- Possibly tracked generated files under `apps/demo/dist/` if present

## Known Risks And Mitigations

| Risk | Mitigation |
| --- | --- |
| Tests overfit the exact reverted filenames | Keep filename checks as secondary; focus primary tests on runtime behavior and public contracts |
| Docs drift from code | Link docs to tests and add checklist items reviewers can verify |
| `surfaceId` defaults confuse future builders | State that defaults are inert until Phase 7 bridge; tests assert `paperId` still drives WebGL wet params |
| Guardrails block legitimate future work | Future phases must update tests intentionally with parity evidence |

## Dependencies On Other Phases

- Blocks all later phases.
- Phase 1 consumes the boundary map.
- Phase 7 must explicitly update Phase 0 guardrails when `surfaceId` becomes active for watercolor.

