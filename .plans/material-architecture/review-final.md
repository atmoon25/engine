# Material Architecture Final Review

Date: 2026-05-25

Scope reviewed:
- All files listed for Plans 1-6
- `git status --short` / `git diff --name-only`
- `packages/core/src/index.ts` exports
- Typecheck for core and WebGL renderer

## Git Diff / Status

`git diff --name-only` only reports modified tracked files:
- `packages/core/src/index.ts`
- `packages/core/src/materials/live-material-params.ts`
- `packages/core/src/materials/watercolor-params.ts`
- `packages/core/src/types/history.ts`
- `packages/core/src/types/renderer.ts`
- `packages/core/src/types/wet-sim.ts`
- `packages/renderer-webgl/src/renderer.ts`

`git status --short` also shows the architecture files as untracked, including `.plans/material-architecture/`, `packages/core/src/engine/pipelines/`, `packages/core/src/materials/param-*`, `packages/core/src/stroke/contact-*`, `packages/core/src/surfaces/`, and the new material/surface/history/capability types.

## Verification

Ran:
- `pnpm --filter @drawtopia/engine-core run typecheck` - FAIL
- `pnpm --filter @drawtopia/engine-renderer-webgl run typecheck` - PASS

Core typecheck failures include:
- `packages/core/src/engine/operations/history-ops.ts:25`: `material_state_delta` was added to `HistoryPayload` but `applyPayload` does not handle it.
- `packages/core/src/materials/param-reader.ts:16`: invalid `process as Record<string, unknown>` casts and `NODE_ENV` access.
- `packages/core/test/helpers/mock-renderer.ts:81` and many tests: `DrawingRenderer` now requires `materialCapabilities`, `registerMaterialExtension`, and `getMaterialExtension`, but test renderers were not updated.

## Plan 3 - Material Params Framework

Design match: Partial.

The schema, reader, resolver, registry, family schemas, and compatibility wrappers exist. `resolveWatercolorParams` and `resolveLiveMaterialParams` route through `getResolver`, and `index.ts` exports the public pieces.

Bugs / type errors:
- Core typecheck fails in `param-reader.ts:16-17` because `process` is cast directly to `Record<string, unknown>`.
- Watercolor schema uses `clamp: false` for many numeric fields that declare bounded constraints, e.g. `flow`, `wetness`, and `pigmentLoad` at `packages/core/src/materials/schemas/watercolor-schema.ts:6-29`. The plan explicitly required clamping by default and rejecting invalid numbers.
- The schema framework is not integrated into module dispatch as described. `resolveStrokeMaterialParams` exists, but runtime paths still mainly call the compatibility wrappers.

Backward compat: Partial.

Existing wrapper function names are preserved. However, watercolor resolution behavior changed: fields with declared min/max are no longer clamped because the schema sets `clamp: false`, unlike the plan's stated validation contract.

Issues to fix before merge:
- Fix `param-reader.ts` type errors.
- Decide and enforce validation semantics consistently, especially watercolor clamping.
- Add focused tests for precedence, layer-exclusive fields, invalid enum fallback, NaN/Infinity fallback, and clamp behavior.

## Plan 4 - Stroke Contact Provider

Design match: Partial.

The stateless evaluator and accumulator exist and are exported. They capture useful geometry, UV, texture alpha, and sparse contact tile functionality.

Bugs / type errors:
- No direct type errors from these files.
- The implementation is not wired into the existing consumers. `stroke-ops.ts` still uses `StrokeCoverageCache`, `WatercolorPaintSourceState`, `WatercolorStampPathState`, and live-material runtime paths directly.

Backward compat: Yes for runtime behavior, because the old paths remain active.

Issues to fix before merge:
- Either integrate the provider into paint-source, watercolor, and live-material paths per plan, or explicitly mark this as unused scaffolding rather than “implementation complete.”
- Add parity tests against `StrokeCoverageCache` for hardness, custom shape, texture mapping, and PaintSource UVs.

## Plan 6 - Renderer Material API

Design match: Partial.

Namespaced capability constants, an extension interface, capability checking helper, and WebGL renderer methods were added. Legacy flat watercolor capabilities remain for compatibility.

Bugs / type errors:
- Core typecheck fails broadly because test renderers implementing `DrawingRenderer` do not implement the new required members, starting at `packages/core/test/helpers/mock-renderer.ts:81`.
- `DrawingRenderer.getCapabilities()` still returns the old flat object, not the planned namespaced `ReadonlyMap`.
- The runtime capability checks in `stroke-ops.ts` still use old flat flags, so the new `checkMaterialCapabilities` path is not the active gate.

Backward compat: Partial.

Runtime WebGL compatibility is mostly preserved because old optional wet APIs and flat flags remain. Source compatibility is broken for all custom/test renderers because the new extension members are required rather than optional or adapted in helpers.

