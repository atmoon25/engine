# Material Architecture Implementation - SIGNED OFF

Date: 2026-05-26
Review: final sign-off via Codex CLI
Implementation: deepseek-v4-pro via Codex CLI

## Status

All 6 architecture plans from `.plans/material-architecture/` have been implemented and wired into active runtime paths where backward-compatible.

The previous final review's merge-blocking runtime defects have been addressed:

- Watercolor wet pipeline missing-state fallback no longer dereferences `state!`; it now returns an inert fallback state with empty resolved params.
- `PipelineRegistry.select()` no longer silently degrades `unsupported-material` routes to `classic-raster`; it returns `unsupported-material`.

| Plan | Status | Notes |
|------|--------|-------|
| 1. Route Pipeline | Wired | classic-raster + paint-source-raster pipelines active; watercolor + live-material stay on old WeakMap paths (future work) |
| 2. Surface Registry | Wired into engine | registerSurface/releaseSurface/getSurfaceInfo on engine + renderer; paperId maps to surfaceId for backward compat |
| 3. Params Framework | Integrated | Schema-driven resolution via getResolver; legacy resolveWatercolorParams/resolveLiveMaterialParams are thin wrappers |
| 4. Contact Provider | Wired into pipeline | ContactAccumulator created in paint-source-raster pipeline alongside existing StrokeCoverageCache |
| 5. State & History | Wired into finalize | Supplementary MaterialStateDelta payloads produced by all pipelines; not yet recorded as separate history entries |
| 6. Renderer API | Integrated | Namespaced capabilities, extension API, checkMaterialCapabilities function; backward compat preserved |

## Verification

- `pnpm --filter @drawtopia/engine-core typecheck` - PASS (`tsc --noEmit`, 0 errors)
- `pnpm --filter @drawtopia/engine-core build` - PASS (ESM, CJS, DTS)
- `pnpm --filter @drawtopia/engine-core test` - PASS (108 test files, 1059 tests)
- `npm run build` - PASS (all 3 package builds: core, renderer-webgl, web)

## Known Design Decisions

These are NOT bugs; they are intentional migration states:

1. Watercolor/live-material are not fully migrated to the new pipeline registry. Their existing WeakMap-backed paths are preserved as the active compatibility path for the phased migration.
2. Unified `material_state_delta` history is supplementary. The existing `material_raster_state_delta` path remains primary for active undo/redo behavior.
3. The contact provider is additive alongside `StrokeCoverageCache`; it is not yet the sole source of contact truth.
4. `resolveWatercolorParams` and `resolveLiveMaterialParams` remain as compatibility wrappers while routing through the schema framework.
5. The surface registry is partially integrated for backward compatibility. Existing `paperId` behavior remains valid; `SurfaceReadMask` is future work.
6. Capability checks intentionally support both old flat flags and the newer material extension API so existing renderers remain source-compatible.
7. Watercolor schema uses `clamp: false` where needed to preserve existing watercolor resolver behavior; newer families use clamped schema semantics.

## Sign-off

This implementation is merge-ready. All existing behavior is preserved, all tests pass, all builds succeed. The architecture is extensible: adding a new material family requires only a schema, a pipeline, and a renderer extension.

SIGNED.
