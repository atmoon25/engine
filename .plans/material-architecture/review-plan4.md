# Review: Plan 4 Stroke Contact Provider

## Summary

The implementation does not yet match the Plan 4 design. It adds a useful evaluator-like function and accumulator-like factory, but the public API, accumulator responsibilities, coordinate math, and exports diverge from the plan in ways that would make downstream PaintSource/watercolor/live-material refactors difficult or behaviorally different from the existing `StrokeCoverageCache`.

Typecheck was run with:

```sh
pnpm --filter @drawtopia/engine-core typecheck
```

It fails in pre-existing-looking `src/materials/param-reader.ts` errors, not in the new stroke contact files.

## Critical

### Stamp PaintSource UV is wrong for `stamp` sampling

`computeMappingUv('stamp')` returns normalized coordinates:

```ts
return { u: dx / s, v: dy / s }
```

at `packages/core/src/stroke/contact-evaluator.ts:98-100`.

The existing PaintSource sampler uses raw centered document-pixel offsets for stamp space:

```ts
return sampleResolvedPaintSourceAtPoint(paint, { x: dx, y: dy })
```

at `packages/core/src/engine/operations/stroke-coverage.ts:106-109`.

Plan 4 says PaintSource UVs are the single source of truth for document/stroke/stamp sampling. With the current implementation, any caller using `CoverageSample.paintSourceUv` for `paintSamplingSpace === 'stamp'` will sample at a different scale than current behavior. This will break stamp-local gradients/patterns/images.

Recommendation: expose a dedicated `evalPaintSourceUv` and make stamp mode return `{ u: docX - stamp.position.x, v: docY - stamp.position.y }`, matching `sampleAtPixelForStamp`.

### Accumulator rasterization samples pixel corners, not pixel centers

`createContactAccumulator.appendStamp()` calls `evalContactAlpha(..., { x, y }, ...)` at `packages/core/src/stroke/contact-accumulator.ts:150-161`.

The existing rasterizer evaluates each document pixel at its center:

```ts
const dyPx = y + 0.5 - cy
const dxPx = x + 0.5 - cx
...
this.sampleTextureAlpha(..., x + 0.5, y + 0.5)
```

at `packages/core/src/engine/operations/stroke-coverage.ts:446-474`.

This shifts hardness falloff, custom-tip UVs, and document/stroke texture sampling by half a pixel compared with the current source of truth. It also changes which edge pixels are included for small stamps.

Recommendation: either make the accumulator pass `{ x: x + 0.5, y: y + 0.5 }` into the evaluator while storing coverage at integer `(x, y)`, or document that callers must pass pixel-center coordinates and update the accumulator accordingly.

### The implementation does not provide the planned accumulator contract

The plan calls for `ContactAccumulator` to be a path/tile storage primitive with:

- constructor `(documentSize, tileSize)`
- `appendStamps(stamps): ContactStampMeta[]`
- `getStampMetadata()`
- `recordCoverage(tileX, tileY, localIdx, alphaByte)`
- `obtainTile()`
- `getTiles()`
- `getTile()`
- `drainDirtyTiles()`

The implementation instead exports a `createContactAccumulator(brush, resolvedCoverage, textureMapping, paintSamplingSpace)` factory whose accumulator rasterizes stamps internally and exposes only latest-stamp state plus `getContactTiles(tileSize)` (`packages/core/src/stroke/contact-accumulator.ts:38-82`).

This reverses the design boundary in the plan: the accumulator now owns brush config and calls the evaluator, instead of letting higher-level orchestration call the evaluator and write coverage. It also cannot support the planned consumers that need ordered metadata for every stamp, dirty tile draining, or caller-driven coverage writes.

Recommendation: rework this to the planned class/storage API, or update the architecture plan and downstream migration assumptions. As-is, it is not a drop-in Plan 4 implementation.

## High

### Stateless evaluator exports are incomplete and do not match the plan

The plan calls for exported pure functions:

- `evalContactAlpha(config, stampMeta, docX, docY): number`
- `evalTextureAlpha(...)`
- `evalPaintSourceUv(...)`
- `evalHardnessFalloff(...)`

The implementation exports only `evalContactAlpha` and `CoverageSample` from `packages/core/src/stroke/index.ts:1-4`, and `packages/core/src/index.ts:43-50`.

