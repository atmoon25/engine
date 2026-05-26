# Review: Plan 3 Material Params Framework

Reviewed files:

- `.plans/material-architecture/03-material-params-framework.md`
- `packages/core/src/materials/watercolor-params.ts`
- `packages/core/src/materials/live-material-params.ts`
- `packages/core/src/materials/param-schema.ts`
- `packages/core/src/materials/param-reader.ts`
- `packages/core/src/materials/param-resolver.ts`
- `packages/core/src/materials/schema-registry.ts`
- `packages/core/src/registry/param-dispatch.ts`
- `packages/core/src/types/material-params.ts`
- `packages/core/src/types/wet-sim.ts`
- `packages/core/src/materials/schemas/*.ts`

Validation run:

- `pnpm --filter @drawtopia/engine-core typecheck` - passed
- `pnpm --filter @drawtopia/engine-core test` - passed, 108 files / 1059 tests
- `pnpm --filter @drawtopia/engine-core test -- --runInBand` - not applicable; Vitest rejects `--runInBand`

## Summary

The core framework shape matches the plan: schema descriptors, field readers, resolver cache, family schemas, legacy wrappers, and a schema registry are present. Existing imports from `watercolor-params.ts`, `live-material-params.ts`, and `wet-sim.ts` still compile and the current test suite passes.

The main gaps are not compiler errors. They are contract drift from the plan and a few validation edge cases. The biggest design mismatch is that the plan makes `pigmentLoad` a shared resolved base field for every family, but acrylic/oil resolved params and schemas do not include it. The watercolor schema also deliberately preserves legacy no-clamp behavior, which conflicts with the plan's mandatory validation/clamping language.

## HIGH

No high-severity correctness issues found in the current implementation. Existing function signatures remain source-compatible, and the current core typecheck/tests pass.

## MEDIUM

### MEDIUM: Acrylic/oil do not implement the planned shared `pigmentLoad` base field

The plan defines `ResolvedMaterialParamsBase` as carrying both `family` and `pigmentLoad`, and explicitly calls `pigmentLoad` "the most commonly tweaked knob across families". The implementation's base type only has `family`, and `ResolvedAcrylicParams` / `ResolvedOilParams` do not include `pigmentLoad`. The acrylic/oil schemas also omit a `pigmentLoad` field.

Files:

- `packages/core/src/types/material-params.ts:8`
- `packages/core/src/types/material-params.ts:46`
- `packages/core/src/types/material-params.ts:64`
- `packages/core/src/materials/schemas/acrylic-schema.ts:3`
- `packages/core/src/materials/schemas/oil-schema.ts:3`

Impact:

- Consumers of `ResolvedMaterialParams` cannot rely on `pigmentLoad` as a common field, which breaks the plan's type-safety pattern.
- `ResolvedSmudgeParams` and `ResolvedWatercolorParams` have `pigmentLoad`; acrylic/oil do not, so the base abstraction is uneven.

Suggested fix:

- Either add `pigmentLoad` to acrylic/oil resolved types and schemas with documented defaults, or revise the plan/type comments to remove `pigmentLoad` from the shared base contract.
- If preserving legacy live-material output is important, keep `resolveLiveMaterialParams()` stripping `family` and also strip `pigmentLoad` from the legacy wrapper return, while `getResolver('acrylic' | 'oil')` returns the new discriminated shape.

### MEDIUM: Watercolor validation does not satisfy the plan's mandatory clamp contract

The plan says every resolver must clamp to `[0,1]` by default and reject NaN/Infinity. The live material schemas use `clamp: true`, but most watercolor fields use `clamp: false`, including `flow`, `wetness`, `pigmentLoad`, `dilution`, `bleed`, and other 0..1 fields. This preserves the old watercolor resolver, which accepted finite out-of-range values, but it diverges from Plan 3's validation strategy.

Files:

- `packages/core/src/materials/schemas/watercolor-schema.ts:6`
- `packages/core/src/materials/schemas/watercolor-schema.ts:214`
- `packages/core/src/materials/param-reader.ts:11`

Impact:

- Out-of-range watercolor params still pass through when finite.
- The framework's cross-family validation behavior is inconsistent: acrylic/oil clamp, watercolor mostly does not.

Suggested fix:

- Decide whether backward compatibility or the plan's validation contract wins for watercolor.
- If the plan wins, set `clamp: true` on watercolor numeric fields and add regression tests for low/high clamping.
- If legacy behavior wins, update the plan to explicitly call out watercolor as a compatibility exception.

### MEDIUM: Layer-exclusive watercolor field policy is implemented but conflicts with Plan 3 text and new input types

The implementation treats `pigmentDensity`, `paperGrainStrength`, `paperTooth`, and `granulation` as layer-exclusive, matching existing tests and the previous resolver behavior. However, the plan's input type section labels these as "Brush-overridable defaults at layer scope", and `WatercolorBrushParams` includes all four as brush fields. That makes the schema and type documentation disagree.

Files:

- `packages/core/src/materials/schemas/watercolor-schema.ts:30`
- `packages/core/src/materials/schemas/watercolor-schema.ts:102`
- `packages/core/src/materials/schemas/watercolor-schema.ts:150`
- `packages/core/src/materials/schemas/watercolor-schema.ts:166`
- `packages/core/src/types/material-params.ts:101`
- `packages/core/src/types/material-params.ts:172`

Impact:

- Authors can type a brush param such as `paperTooth`, but the resolver silently ignores it.
- The current behavior is probably correct for compatibility and is pinned by existing tests, but the framework docs/types make it easy for future users to misunderstand.

Suggested fix:

