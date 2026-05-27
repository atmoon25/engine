# Phase 4 Plan - Substrate V2 Prototype With Three Surfaces

## Goal

Build a minimal serious substrate prototype for exactly three surfaces: smooth paper, cold press paper, and fine canvas. The prototype must avoid tile/grid artifacts and make blank paper/canvas look beautiful before any brush interaction depends on it.

## Architectural Options

| Option | Approach | Pros | Cons | Primary Risks |
| --- | --- | --- | --- | --- |
| A | Pure asset-based scanned surfaces | Strong real-world visual texture if assets are excellent | Requires curated/licensed assets; tiling and scale artifacts remain hard | Bad or repeated scans look worse than no substrate |
| B | Document-scale procedural generator | Deterministic; no tiling; easy to generate channels at document size | Can look synthetic without art direction | Blank page may read as noise or dirt |
| C | Hybrid document-scale synthesis from procedural channels and optional assets | Avoids visible repeats; gives physical channel control; supports assets later | More code than either extreme | Needs QA thresholds and carefully bounded visual contrast |

## Selected Approach

Use **Option C: hybrid document-scale synthesis**.

For the first prototype, generate document-scale physical maps deterministically in core/demo utilities and upload a canonical RGBA physical texture through `registerSurface`. Visual substrate rendering should use the same seed/profile but may add tint/fiber shading separately.

## Implementation Steps

1. Add substrate profile types in `packages/core/src/types/surface.ts`.
   - `SurfaceProfileId = 'smooth-paper' | 'cold-press-paper' | 'fine-canvas'`.
   - `SurfacePhysicalProfile` with channel ranges and generation metadata.
   - Keep existing `SurfaceSource` backward-compatible.

2. Add profile generators in `packages/core/src/surfaces/surface-generators.ts`.
   - `generateSmoothPaperSurface(width, height, seed): Float32Array`.
   - `generateColdPressSurface(width, height, seed): Float32Array`.
   - `generateFineCanvasSurface(width, height, seed): Float32Array`.
   - Channel encoding:
     - R = height.
     - G = absorbency.
     - B = tooth.
     - A = weave.
   - Test assertions:
     - output length is `width * height * 4`.
     - every channel is within `[0, 1]`.
     - smooth paper tooth mean `< cold press tooth mean`.
     - fine canvas weave stddev `> smooth paper weave stddev`.
     - repeated calls with same seed are byte-identical.

3. Avoid grid artifacts in generation.
   - Use multiple incommensurate noise frequencies.
   - Use domain warping for paper fiber fields.
   - Use canvas weave as directional signal plus irregular fiber/noise breakup, not a hard checkerboard.
   - Do not wrap a single 256px tile over the whole document for visual output.

4. Add visual substrate renderer path in WebGL behind a feature flag.
   - Add `packages/renderer-webgl/src/programs/substrate-visual-program.ts`.
   - Add shader source constants in `packages/renderer-webgl/src/shaders/substrate-sources.ts`.
   - Render as document underlay before layer composition in `presentScene`.
   - Gate with renderer option `{ substrateVisuals?: boolean }`, default `false` until QA passes.
   - Use document-space sampling and `surfaceScale`; no CSS background.

5. Add renderer-side store separate from `PaperTextureStore`.
   - Add `packages/renderer-webgl/src/surfaces/surface-textures-v2.ts`.
   - It stores physical RGBA textures keyed by `surfaceId`.
   - Do not remove `PaperTextureStore`.
   - `registerSurfaceTexture` writes to v2 store when `substrateVisuals` is enabled; otherwise preserve current alias behavior until Phase 7 migration.

6. Add engine-level default registration helpers.
   - Export `createBuiltInSurfaceSource(profileId, size, seed?)` from `packages/core/src/surfaces/surface-generators.ts`.
   - Do not auto-register surfaces on engine creation.
   - Demo registers only in the substrate QA harness during this phase.

7. Add QA scenario implementations.
   - `substrate-smooth-paper-blank`: blank visual and channel metrics.
   - `substrate-cold-press-blank`: rougher paper visual and channel metrics.
   - `substrate-fine-canvas-blank`: woven visual and channel metrics.
   - Assertions:
     - grid score below threshold for all three.
     - cold press height stddev greater than smooth paper.
     - fine canvas weave directionality score greater than paper.

8. Add screenshot evidence capture.
   - Use `pnpm run capture:substrate-tests`.
   - Save curated evidence under `docs/material-engine/evidence/substrate-v2/README.md` with links or paths to generated artifacts if tracked policy allows.

9. Keep production demo default unchanged.
   - Main `createWebGLRenderer()` defaults to substrate visuals off.
   - No default document background replacement in `apps/demo/src/main.ts`.

## Acceptance Criteria

- Three built-in surface generators exist and are deterministic.
- Physical channels are full-physical RGBA, not repeated legacy height.
- QA metrics detect no grid/seam artifact above threshold.
- Blank smooth paper, cold press, and fine canvas screenshots are reviewable.
- Legacy watercolor paper behavior is unchanged.
- Substrate visuals are opt-in and off by default in the main demo.

## Verification Commands

```sh
pnpm --filter @drawtopia/engine-core test -- surface
pnpm --filter @drawtopia/engine-renderer-webgl test -- substrate
pnpm --filter @drawtopia/engine-demo test -- substrate
pnpm -r --filter "./packages/**" run typecheck
pnpm -r --filter "./packages/**" run build
pnpm run capture:substrate-tests
pnpm capture:visual-tests
```

## Files That Will Change

- `packages/core/src/types/surface.ts`
- `packages/core/src/surfaces/surface-generators.ts`
- `packages/core/src/index.ts`
- `packages/core/test/surfaces/surface-generators.test.ts`
- `packages/renderer-webgl/src/surfaces/surface-textures-v2.ts`
- `packages/renderer-webgl/src/programs/substrate-visual-program.ts`
- `packages/renderer-webgl/src/shaders/substrate-sources.ts`
- `packages/renderer-webgl/src/renderer.ts`
- `packages/renderer-webgl/test/substrate-visual-program.test.ts`
- `apps/demo/src/qa/substrate/*`
- `docs/material-engine/evidence/substrate-v2/README.md`

## Known Risks And Mitigations

| Risk | Mitigation |
| --- | --- |
| Blank paper looks dirty/noisy | Cap visual contrast separately from physical height/tooth; review smooth paper first |
| Canvas weave becomes a grid artifact | Add directionality metric plus grid autocorrelation threshold |
| Renderer store conflicts with legacy paper store | Keep v2 store separate and default-off; Phase 7 owns bridge decisions |
| Document-scale generation costs too much | Cache generated sources per profile/size/seed; use 1024 or 2048 max preview generation in QA |

## Dependencies On Other Phases

- Depends on Phase 3 QA harness.
- Provides surfaces for Phase 5 interaction API and Phase 6 crayon.
- Phase 7 decides how watercolor can consume these surfaces.

