# Phase 9 Plan - Oil Foundation

## Goal

Build oil after acrylic/shared systems are stronger. Oil must share routing, contact, substrate, material tile, history, and debug primitives with acrylic while remaining visibly distinct: slower workability decay, stronger smear/mix, richer body, and more persistent wet/gloss response.

## Architectural Options

| Option | Approach | Pros | Cons | Primary Risks |
| --- | --- | --- | --- | --- |
| A | Clone acrylic and tweak constants | Fast; easy to start | Oil becomes "thick acrylic"; duplicate bugs and drift | Fails family identity |
| B | Fully physical oil simulation first | More realistic target; can model viscosity/impasto deeply | Too broad; hard to QA; history/performance risks | Scope explosion and unstable output |
| C | Shared material route with oil-specific behavior plugin | Reuses mature primitives; isolates workability/smear/body differences | Requires clean Phase 8 shared extraction | Oil complexity still needs strict phase gates |

## Selected Approach

Use **Option C: shared material route with oil-specific behavior plugin**.

Oil should use the same material-state pipeline shape as acrylic, but its response functions must differ intentionally: pickup/smear, workability, height movement, and wet/gloss are core identity, not late cosmetic changes.

## Implementation Steps

1. Create oil-specific module.
   - Add `packages/core/src/materials/oil-deposit.ts`.
   - Export:
     - `applyOilDepositTile`
     - `applyOilSmear`
     - `resolveOilMaterialResponse`
   - Use shared material contact/tile/visible utilities from Phase 8.

2. Define uniquely oil behavior.
   - Blank deposit:
     - creamy coverage, softer edges than acrylic.
     - higher workability.
     - slower load depletion.
     - body can build height without immediately drying.
   - Wet interaction:
     - pickup existing workable paint.
     - smear color and height along stroke tangent.
     - blender/no-paint mode moves existing paint with little new color.
   - Lifecycle:
     - oil remains workable by default in MVP; drying is much slower than acrylic.
   - Visual:
     - more gloss/wet specular in visible render, but derived from wetness/workability/height.

3. Add oil route tests.
   - `packages/core/test/engine/oil-foundation.test.ts`.
   - Assert blank oil deposits material `mass`, `height`, `wetness`, `workability`.
   - Assert oil workability after `advanceMaterialTime(5000)` remains higher than acrylic under equivalent params.
   - Assert high pickup stroke over existing oil carries old color forward.
   - Assert blender stroke changes existing material distribution with minimal new PaintSource color.
   - Assert oil smear moves height in stroke direction, not an isotropic blur.

4. Add oil-vs-acrylic comparison tests.
   - Same stroke, same PaintSource, same substrate, same body/load where names overlap.
   - Assert:
     - oil workability sum `>` acrylic workability sum after time advance.
     - acrylic dryness sum `>` oil dryness sum.
     - oil smear channel sum `>` acrylic smear channel sum in wet-over-wet scenario.
     - visible output differs by a meaningful byte delta in comparison scenario.

5. Add QA scenarios.
   - `oil-blank-low-flow`
   - `oil-blank-high-flow`
   - `oil-low-load-runs-dry`
   - `oil-high-load-long-stroke`
   - `oil-over-wet-thin-mix`
   - `oil-over-wet-thick-smear`
   - `oil-high-pickup-color-carry`
   - `oil-blender-existing-paint`
   - `oil-vs-acrylic-blank`
   - `oil-vs-acrylic-over-wet-thick`

6. Add debug views.
   - mass/color.
   - height.
   - workability.
   - pickup.
   - smear direction.
   - wet/gloss response.
   - Tests assert every claimed debug view is produced by the QA scenario result packet.

7. Keep oil independent from watercolor.
   - Do not use wet simulation textures.
   - Do not use K-M pigment internals.
   - Do not use `paperId`.
   - Use shared `surfaceId`/`SurfaceSampler` only.

8. Optimize only after correctness.
   - Profile CPU tile updates on large strokes.
   - If needed, add tile-level early outs for empty coverage and low pickup.
   - Do not add GPU oil state until history, QA, and parity are stable.

9. Update docs.
   - Add `docs/material-engine/oil-foundation.md`.
   - Update live-material docs with implemented oil-vs-acrylic evidence.
   - Add "oil is not thick acrylic" checklist to PR template/docs.

## Acceptance Criteria

- Oil uses shared material route primitives but oil-specific deposit/smear behavior.
- Oil and acrylic are visually and numerically distinct under same scenario.
- Oil pickup/smear is directional and uses material state, not pixel blur.
- Oil remains workable longer than acrylic.
- PaintSource remains color source; brush/substrate modulate material response only.
- Undo/redo restores visible and material state.

## Verification Commands

```sh
pnpm --filter @drawtopia/engine-core test -- oil
pnpm --filter @drawtopia/engine-core test -- live-material-production
pnpm --filter @drawtopia/engine-demo test -- live-material
pnpm run capture:live-material-tests
pnpm -r --filter "./packages/**" run typecheck
pnpm -r --filter "./packages/**" run build
```

## Files That Will Change

- `packages/core/src/materials/oil-deposit.ts`
- `packages/core/src/materials/live-material-stroke.ts`
- `packages/core/src/materials/material-visible-render.ts`
- `packages/core/src/materials/schemas/oil-schema.ts`
- `packages/core/test/engine/oil-foundation.test.ts`
- `packages/core/test/engine/oil-vs-acrylic.test.ts`
- `apps/demo/src/qa/live-material/*oil*`
- `docs/material-engine/oil-foundation.md`
- `docs/live-materials/phase-gates-and-review-checklist.md`

## Known Risks And Mitigations

| Risk | Mitigation |
| --- | --- |
| Oil becomes constant-tweaked acrylic | Require oil-vs-acrylic tests and side-by-side screenshots before acceptance |
| Smear is implemented as blur | Test directional material transport and height movement along tangent |
| Pickup self-interacts within the same stroke incorrectly | Track stroke-local new-paint mask/generation id if tests show self-repickup artifacts |
| CPU path slows on large smears | Profile after correctness; optimize sparse tiles and early outs before GPU migration |

## Dependencies On Other Phases

- Depends on Phase 8 shared acrylic/material foundation.
- Depends on Phase 5 substrate sampler.
- Uses Phase 3 live-material screenshot evidence style.
- Must not change Phase 7 watercolor bridge.