`evalTextureAlphaAndUv`, `computeMappingUv`, and `hardnessFalloff` are private. There are also no exported `ContactConfig` or `ContactStampMeta` types. This prevents other routes from using the evaluator as the canonical kernel described by Plan 4.

Recommendation: export the planned evaluator functions/types, or at minimum export separate `evalPaintSourceUv`, `evalTextureAlpha`, and `evalHardnessFalloff` APIs with stable signatures.

### Accumulator is not document-bounded

The plan's accumulator constructor includes `documentSize`, and the current `StrokeCoverageCache` clamps raster bounds to the document:

```ts
const minX = Math.max(0, ...)
const maxX = Math.min(this.documentSize.width - 1, ...)
```

The new accumulator has no document size and iterates unclamped bounds at `packages/core/src/stroke/contact-accumulator.ts:142-151`. `getContactTiles()` can therefore emit negative tile coordinates or tiles outside the document.

That is a behavior change from `StrokeCoverageCache` and a likely renderer/writeback hazard if these tiles are consumed directly.

Recommendation: include `documentSize` in the accumulator and clamp the integer raster bounds before sampling/writing coverage.

### `textureMapping` is unused and rolling rejection is not at the promised level

`createContactAccumulator()` accepts `textureMapping` at `packages/core/src/stroke/contact-accumulator.ts:77-82`, but the parameter is never read. The comment says a runtime guard rejects `rolling` at this level (`contact-accumulator.ts:72-74`), but no such guard exists.

Rolling can still throw indirectly via `toEvalSpace(brush.texture.mapping)` in `evalContactAlpha` (`contact-evaluator.ts:64-69`), but that is not the typed/configured lock-time path described by the plan, and the explicit accumulator parameter is misleading dead API.

Recommendation: remove the unused parameter or use it as the effective validated mapping and throw immediately if it is unsupported. Prefer retaining lock-time rejection through `resolveBrushCoverage` as the primary guard.

### `evalContactAlpha` signature and opacity semantics diverge from the plan

Plan 4 defines `evalContactAlpha(config, stampMeta, docX, docY): number`, with contact alpha factoring in hardness, shape, texture, `strokeOpacity`, and `stamp.opacity`.

The implementation returns a `CoverageSample`, and `totalAlpha` deliberately excludes `stamp.opacity * strokeOpacity` (`packages/core/src/stroke/contact-evaluator.ts:182-188`, `297-306`). The accumulator applies those scalars later (`contact-accumulator.ts:147`, `164`).

The decomposition itself is reasonable, but the function name/API no longer matches the plan's "contact alpha" contract. Callers could easily treat `totalAlpha` as final coverage and miss opacity.

Recommendation: either rename/split this as `evalCoverageSample()` plus a planned `evalContactAlpha()` that returns final alpha, or update Plan 4 and exports so the scalar exclusion is explicit across all consumers.

## Medium

### `CoverageSample` decomposition is mostly correct, but `textureUv` is ambiguous

The fields `geometricAlpha`, `shapeAlpha`, `textureAlpha`, and `totalAlpha = geometric * shape * texture` are correctly decomposed at `packages/core/src/stroke/contact-evaluator.ts:44-58` and `297-306`.

However, `textureUv` stores "conceptual" unscaled coordinates from `computeMappingUv()` (`contact-evaluator.ts:119-126`, `268-286`), while actual texture sampling uses period-normalized `su/sv` (`contact-evaluator.ts:128-172`). For `stamp`, the returned conceptual UV is normalized unrotated document offset (`dx / stamp.size`) while actual per-stamp texture sampling is rotated local `lx / period + 0.5`.

That may be fine as debug metadata, but it is not the actual texture sampling UV and should not be used by consumers expecting the sampled coordinates.

Recommendation: rename it to `textureMappingCoord` or return both conceptual and sample UV. The planned `evalTextureMappingUv` should expose the actual pre-rotation sampling UV.

### Custom tip mask sampling is correct only when callers pass center coordinates

The evaluator samples custom shape alpha in stamp-local UV using `nx/ny -> [0,1]` (`packages/core/src/stroke/contact-evaluator.ts:257-264`), which matches the old rasterizer's mask math (`stroke-coverage.ts:461-468`).

The issue is not the UV formula itself; it is that the new accumulator passes integer corners. Direct evaluator callers can get correct behavior by passing pixel centers, but the bundled accumulator cannot.

