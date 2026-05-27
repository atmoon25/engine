# Phase 6 Plan - Crayon As First Substrate-Reactive Proof

## Goal

Prove substrate interaction matters with crayon: a dry, no-wet-simulation medium whose deposit visibly reacts to tooth/height/roughness. Crayon must stay simpler than acrylic/oil and must not disturb watercolor.

## Architectural Options

| Option | Approach | Pros | Cons | Primary Risks |
| --- | --- | --- | --- | --- |
| A | Tune existing crayon brush texture only | Minimal code; no new route | Does not prove shared substrate; brush texture and substrate remain conflated | Fails the main goal of substrate-reactive proof |
| B | Add dry-media/crayon CPU raster pipeline using `SurfaceSampler` | Deterministic; integrates with PaintSource/coverage/history; proves interaction API | Adds a new route/material behavior for one brush family | Can sprawl into full dry-media framework too early |
| C | WebGL shader-only crayon substrate response | Fast preview; visually rich | Harder to test/undo; depends on renderer; preview/final parity risk | Repeats "visual first, architecture later" failure mode |

## Selected Approach

Use **Option B: dry-media/crayon CPU raster pipeline**.

The crayon proof should reuse the existing PaintSource coverage path and add substrate response at the coverage/mass stage. It should commit normal raster pixels, not durable material channels. This keeps the scope smaller than acrylic/oil while proving that tooth changes deposit.

## Implementation Steps

1. Define dry-media route metadata.
   - Extend `MaterialFamily` only if necessary; if current brush family labels are not material families, prefer route detection by brush id/preset metadata to avoid widening public family semantics prematurely.
   - Preferred: add `brush.material?.family === 'smudge'` is not correct for crayon; instead add a `brush.medium?: 'crayon' | ...` only if this aligns with existing brush types.
   - Conservative first step: add `isSubstrateReactiveDryBrush(brush)` in `packages/core/src/brush/presets.ts` or a new helper, matching `crayonPreset.id`.

2. Add `packages/core/src/engine/pipelines/crayon-raster-pipeline.ts`.
   - Begin: allocate `StrokeCoverageCache`, `ContactAccumulator`, and snapshot resolved `SurfaceSamplingParams`.
   - Append: generate preview tiles by multiplying coverage alpha by crayon deposit response.
   - Finalize: commit the same preview tile bytes to layer using tile delta history.
   - Cancel: discard cache.

3. Implement crayon deposit response in `packages/core/src/materials/crayon-deposit.ts`.
   - Inputs:
     - coverage sample.
     - `SurfaceSample`.
     - pressure/stamp alpha.
     - repeated-pass base pixel alpha/color.
   - Response:
     - tooth increases broken coverage at low pressure.
     - pressure fills tooth and increases density.
     - height/roughness creates irregular edges.
     - repeated passes build color without becoming marker-smooth.
   - Keep PaintSource as the only color source.

4. Wire route conservatively.
   - Add route kind `crayon-raster` only for crayon brush on `paint_raster` or non-watercolor material layer.
   - Do not route watercolor, acrylic, oil, or eraser through crayon code.
   - If no surface is registered or `surfaceStrength === 0`, output should match current crayon as closely as possible.

5. Add QA scenarios.
   - `apps/demo/src/qa/starter-brushes/crayon.ts` or existing eval intent update.
   - Add substrate comparison row:
     - smooth paper.
     - cold press.
     - fine canvas.
   - Assertions:
     - smooth paper has higher average coverage than cold press at low pressure.
     - cold press has higher alpha stddev than smooth paper.
     - high pressure reduces the smooth-vs-cold coverage gap.

6. Add visual review evidence.
   - Use saturated blue PaintSource for crayon QA.
   - Produce one QA board showing pressure ramp, repeated passes, and substrate comparison.
   - Save review notes in `docs/brush-qa/reviews/YYYY-MM-DD-crayon-substrate-review-1.md`.

7. Add tests.
   - `packages/core/test/engine/crayon-substrate-pipeline.test.ts`.
   - Assert preview/final parity by comparing last preview tile bytes with committed tile.
   - Assert brush texture does not recolor PaintSource.
   - Assert different substrates produce different alpha distribution with same stroke seed.
   - Assert `SURFACE_ID_NONE` produces deterministic baseline output.

8. Update demo brush registration.
   - Add surface selection only in QA/debug panel for this phase.
   - Do not change default Main Canvas behavior until QA acceptance.

## Acceptance Criteria

- Crayon visibly reacts to smooth paper, cold press, and fine canvas.
- Pressure fills tooth.
- Repeated passes build color.
- PaintSource remains the only color source.
- Preview/final parity holds.
- Watercolor, acrylic, oil, and existing PaintSource tests remain unchanged.

## Verification Commands

```sh
pnpm --filter @drawtopia/engine-core test -- crayon
pnpm --filter @drawtopia/engine-demo test -- crayon
pnpm eval:brushes:fast
pnpm run capture:substrate-tests
pnpm -r --filter "./packages/**" run typecheck
pnpm -r --filter "./packages/**" run build
```

## Files That Will Change

- `packages/core/src/engine/pipelines/crayon-raster-pipeline.ts`
- `packages/core/src/engine/pipelines/pipeline-types.ts`
- `packages/core/src/engine/pipelines/index.ts`
- `packages/core/src/engine/operations/live-material-router.ts`
- `packages/core/src/materials/crayon-deposit.ts`
- `packages/core/src/brush/presets.ts`
- `packages/core/test/engine/crayon-substrate-pipeline.test.ts`
- `apps/demo/src/qa/starter-brushes/crayon.ts`
- `apps/demo/src/eval/intents/other-families.ts`
- `docs/brush-qa/reviews/YYYY-MM-DD-crayon-substrate-review-1.md`

## Known Risks And Mitigations

| Risk | Mitigation |
| --- | --- |
| Crayon route becomes a general dry-media framework too soon | Scope route to one preset/medium proof and document expansion as future work |
| Surface effect overwhelms brush identity | Add acceptance thresholds and visual review for "not marker, not pencil" |
| Metrics reward noisy artifacts | Combine alpha stddev with human QA board review |
| CPU tile path is too slow | Limit first QA to sparse touched tiles and reuse `StrokeCoverageCache` |

## Dependencies On Other Phases

- Depends on Phase 5 `SurfaceSampler`.
- Provides proof for Phase 7 watercolor bridge and Phases 8/9 material response.
- Does not depend on acrylic/oil.