Issues to fix before merge:
- Update all renderer test doubles and custom renderers, or make the new API optional during migration.
- Handle capability checks through one coherent path. Right now old and new systems coexist without a clear source of truth.
- Add `material_state_delta` handling to history if the new material API relies on it.

## Plan 1 - Route Pipeline

Design match: No / very partial.

Pipeline type files and four pipeline factories exist, but the actual dispatcher was not migrated. `packages/core/src/engine/operations/stroke-ops.ts` still contains the old route-specific WeakMaps and branches: `wetStrokes`, `paintSourceStrokes`, `liveMaterialStrokes`, and `drawStampsOrSplats` at lines 133-217, with route-specific begin/finalize/cancel branches later in the file.

Bugs / type errors:
- The pipeline files compile, but `watercolor-wet-pipeline.ts:34-43` has a real runtime crash if ever used: when `state` is missing it returns an object that dereferences `state!.resolvedParams`.
- `PipelineRegistry.select()` maps `unsupported-material` to `classic-raster` at `pipeline-registry.ts:29-30`, which can silently draw an unsupported material instead of returning the router error the plan requires.
- The pipeline lifecycle interface does not match the plan: no `validate`, no `routeKinds`, no input-event-driven `begin/append/finalize`, and less complete context.

Backward compat: Mostly preserved only because the new pipeline code is unused.

Issues to fix before merge:
- Wire `stroke-ops.ts` to the registry and delete the old route-specific WeakMaps/branches, or remove the unused pipeline files until the migration is real.
- Fix the `watercolor-wet-pipeline.ts` null dereference before any registration.
- Do not degrade unsupported routes to classic raster silently.

## Plan 2 - Surface Registry

Design match: Partial.

Core surface types and an engine-side `SurfaceRegistry` exist, including channel encoding detection and procedural source support.

Bugs / type errors:
- No direct type errors from these files.
- The registry is not integrated with the engine or renderer API. Existing runtime still uses paper texture registration (`registerPaperTexture`) and `paperTextures` rather than a generalized surface registry.
- No `SurfaceReadMask` type was implemented even though it is a core part of the plan's family-specific surface-reading contract.

Backward compat: Yes, because existing paper behavior remains active.

Issues to fix before merge:
- Add engine-facing `registerSurface` / `releaseSurface` / `getSurfaceInfo` or clearly defer this plan as scaffolding.
- Connect paper registration to the surface registry if this is meant to be the active architecture.
- Add tests for encoding detection and duplicate/release behavior.

## Plan 5 - State & History

Design match: Partial / not active.

`MaterialStateDelta` and a dispatch helper exist, and `HistoryPayload` was extended.

Bugs / type errors:
- Core typecheck fails because `history-ops.ts:25-37` does not handle the new `material_state_delta` variant.
- `OfficialEngineModule` and `ModuleRegistry` were not extended with the planned `applyMaterialDelta` / `dispatchMaterialDelta` contract.
- Live materials still emit `material_raster_state_delta` in `live-material-stroke.ts:549-560`; the new `material_state_delta` path is not used by stroke finalize.
- `applyMaterialStateDelta` drops visible tile restoration by synthesizing `visibleTiles: []` at `material-state-dispatch.ts:52-58`, so using it for acrylic/oil undo would restore simulation state without restoring visible layer pixels.
- Watercolor material delta application is an explicit no-op at `material-state-dispatch.ts:28-34`, so it does not provide the planned GPU undo/redo.

Backward compat: Partial.

Old `material_raster_state_delta` remains, so current live-material undo behavior is mostly preserved. Adding a new union member without applying it breaks exhaustive switching/typecheck.

Issues to fix before merge:
- Either fully route `material_state_delta` through history and module registry, or remove it from `HistoryPayload` until active.
- Preserve visible renderer state for acrylic/oil undo if replacing the old payload.
- Implement or explicitly defer watercolor capture/restore.

## `index.ts` Export Completeness

Mostly complete for the newly added public scaffolding:
- Exports material params/state delta types and helpers.
- Exports contact evaluator/accumulator.
- Exports surface types/registry.
- Exports material capability and extension types.
- Exports pipeline types/registry/factories.

Issues:
- `param-schema`, `param-reader`, `param-resolver`, `schema-registry`, schemas, and `resolveStrokeMaterialParams` are not exported from `index.ts`. If they are intended as public framework APIs, exports are incomplete.
- `MaterialLayerParams`, `ResolvedMaterialParams`, and family-specific resolved input types are not exported from `index.ts`.

## Overall Verdict

FIX BEFORE MERGE.

The implementation is not merge ready. The core package does not typecheck, several new architecture layers are unused scaffolding, and Plan 1/5/6 are not wired into the active runtime paths. The most urgent blockers are the core type errors, the required renderer interface breakage in tests/custom renderers, missing `material_state_delta` history handling, and the unused route pipeline implementation.