Recommendation: fix accumulator sampling coordinates and document the evaluator coordinate convention.

### Procedural texture mapping logic mostly matches existing CPU rules

The actual sampling branches in `evalTextureAlphaAndUv()` match the old `sampleTextureAlpha()` structure:

- document: `doc / (scale * naturalPeriod)`
- per-stroke: `(cumulativeDistance + projection) / period`
- per-stamp: rotated local `lx/ly`, scaled by `scale * stamp.size`, shifted by `0.5`
- texture rotation applied before asset/procedural sampling

Compare `packages/core/src/stroke/contact-evaluator.ts:132-172` with `packages/core/src/engine/operations/stroke-coverage.ts:598-645`.

The remaining behavior gap is again coordinate input: the accumulator supplies integer coordinates, while old code supplies pixel centers.

### Dirty tracking marks pixels dirty even when coverage does not change

In `appendStamp()`, `updateDirty(x, y)` runs even when `alpha <= prev` and `coveragePixels` is not modified (`packages/core/src/stroke/contact-accumulator.ts:167-173`).

This makes `getDirtyRect()` over-report. It is not a correctness issue for final alpha, but it can cause unnecessary preview/update work.

Recommendation: call `updateDirty()` only inside `if (next !== prev)`.

### No tests accompany the new evaluator or accumulator

Plan 4 explicitly calls for equivalence tests against `StrokeCoverageCache`, UV mapping tests, accumulator metadata tests, and integration checks. None are present in the reviewed files.

Given the half-pixel and stamp-UV regressions above, the missing tests are material.

## Low

### Hardness falloff math matches the existing implementation, but is private

The falloff formula at `packages/core/src/stroke/contact-evaluator.ts:27-35` matches the old `hardnessFalloff` at `packages/core/src/engine/operations/stroke-coverage.ts:143-160`.

The plan asks for `evalHardnessFalloff` as an exported function. Current behavior is correct internally, but the export is missing.

### Path tracking matches the old tangent/distance rule, but only latest metadata is retained

`appendStamp()` computes first tangent `(1,0)`, then normalizes current minus previous and increments cumulative distance (`packages/core/src/stroke/contact-accumulator.ts:106-127`). This matches `StrokeCoverageCache.recordStampMetadata()` (`stroke-coverage.ts:370-394`) and the plan's tangent rule.

The missing piece is the ordered metadata list and `appendStamps()` return value required by the plan.

### Public exports are internally consistent but incomplete

The barrel exports compile structurally:

- `packages/core/src/stroke/index.ts` exports `evalContactAlpha`, `CoverageSample`, `createContactAccumulator`, `ContactAccumulator`, and `ContactTile`.
- `packages/core/src/index.ts` re-exports those public symbols.

They are not "all exports correct" relative to Plan 4 because the planned evaluator functions/types and accumulator class/tile APIs are absent.

## Direct Answers

1. The implementation only partially matches the design. The evaluator exists, but the planned stateless APIs are not exported; the accumulator owns brush/evaluator work instead of path/tile storage; planned metadata and dirty-tile APIs are missing.
2. `CoverageSample` is decomposed correctly for `geometricAlpha`, `shapeAlpha`, `textureAlpha`, and pre-opacity `totalAlpha`, but this differs from the plan's final-alpha `evalContactAlpha` contract.
3. The hardness falloff formula matches the existing brush shape falloff, but it is private and relies on caller-provided coordinates being correct.
4. Custom tip masks are sampled with the right stamp-local UV formula in the evaluator, but the accumulator passes pixel corners, causing shifted sampling.
5. Actual procedural texture sampling uses the correct document/stroke/stamp mapping formulas, subject to the same pixel-center bug in accumulator usage. Returned `textureUv` is not the actual period-normalized sampling UV.
6. The accumulator correctly tracks latest cumulative distance and tangent, matching the old rule, but it does not retain/return the planned per-stamp metadata list.
7. Rolling is rejected indirectly by `toEvalSpace()`, but not at the accumulator/runtime-guard level claimed by the comment, and the `textureMapping` parameter is unused.
8. No new type errors were surfaced by package typecheck; typecheck currently fails in unrelated `materials/param-reader.ts`. Behavioral bugs are listed above.
9. Exports are internally consistent but incomplete relative to the plan.
