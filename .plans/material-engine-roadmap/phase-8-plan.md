# Phase 8 Plan - Acrylic Foundation

## Goal

Build acrylic on shared primitives: PaintSource color, brush coverage/contact, substrate sampling, sparse material tiles, preview/final parity, visible and material history. Acrylic should start as a clean, controlled opaque stroke before bristle streaks, body, tacky drag, and drying expand.

## Architectural Options

| Option | Approach | Pros | Cons | Primary Risks |
| --- | --- | --- | --- | --- |
| A | Extend current CPU live-material path into a stricter acrylic pipeline | Reuses existing `MaterialLayerState`, `live-material-stroke.ts`, preview tiles, tests | Requires refactoring current mixed oil/acrylic logic into cleaner pieces | Existing heuristic code may hide assumptions |
| B | Build a GPU acrylic renderer first | Better long-term performance and lighting | Harder undo/redo; readback and parity risk; more WebGL complexity | Repeats visual-first architecture mistakes |
| C | Copy watercolor wet simulation and tune it opaque | Reuses GPU wet loop | Acrylic physics are different; paper/wet assumptions leak everywhere | Acrylic becomes "opaque watercolor" instead of its own material |

## Selected Approach

Use **Option A: CPU-first acrylic foundation with shared primitives**.

The current branch already has sparse material tiles, live material routing, and preview/final parity tests. Phase 8 should harden and split that code rather than discard it or push acrylic into WebGL too early.

## Implementation Steps

1. Split shared material stroke utilities.
   - Move generic helpers from `packages/core/src/materials/live-material-stroke.ts` into:
     - `packages/core/src/materials/material-contact.ts`
     - `packages/core/src/materials/material-visible-render.ts`
     - `packages/core/src/materials/material-tile-commit.ts`
   - Keep behavior unchanged initially.
   - Test assertion: existing `live-material-production.test.ts` passes before and after split.

2. Add acrylic-specific module.
   - Create `packages/core/src/materials/acrylic-deposit.ts`.
   - Inputs:
     - `ColoredStrokeTileRO`
     - `ContactAccumulator` metadata
     - `SurfaceSampler`
     - `ResolvedAcrylicParams`
     - existing material tile state
   - Outputs:
     - working material tile with color/mass/coverage/height/wetness/workability/tackiness/dryness/surface.

3. Define uniquely acrylic behavior.
   - Clean opaque deposit with smooth core.
   - Bristle streaks from contact/stroke tangent and substrate tooth.
   - Body/height proportional to `body`, pressure/contact, and load.
   - Tacky drag only after lifecycle state reaches tacky, not on blank deposit.
   - Dry paint resists pickup/smear.
   - Surface tooth can catch dry brush on ridge tops.

4. Add acrylic route capability checks.
   - Extend `ACRYLIC_CAPABILITIES` if needed:
     - `MATERIAL_STATE_TILES`
     - `MATERIAL_PREVIEW_TILES`
     - `SUBSTRATE_SAMPLING`
   - For CPU path, the core can satisfy material state and preview tile capabilities without renderer extensions.
   - Reject unsupported erasing on acrylic material layers until material-channel removal exists.

5. Add QA scenarios.
   - Implement or upgrade:
     - `acrylic-clean-direct-stroke`
     - `acrylic-blank-low-flow`
     - `acrylic-blank-high-flow`
     - `acrylic-low-load-runs-dry`
     - `acrylic-high-load-long-stroke`
     - `acrylic-body-low-medium-high`
     - `acrylic-surface-tooth-comparison`
   - Each scenario includes final view plus debug views for mass, height, wetness/workability, and surface response.

6. Add tests in `packages/core/test/engine/acrylic-foundation.test.ts`.
   - Assert blank acrylic deposits material `mass > 0`, `coverage > 0`, `height > 0`.
   - Assert `body: high` produces higher summed height than `body: low` with same stroke.
   - Assert `flow: high` produces higher coverage than `flow: low`.
   - Assert low load tapers over stroke distance more than high load.
   - Assert substrate tooth changes alpha/height distribution while PaintSource color hue remains unchanged.
   - Assert preview/final parity: last preview tile equals committed visible tile.

7. Add lifecycle tests.
   - `advanceMaterialTime(dtMs)` on acrylic increases dryness and can raise tackiness through an intermediate band.
   - Assert deterministic tick produces identical lifecycle state across two engines.
   - Assert dry acrylic overpaint does not reduce old material mass unless a future explicit removal path is enabled.

8. Update renderer debug support.
   - Add CPU-derived debug tile renderer if not already available:
     - `mass`
     - `height`
     - `wetness`
     - `workability`
     - `tackiness`
     - `dryness`
   - Prefer demo QA debug canvases first; do not require WebGL material debug shaders for MVP.

9. Update docs.
   - Add `docs/material-engine/acrylic-foundation.md`.
   - Update `docs/live-materials/acrylic-stroke-roadmap.md` with implemented phase status and evidence links.

## Acceptance Criteria

- Acrylic blank deposit is production-routed through material state, not classic RGBA fallback.
- PaintSource remains the only incoming color.
- Brush texture/substrate modulate contact/mass/height, not color.
- Flow, load, and body are distinguishable in tests and screenshots.
- Tacky/dry lifecycle is deterministic and documented.
- Preview/final parity and undo/redo restore visible and material state.

## Verification Commands

```sh
pnpm --filter @drawtopia/engine-core test -- acrylic
pnpm --filter @drawtopia/engine-core test -- live-material-production
pnpm --filter @drawtopia/engine-demo test -- live-material
pnpm run capture:live-material-tests
pnpm -r --filter "./packages/**" run typecheck
pnpm -r --filter "./packages/**" run build
```

## Files That Will Change

- `packages/core/src/materials/live-material-stroke.ts`
- `packages/core/src/materials/acrylic-deposit.ts`
- `packages/core/src/materials/material-contact.ts`
- `packages/core/src/materials/material-visible-render.ts`
- `packages/core/src/materials/material-tile-commit.ts`
- `packages/core/src/materials/schemas/acrylic-schema.ts`
- `packages/core/src/types/material-capabilities.ts`
- `packages/core/test/engine/acrylic-foundation.test.ts`
- `apps/demo/src/qa/live-material/*acrylic*`
- `docs/material-engine/acrylic-foundation.md`
- `docs/live-materials/acrylic-stroke-roadmap.md`

## Known Risks And Mitigations

| Risk | Mitigation |
| --- | --- |
| Acrylic and oil current shared heuristics are hard to untangle | Split shared plumbing first, then family deposit functions with unchanged tests |
| Body becomes just opacity | Tests inspect height channel and lit output separately |
| Lifecycle becomes flaky | Use deterministic engine ticks and explicit `advanceMaterialTime` tests |
| Substrate overwhelms clean acrylic target | Keep surface response subtle in baseline scenario; use dedicated tooth comparison scenario |

## Dependencies On Other Phases

- Depends on Phase 5 substrate sampler.
- Benefits from Phase 6 dry-media proof.
- Must preserve Phase 7 watercolor bridge behavior.
- Feeds Phase 9 oil by hardening shared material primitives.

