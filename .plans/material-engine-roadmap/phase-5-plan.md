# Phase 5 Plan - Substrate Interaction API

## Goal

Let brushes and material pipelines query substrate data cleanly and opt in to response behavior. The API must expose physical channels independently from visual rendering and preserve legacy watercolor behavior until Phase 7.

## Architectural Options

| Option | Approach | Pros | Cons | Primary Risks |
| --- | --- | --- | --- | --- |
| A | Expose raw registered surface pixels to brushes | Simple; maximum flexibility | Leaks storage details; every material writes its own sampling math; hard to preserve legacy encoding semantics | Inconsistent scale/rotation/channel handling across materials |
| B | Engine-owned `SurfaceSampler` service | Centralized transform, encoding, clamping, sentinel, and fallback behavior; testable without WebGL | Adds new core abstraction and context plumbing | Needs careful immutability/snapshot rules for active strokes |
| C | Renderer-only sampling API | Efficient for GPU materials; no CPU surface memory needed | Dry media CPU pipelines cannot use it; visual rendering and interaction become coupled | Crayon proof cannot run deterministically in core tests |

## Selected Approach

Use **Option B: engine-owned `SurfaceSampler` service**.

The interaction API should be a pure core service. Renderer visual substrate can use the same source data, but brushes should not depend on WebGL to sample tooth or height.

## Implementation Steps

1. Add sampling types in `packages/core/src/types/surface-sampling.ts`.
   - `SurfaceSample`:
     - `height`
     - `absorbency`
     - `tooth`
     - `weave`
     - `encoding`
     - `present`
   - `SurfaceSamplingParams`:
     - `surfaceId`
     - `surfaceScale`
     - `surfaceStrength`
     - `surfaceRotation`
   - `SurfaceSampler` interface with `sample(point, params): SurfaceSample`.

2. Add implementation in `packages/core/src/surfaces/surface-sampler.ts`.
   - Constructor accepts `SurfaceRegistry`.
   - For procedural data: sample cached `Float32Array`.
   - For legacy-height encoding: map R to `height`, set `absorbency/tooth/weave` defaults documented in Phase 2.
   - For `SURFACE_ID_NONE` or unknown id: return `{ present: false, height: 0.5, absorbency: 0.5, tooth: 0, weave: 0 }`.
   - Apply scale, rotation, and repeat addressing consistently.

3. Add tests in `packages/core/test/surfaces/surface-sampler.test.ts`.
   - Assert sentinel returns `present === false`.
   - Assert registered full-physical RGBA samples all four channels.
   - Assert legacy-height maps all channels safely and preserves `encoding === 'legacy-height'`.
   - Assert `surfaceStrength: 0` returns neutralized channel influence while preserving `present === true`.
   - Assert rotation changes sampled coordinate for asymmetric test data.
   - Assert two samplers over same registry are deterministic.

4. Add stroke/context plumbing without behavior changes.
   - Add `surfaces` and `surfaceSampler` to `StrokeOpsContext`.
   - Add optional `surfaceSampler` to `PipelineContext`.
   - Do not call it from watercolor or live-material pipelines yet.
   - Add route diagnostics showing whether a future route may require substrate.

5. Add helper to resolve material surface params.
   - Add `packages/core/src/materials/surface-params.ts`.
   - `resolveSurfaceLayerParams(params)` reads `surfaceId`, `surfaceScale`, `surfaceStrength`, `surfaceRotation` and applies defaults.
   - Add compatibility helper `resolveWatercolorSurfaceParams(resolvedWet)` but keep it unused by watercolor runtime until Phase 7.

6. Export public types and helpers.
   - Update `packages/core/src/index.ts`.
   - Export `SurfaceSample`, `SurfaceSamplingParams`, `createSurfaceSampler`, `resolveSurfaceLayerParams`.

7. Document API contract in `docs/material-engine/substrate-interaction-api.md`.
   - Clarify sampling coordinates are document-space.
   - Clarify brush texture remains coverage only and is not substrate.
   - Clarify visual substrate rendering is optional.
   - Clarify registered images without CPU pixels are not sampleable in CPU paths until a decoded copy is available.

8. Add unsupported source handling.
   - If a surface was registered as `image-bitmap` and no CPU copy exists, `SurfaceSampler` returns `present: false` or a documented neutral sample.
   - Add test assertion for `image-bitmap` if jsdom supports construction; otherwise document and test via mock registration metadata.

## Acceptance Criteria

- A pure core `SurfaceSampler` exists and is test-covered.
- Sampling works for procedural and RGBA full-physical surfaces.
- Sentinel and unknown ids produce neutral samples.
- Visual rendering is not required for interaction sampling.
- No brush behavior changes in this phase.
- Watercolor still uses `paperId`.

## Verification Commands

```sh
pnpm --filter @drawtopia/engine-core test -- surface-sampler
pnpm --filter @drawtopia/engine-core test
pnpm -r --filter "./packages/**" run typecheck
pnpm -r --filter "./packages/**" run build
pnpm capture:visual-tests
```

## Files That Will Change

- `packages/core/src/types/surface-sampling.ts`
- `packages/core/src/surfaces/surface-sampler.ts`
- `packages/core/src/materials/surface-params.ts`
- `packages/core/src/engine/create.ts`
- `packages/core/src/engine/operations/stroke-ops.ts`
- `packages/core/src/engine/pipelines/pipeline-types.ts`
- `packages/core/src/index.ts`
- `packages/core/test/surfaces/surface-sampler.test.ts`
- `docs/material-engine/substrate-interaction-api.md`

## Known Risks And Mitigations

| Risk | Mitigation |
| --- | --- |
| CPU sampling cannot handle image-only surfaces | Require RGBA/procedural for interaction-capable surfaces; document image-only as visual-only until decoded |
| Materials interpret channels differently | Centralize channel names and provide per-material response docs/tests |
| Active stroke sees changed surface after re-register | Snapshot sampling source/registration at stroke begin for material routes that need stable sampling |
| `surfaceStrength` semantics are inconsistent | Define neutral mixing in `surface-params.ts` and test it |

## Dependencies On Other Phases

- Depends on Phase 4 physical surface sources.
- Enables Phase 6 crayon proof.
- Phase 7 uses compatibility helpers for watercolor bridge.
- Phases 8 and 9 use the sampler through shared material primitives.

