# Phase 1 Plan - Material Architecture Map And Extraction Plan

## Goal

Map the post-PR 107 architecture, identify shared versus material-specific systems, and define an extraction hierarchy that lets substrate, crayon, acrylic, oil, and watercolor evolve without adding more hidden branches to `stroke-ops.ts`.

## Architectural Options

| Option | Approach | Pros | Cons | Primary Risks |
| --- | --- | --- | --- | --- |
| A | Big-bang material pipeline rewrite | Clean end state; all routes use one interface | Very high blast radius; likely breaks watercolor and PaintSource parity | Repeats PR 108/109 failure pattern by combining architecture and behavior |
| B | Documentation-first map, then narrow extraction | Low-risk; makes ownership explicit; lets tests guide later refactors | Slower visible progress; some duplication remains temporarily | Future phases may ignore the map unless backed by route tests |
| C | Family-specific modules only, leave stroke routing as-is | Fast for acrylic/oil additions; minimal shared abstractions | `stroke-ops.ts` keeps accumulating special cases; substrate API becomes inconsistent | Hard to reason about preview/final/history parity across materials |

## Selected Approach

Use **Option B: documentation-first map, then narrow extraction**.

Current code already has partial route seams (`PipelineRegistry`, `live-material-router.ts`, live material CPU tiles, watercolor wet pipeline wrappers), but watercolor and fallback paths still share old WeakMap state in `stroke-ops.ts`. A careful map prevents premature unification and gives later phases a stable extraction order.

## Implementation Steps

1. Create `docs/material-engine/architecture-map.md`.
   - Include an ownership table for:
     - `packages/core/src/engine/operations/stroke-ops.ts`
     - `packages/core/src/engine/operations/live-material-router.ts`
     - `packages/core/src/engine/pipelines/*`
     - `packages/core/src/stroke/contact-accumulator.ts`
     - `packages/core/src/stroke/contact-evaluator.ts`
     - `packages/core/src/materials/material-tile-state.ts`
     - `packages/core/src/materials/live-material-stroke.ts`
     - `packages/core/src/materials/watercolor-params.ts`
     - `packages/core/src/modules/wet-simulation-module.ts`
     - `packages/core/src/modules/materials-module.ts`
     - `packages/renderer-webgl/src/renderer.ts`
     - `packages/renderer-webgl/src/surfaces/paper-textures.ts`
     - `packages/renderer-webgl/src/surfaces/wet-sim-textures.ts`

2. Classify reusable systems.
   - Reusable now:
     - `PaintSource` resolution and sampling.
     - Brush coverage asset decoding and procedural coverage.
     - `ContactAccumulator` and `evalContactAlpha`.
     - `MaterialLayerState` sparse tile storage.
     - `PipelineRegistry` route naming.
     - Renderer capability contracts.
   - Reusable with cleanup:
     - `live-material-stroke.ts` material tile update and visible render.
     - `material_state_delta` dispatch.
     - WebGL preview tile upload.
   - Too coupled to touch in early phases:
     - Watercolor wet texture layout.
     - K-M shader internals.
     - `paperId` wet shader uniforms.
     - Wet simulation tick sequencing.

3. Add route decision coverage in `packages/core/test/engine/live-material-router.test.ts`.
   - Assert `watercolor` brush + `watercolor` material layer + high tier routes to `watercolor-wet`.
   - Assert same route on low tier returns `classic-raster`.
   - Assert acrylic/oil matching material layers route to `live-material-acrylic` / `live-material-oil`.
   - Assert acrylic/oil mismatched material layers return `unsupported-material`.
   - Assert acrylic/oil brush on `paint_raster` preserves classic or PaintSource raster behavior.

4. Extract route diagnostics, not behavior.
   - Add `packages/core/src/engine/operations/material-route-diagnostics.ts`.
   - Export a pure `explainMaterialRoute(input)` wrapper that returns the route plus required capability names.
   - Keep `beginStrokeOp` behavior unchanged; use diagnostics only in tests/docs.

5. Document extraction hierarchy in `docs/material-engine/extraction-plan.md`.
   - Step 1: stabilize route diagnostics.
   - Step 2: move classic and PaintSource fully into pipelines.
   - Step 3: move live material old WeakMap path fully into `createLiveMaterialPipeline`.
   - Step 4: leave watercolor old path until Phase 7 parity bridge.
   - Step 5: introduce substrate interaction API as a pure input to pipelines, not renderer global state.

6. Add a "do not extract yet" list.
   - Do not move wet simulation shader sequencing.
   - Do not rename watercolor capability keys.
   - Do not replace `paperId` with `surfaceId`.
   - Do not merge acrylic/oil physics into watercolor params.

7. Update `docs/live-materials/production-engine-architecture.md`.
   - Add a short "current material-engine branch delta" section noting that sparse live material state and pipeline files now exist.
   - Keep existing phase-gate guidance intact.

## Acceptance Criteria

- The architecture map identifies reusable, cleanup-needed, and coupled systems.
- Route decision tests cover all material families and mismatches.
- No production behavior changes occur in this phase.
- The extraction plan states exactly which files move in which order.
- Watercolor remains explicitly protected from shared material-state assumptions.

## Verification Commands

```sh
pnpm --filter @drawtopia/engine-core test -- live-material-router
pnpm --filter @drawtopia/engine-core test
pnpm --filter @drawtopia/engine-demo test
pnpm -r --filter "./packages/**" run typecheck
pnpm -r --filter "./packages/**" run build
```

## Files That Will Change

- `docs/material-engine/architecture-map.md`
- `docs/material-engine/extraction-plan.md`
- `docs/live-materials/production-engine-architecture.md`
- `packages/core/src/engine/operations/material-route-diagnostics.ts`
- `packages/core/test/engine/live-material-router.test.ts`

## Known Risks And Mitigations

| Risk | Mitigation |
| --- | --- |
| Documentation becomes stale | Tie claims to route tests and exact file ownership tables |
| Extraction plan over-constrains later implementation | Mark it as an ordered default path, not a public API promise |
| Existing live-material code looks more complete than it is | Document current CPU path as foundation, not final acrylic/oil behavior |
| Watercolor is refactored too early | Put watercolor migration behind Phase 7 parity tests |

## Dependencies On Other Phases

- Depends on Phase 0 guardrails.
- Feeds Phase 2 substrate design with a clear shared/coupled boundary map.
- Feeds Phases 8 and 9 by defining which live-material code becomes shared.

