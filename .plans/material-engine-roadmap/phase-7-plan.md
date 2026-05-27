# Phase 7 Plan - Watercolor Bridge With Parity Tests

## Goal

Bridge watercolor carefully to the shared substrate model while preserving the legacy `paperId` path. The smallest bridge should prove parity before enabling any new surface behavior.

## Architectural Options

| Option | Approach | Pros | Cons | Primary Risks |
| --- | --- | --- | --- | --- |
| A | Replace `paperId` with `surfaceId` everywhere | Clean terminology; removes duplicate fields | Breaks hosts and tests; high watercolor regression risk | Repeats PR 108/109 by changing too much at once |
| B | Dual-path adapter: `paperId` remains active, `surfaceId` opt-in bridge | Backward-compatible; parity-testable; controlled rollout | Temporarily keeps duplicated concepts | Needs careful precedence and docs |
| C | Keep watercolor legacy forever; substrate only for other materials | Zero watercolor risk | Shared substrate remains unproven for the strongest existing material | Long-term two-system maintenance burden |

## Selected Approach

Use **Option B: dual-path adapter**.

Watercolor should continue using `paperId` by default. A feature-gated bridge can map `surfaceId` to paper-compatible sampling only after parity tests show no output drift for existing `paperId` documents.

## Implementation Steps

1. Add bridge design doc `docs/material-engine/watercolor-substrate-bridge.md`.
   - State default behavior: `paperId` wins until bridge is explicitly enabled.
   - State compatibility: `resolveWatercolorParams` may copy `paperId -> surfaceId`, but renderer wet params still use `paperId` unless bridge flag says otherwise.
   - State no changes to K-M, capillary, edge deposit, or wet texture layout.

2. Add feature flag.
   - Add engine/renderer option or layer param:
     - Preferred low-churn: `materialParams: { useSharedSurfaceForWatercolor: true }`.
   - Keep default `false`.
   - Add param schema field only if needed:
     - `useSharedSurfaceForWatercolor`, boolean, layerExclusive, default `false`.

3. Add bridge resolver in `packages/core/src/materials/watercolor-surface-bridge.ts`.
   - Input: resolved watercolor params, layer raw params, registered `SurfaceRegistry`.
   - Output:
     - `paperTextureIdForRenderer`
     - `paperScaleForRenderer`
     - `bridgeActive`
     - `reason`
   - Rules:
     - If bridge flag false: use `paperId`/`paperScale`.
     - If bridge true and `surfaceId` registered: use `surfaceId`/`surfaceScale`.
     - If bridge true but `surfaceId` missing: return legacy `paperId` and warning reason.
     - If `surfaceId === 'none'`: map to `WATERCOLOR_PAPER_NONE`.

4. Wire only the stroke gate first.
   - Update `beginStrokeOp` paper capability gate to call bridge resolver.
   - Assert existing `paperId` registered behavior is unchanged.
   - Add tests:
     - bridge false uses `paperId`.
     - bridge true uses registered `surfaceId`.
     - bridge true missing `surfaceId` falls back or rejects according to documented rule.

5. Wire renderer params second.
   - `WetSimulationModule` should store resolved bridge paper id/scale if it currently stores raw resolved params.
   - Alternative: update `ResolvedWatercolorParams` clone passed to renderer with bridged `paperId`/`paperScale`, leaving all other fields unchanged.
   - Do not modify wet shaders.

6. Add parity tests.
   - `packages/core/test/integration/watercolor-surface-bridge.test.ts`.
   - Register identical byte source under `paperId: 'cold-press-140'` and `surfaceId: 'cold-press-140-surface'`.
   - Draw deterministic watercolor stroke once through legacy path and once through bridge.
   - Assert emitted wet splats are identical except for params object paper id if the mock captures id.
   - Assert capability gate behavior remains identical for paper-driven knobs.

7. Add WebGL shader/source tests.
   - Assert `WET_PARAM_SWITCH_KEYS` includes bridge-relevant effective `paperId` and `paperScale`.
   - Assert wet shaders still sample `u_paperTexture` and not a new `u_surfaceTexture` in this phase.

8. Add visual QA.
   - Add `watercolor-paper-legacy-vs-surface-bridge` scenario.
   - Capture legacy and bridge side-by-side with same seed.
   - Acceptance: pixel diff is zero or within an explicitly documented tolerance caused only by id metadata, not rendering.

9. Update public docs.
   - `docs/paint-application-pipeline.md`: note shared substrate bridge is opt-in.
   - `docs/material-engine/baseline-boundaries.md`: update Phase 0 guardrail with new bridge exception.

## Acceptance Criteria

- Legacy `paperId` path remains default and passes existing tests.
- Bridge is opt-in.
- With identical physical texture bytes, legacy and bridge outputs are parity-tested.
- Missing/unsupported bridge surfaces reject or fall back explicitly according to tests.
- No wet shader physics changes occur.

## Verification Commands

```sh
pnpm --filter @drawtopia/engine-core test -- watercolor-surface-bridge
pnpm --filter @drawtopia/engine-core test
pnpm --filter @drawtopia/engine-renderer-webgl test -- wet
pnpm --filter @drawtopia/engine-demo test -- watercolor
pnpm capture:visual-tests
pnpm run capture:substrate-tests
pnpm -r --filter "./packages/**" run typecheck
pnpm -r --filter "./packages/**" run build
```

## Files That Will Change

- `docs/material-engine/watercolor-substrate-bridge.md`
- `docs/material-engine/baseline-boundaries.md`
- `docs/paint-application-pipeline.md`
- `packages/core/src/materials/watercolor-surface-bridge.ts`
- `packages/core/src/materials/schemas/watercolor-schema.ts`
- `packages/core/src/types/material-params.ts`
- `packages/core/src/engine/operations/stroke-ops.ts`
- `packages/core/src/modules/wet-simulation-module.ts`
- `packages/core/test/integration/watercolor-surface-bridge.test.ts`
- `apps/demo/src/qa/watercolor-paper-qa.test.ts`

## Known Risks And Mitigations

| Risk | Mitigation |
| --- | --- |
| `surfaceId` silently changes watercolor output | Default bridge off; parity tests before opt-in |
| Duplicate ids make precedence confusing | Resolver emits explicit `bridgeActive` and reason; docs specify precedence |
| Feature flag becomes permanent clutter | Phase 9+ can plan deprecation only after broad parity evidence |
| Wet shader changes sneak in | Shader tests assert paper uniforms remain the wet path in this phase |

## Dependencies On Other Phases

- Depends on Phase 5 sampler and Phase 4 surface registration semantics.
- Uses Phase 3 QA for visual parity.
- Must complete before watercolor consumes new substrate channels beyond legacy height.