- Keep the schema layer-exclusive behavior unless the material model is intentionally changing.
- Update `WatercolorBrushParams` and the Plan 3 document/comments so layer-exclusive keys are not advertised as brush-overridable.
- Consider a separate `WatercolorLayerDefaultsParams` name/comment for layer-scoped values that are intentionally sheet/compositor scoped.

### MEDIUM: `resolveStrokeMaterialParams` does not match the planned dispatch API

The plan's dispatch helper accepts `LockedStrokeConfig`, reads `config.brush.material?.family`, and returns `null` for non-material strokes. The implementation accepts `family`, `brushParams`, and `layerParams` separately and always resolves.

Files:

- `packages/core/src/registry/param-dispatch.ts:11`

Impact:

- This is a useful low-level helper, but it is not the zero-overhead stroke dispatch API described in the plan.
- Future call sites following the plan will need another wrapper or mechanical changes.

Suggested fix:

- Either add the planned `resolveStrokeMaterialParams(config, layerParams): ResolvedMaterialParams | null` wrapper, or update the plan to describe the lower-level helper that was implemented.

## LOW

### LOW: `readString` ignores `maxLength`

`StringFieldConstraints` includes `maxLength`, and schemas define limits such as `paperId` max 64 and `surfaceState` max 32. `readString()` checks `minLength` but never rejects or truncates values above `maxLength`.

Files:

- `packages/core/src/materials/param-reader.ts:27`
- `packages/core/src/materials/schemas/watercolor-schema.ts:223`
- `packages/core/src/materials/schemas/acrylic-schema.ts:109`
- `packages/core/src/materials/schemas/oil-schema.ts:109`

Impact:

- Overlong strings can flow into resolved params despite schema constraints.

Suggested fix:

- Change `readString()` to reject strings where `v.length > constraints.maxLength`.
- Add a small resolver test for overlong `paperId` / `surfaceState`.

### LOW: No development warning for invalid enum values

The plan includes a `warnOnce()` development warning for invalid enum values. The implementation silently falls back to default.

Files:

- `packages/core/src/materials/param-reader.ts:42`

Impact:

- Silent fallback is safe at runtime but makes preset/schema authoring mistakes harder to spot.

Suggested fix:

- Add the planned `warnOnce()` path for invalid enum strings, gated to non-production.

### LOW: Framework APIs and new material-param types are not exported from the package root

The package root still exports legacy wrappers and wet-sim types, but not `getResolver`, schema registry helpers, `resolveStrokeMaterialParams`, or the new discriminated material param types.

Files:

- `packages/core/src/index.ts:203`
- `packages/core/src/index.ts:220`
- `packages/core/src/index.ts:245`

Impact:

- Internal code can deep-import the framework, but hosts cannot use the planned framework API through the package's public surface.

Suggested fix:

- If Plan 3 is meant to expose these APIs, export `ResolvedMaterialParams`, `ResolvedParamsFor`, `getResolver`, and optionally `registeredMaterialFamilies` / `resolveStrokeMaterialParams` from `packages/core/src/index.ts`.
- If the framework is intentionally internal for Phase 1, document that and keep the root exports legacy-only.

### LOW: `MaterialRasterLayer.materialParams` still only names watercolor-specific params

`MaterialRasterLayer.materialParams` is typed as `WatercolorLayerParams | Readonly<Record<string, unknown>>`. This is source-compatible but does not take advantage of the new `MaterialLayerParams` union.

Files:

- `packages/core/src/types/layer.ts:31`
- `packages/core/src/types/material-params.ts:208`

Impact:

- Acrylic/oil/smudge layer params are effectively untyped at the layer boundary.

Suggested fix:

- Change `MaterialRasterLayer.materialParams` to `import('./material-params.js').MaterialLayerParams | Readonly<Record<string, unknown>>` once circular type imports are checked.

### LOW: Schema/type drift is still manual

The plan mentions schema-driven type generation or compile-time assertions to keep runtime schemas and hand-written types aligned. The implementation uses hand-written resolved/input types and hand-written schema fields without an assertion.

Files:

- `packages/core/src/types/material-params.ts`
- `packages/core/src/materials/schemas/*.ts`

Impact:

- Future schema changes can silently diverge from TypeScript resolved types.

Suggested fix:

- Add type-level assertions or targeted tests that compare schema keys to resolved type keys for each family.

## Backward Compatibility Notes

- `resolveWatercolorParams(brushParams, layerParams): ResolvedWatercolorParams` is preserved.
- `resolveLiveMaterialParams(family, brushParams?, layerParams?): LiveMaterialLayerParams` is preserved, and the wrapper strips the new `family` discriminator before returning.
- Existing imports from `watercolor-params.ts`, `live-material-params.ts`, and `wet-sim.ts` still compile.
- `ResolvedWatercolorParams` now includes `family: 'watercolor'`, as planned. This is a runtime shape addition compared to the old type, but current tests and call sites tolerate it.

## Defaults Check

- `WATERCOLOR_DEFAULTS` values match the watercolor schema defaults, including `family: 'watercolor'`.
- Acrylic and oil schema defaults match the previous inline `resolveLiveMaterialParams()` defaults from `HEAD`.
- Smudge has a minimal schema with `pigmentLoad: 0`, matching the plan's open-question decision.

## Layer-Exclusive Handling Check

- The reader correctly ignores brush bags for fields marked `layerExclusive: true`.
- The implementation preserves the prior watercolor behavior for `absorbency`, `paperId`, `paperScale`, `initialWetness`, `paperGrainStrength`, `paperTooth`, `granulation`, and `pigmentDensity`.
- The main issue is documentation/type alignment, not resolver mechanics.
