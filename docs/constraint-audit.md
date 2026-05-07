# Constraint / Mask / Coloring-Book Feature Audit

Generated: 2026-05-07

This audit catalogs every constraint, mask, fill-tuning, region, and coloring-book
feature. For each feature we determine: implementation status, test coverage,
documentation accuracy, public API exposure, and demo wiring.

---

## 1. Constraint Types

### 1.1 `kind: 'none'` (no constraint)

| Dimension | Status |
|-----------|--------|
| **Implementation** | Full. `resolveRasterConstraint` returns `{ kind: 'none' }` for undefined/null or `kind: 'none'`. `isPixelAllowedByConstraint` returns `true` for all pixels. Zero-overhead fast path. |
| **Tests** | Unit: `isPixelAllowedByConstraint` test for `kind: 'none'` (constraint-evaluator.test.ts). Integration: implicit — unconstrained strokes/fills exercise this path everywhere. |
| **Documentation** | Accurate. `docs/constraints.md` § "kind: 'none'" documented. |
| **Public API** | Exported: `RasterConstraint` type includes `{ kind: 'none' }`. |
| **Demo wiring** | Default path — all tools without an active mask use this. |
| **Gaps** | None. |

### 1.2 `kind: 'mask-inline'` (inline mask source)

| Dimension | Status |
|-----------|--------|
| **Implementation** | Full. Resolver validates dimensions, converts source to binary buffer via `resolveMaskSourceToBinaryData`, returns fresh copy. Three source variants: `binary-mask`, `alpha-mask`, `rgba-mask`. |
| **Tests** | Unit: `resolveMaskSourceToBinaryData` tests (alpha threshold, rgba channel extraction, luminance Rec.709, dimension mismatch, data length mismatch). Integration: `stroke-constraint.test.ts` tests copy-on-resolve semantics, blocked-beginStroke, outside-mode, eraser constraint. |
| **Documentation** | Accurate. `docs/constraints.md` § "mask-inline" — copy semantics, dimension matching, threshold defaults documented. One doc bug: docs reference `DEFAULT_RASTER_MASK_THRESHOLD` which is the re-exported alias `DEFAULT_ALPHA_MASK_THRESHOLD as DEFAULT_RASTER_MASK_THRESHOLD` — not a unique constant. |
| **Public API** | Exported: `RasterConstraint` union includes `mask-inline`. `RasterMaskSource`, `BinaryMaskSource`, `AlphaMaskSource`, `RgbaMaskSource` types exported. `resolveMaskSourceToBinaryData` exported. |
| **Demo wiring** | Direct use in standalone coloring-page test harness (`coloring-page-region-test.ts`) for inline binary masks. |
| **Gaps** | No test for `rgba-mask` with custom channel (only alpha default and luminance tested). No test for `rgba-mask` with red/green/blue channel selectors. |

### 1.3 `kind: 'mask-ref'` (registered mask asset reference)

| Dimension | Status |
|-----------|--------|
| **Implementation** | Full. Resolver looks up `MaskAssetRegistry`, validates dimensions against document, copies buffer for operation-locked snapshot. Registry tracks owned entries. |
| **Tests** | Unit: resolver tests for mask-ref lookup, copy-on-resolve, missing-target error, wrong-size error (constraint-evaluator.test.ts). Integration: `mask-lifecycle.test.ts` (clear-on-close, clear-on-new-doc, clear-on-dispose, survives layer-tree mutations). `stroke-constraint.test.ts` (mask-ref fill, mask-ref stroke, release-mid-stroke, defensive-copy mutation). |
| **Documentation** | Accurate. `docs/constraints.md` § "MaskAsset and MaskAssetRegistry", "Copy / lock behaviour", "Mask asset lifecycle", "Runtime-only mask assets". |
| **Public API** | Exported: `MaskAssetId`, `MaskAssetRegistry`, `RegisterRasterMaskInput`, `RasterMaskAsset`, `RasterMaskInfo` types. Engine methods: `registerRasterMask`, `releaseRasterMask`, `getRasterMask`, `getRasterMaskInfo`. |
| **Demo wiring** | Coloring-page mode (`coloring-page-mode.ts`) registers expanded masks via `registerRasterMask`, references via `mask-ref` in both stroke and bucket constraint providers. |
| **Gaps** | No test for `registerRasterMask` with custom id. No test for `registerRasterMask` with threshold override on alpha/rgba sources. No test for `list()` or `getInfo()` on the registry class directly (only engine-level `getRasterMaskInfo`). |

### 1.4 `kind: 'region-ref'` (region-map constraint)

| Dimension | Status |
|-----------|--------|
| **Implementation** | Full. Resolver looks up `RegionMapRegistry`, validates dimensions, calls `buildRegionBinaryMask` to produce a binary mask from the region map for the specific regionId. Resolves into the same `{ kind: 'mask', source: 'region' }` shape. |
| **Tests** | Integration: `region-fill.test.ts` tests region-ref stroke constraints — inside mode, outside mode, blocked-beginStroke, regionId validation, `regionId: 0` rejection, missing-target for unknown regionMapId. |
| **Documentation** | Accurate. `docs/constraints.md` mentions region maps under "Future work" but also documents the live `region-ref` at the `RegionConstraint` type. `docs/region-maps.md` covers the full region-map system. |
| **Public API** | Exported: `RegionConstraint` type (from `constraint.ts`), `RegionMapId`, `RegionId` types. Engine methods: `registerRegionMap`, `releaseRegionMap`, `getRegionMapInfo`, `getRegionIdAtPoint`, `fillRegion`, `fillRegionAtPoint`. |
| **Demo wiring** | Coloring-page mode resolves region under pointer and uses expanded mask (not direct region-ref for strokes). Strict `fillRegion` path available in standalone test panel. |
| **Gaps** | The `region-ref` constraint resolving via the resolver requires `regionMapRegistry` to be wired through in the input — region-map ops that don't wire it get `invalid_state`. The stroke ops engine wiring does pass it through. Verified region-ref is fully wired at stroke begin. |

### 1.5 `kind: 'alpha-lock'` (reserved, v1 stub)

| Dimension | Status |
|-----------|--------|
| **Implementation** | Stub. Resolver returns `unsupported_feature` error. Evaluator stubs return `true` (type completeness only — code is unreachable in practice). |
| **Tests** | One test: `alpha-lock returns unsupported_feature in v1` (constraint-evaluator.test.ts). |
| **Documentation** | Accurate. `docs/constraints.md` § "Future work — Real alpha-lock", "alpha-lock is reserved". All defaults and types defined for forward compat. |
| **Public API** | Exported: `DEFAULT_ALPHA_LOCK_THRESHOLD`. Type is part of `RasterConstraint`/`ResolvedRasterConstraint` unions. |
| **Demo wiring** | None. |
| **Gaps** | No implementation expected in v1. |

---

## 2. Mask Asset System

### 2.1 `MaskAssetRegistry` (registration, resolution, lifecycle)

| Dimension | Status |
|-----------|--------|
| **Implementation** | Full class with `register`, `get`, `getInfo`, `has`, `release`, `clear`, `list` methods. Runtime-only, document-scoped. |
| **Tests** | Integration: `mask-lifecycle.test.ts` (clear on closeDocument, clear on createDocument, clear on dispose, survives layer mutations). Engine tests for `registerRasterMask` return type. |
| **Documentation** | Accurate. `docs/constraints.md` § "MaskAsset and MaskAssetRegistry", "Mask asset lifecycle". |
| **Public API** | Exported: class `MaskAssetRegistry`, types `RegisterRasterMaskInput`, `RasterMaskAsset`, `RasterMaskInfo`. Engine methods listed in 1.3. |
| **Demo wiring** | Used by both coloring-page panels. |
| **Gaps** | No serialization (by design). No `resizeDocument` invalidation (by design — future work). |

### 2.2 `mask-source.ts` — source resolution utilities

| Dimension | Status |
|-----------|--------|
| **Implementation** | Full. `resolveMaskSourceToBinaryData` converts all three source kinds to binary Uint8Array. Rec.709 luminance, channel extraction, threshold clamping. |
| **Tests** | Unit tests: alpha threshold (128, 64), rgba alpha channel, rgba luminance Rec.709, dimension mismatch, data length mismatch. |
| **Documentation** | Not a separate doc — implementation documented in code comments. Referenced from `docs/constraints.md`. |
| **Public API** | Exported: `resolveMaskSourceToBinaryData` function. |
| **Demo wiring** | Called internally by resolver and registry. |
| **Gaps** | Red/green/blue channel extractors untested (code paths exist but no test for `channel: 'red'`, `'green'`, `'blue'` on rgba-mask). |

### 2.3 `constraint-resolver.ts` — constraint resolution logic

| Dimension | Status |
|-----------|--------|
| **Implementation** | Full. `resolveRasterConstraint` handles all five constraint kinds. Size validation, copy semantics, region-map integration, alpha-lock stub. |
| **Tests** | Unit tests for mask-inline copy, mask-ref lookup/copy, missing-target, alpha-lock stub, wrong-size error. |
| **Documentation** | Code-level doc covers resolution rules. Referenced from `docs/constraints.md`. |
| **Public API** | Exported: `resolveRasterConstraint` function, `ResolveRasterConstraintInput` type. |
| **Demo wiring** | Called by engine internals for every stroke/fill constraint. |
| **Gaps** | None identified. |

---

## 3. Per-Stroke Constraints

### 3.1 `beginStroke` constraint application

| Dimension | Status |
|-----------|--------|
| **Implementation** | Full. `StrokeInvocation.constraint` accepts `RasterConstraint`. Resolved at beginStroke time. First-point check: if start point is disallowed under the resolved mode, returns `blocked` error. Locked snapshot travels with `LockedStrokeConfig`. |
| **Tests** | Integration: `stroke-constraint.test.ts` — blocked beginStroke for inside-mode mask, blocked for outside-mode mask, accepted outside-mode. Copy-on-resolve — later mutation doesn't affect locked snapshot. Mask-ref stroke — releasing asset mid-flight has no effect. Outside-mode stroke acceptance/blocking. Eraser respects constraint. Wet stroke + constraint: renderer capability check rejects unsupported renderers. No-op constrained stroke doesn't record history. |
| **Documentation** | Accurate. `docs/constraints.md` § "Stroke invocation", "No-op detection at finalize", "Wet / watercolor strokes". |
| **Public API** | `StrokeInvocation` type includes `constraint?: RasterConstraint`. |
| **Demo wiring** | Coloring-page mode (`coloring-page-mode.ts`) provides constraint via `getStrokeConstraint()` which returns `{ kind: 'mask-ref', maskId }` expanded region. Toolbar brush/eraser picks it up via the capture-phase resolver. |
| **Gaps** | Preview-stage masking — active stroke preview is unmasked in v1 (documented). Wet pipeline: renderer's deposit shader clips pigment; diffusion after deposit is renderer's call. |

### 3.2 Constraint compositing at finalize (`applyConstraintToTiles`)

| Dimension | Status |
|-----------|--------|
| **Implementation** | Full. Post-composite read-modify-write: reads AFTER tiles, compares with BEFORE, restores BEFORE bytes for disallowed pixels. FBO y-up layout handled. Missing-BEFORE-tile safety guard. |
| **Tests** | Unit: `constraint-composite.test.ts` — restores BEFORE bytes for disallowed pixels, missing BEFORE tile doesn't clear pixels (no write). |
| **Documentation** | Accurate. `docs/constraints.md` § "Constraint application stage", "Performance posture". |
| **Public API** | Not directly exposed — internal helper called by `stroke-ops.ts` at finalize. |
| **Demo wiring** | Called internally by every stroke finalize. |
| **Gaps** | Only covers RGBA8 path. Wet pipeline uses shader-level masking instead. No test for 'outside' mode compositing (only tested in unit evaluator, not at the tile compositing level). No test for non-mask constraint kind pass-through. |

---

## 4. Fill Constraints & Tuning

### 4.1 `fillAtPoint` constraint support

| Dimension | Status |
|-----------|--------|
| **Implementation** | Full. `FillConstraint` (legacy `alpha-mask`/`binary-mask`) normalized to `mask-inline`. Full `RasterConstraint` also accepted. Constraint checked at seed pixel (blocked if disallowed), during traversal, and in polish passes. |
| **Tests** | Integration: `fill-operation.test.ts` — honors alpha mask when dimensions match, rejects wrong-size mask, mask-ref fill in `stroke-constraint.test.ts`. |
| **Documentation** | Accurate. `docs/fill-operations.md` § "Mask behavior (FillConstraint)". |
| **Public API** | `FillConstraint` type exported. `FillAtPointInput.constraint` field. |
| **Demo wiring** | Bucket tool (`bucket-tool.ts`) accepts optional `getConstraint()` from coloring-page mode. All five fill presets wired. |
| **Gaps** | `fillAtPoint` accepts the legacy `FillConstraint` shapes AND `RasterConstraint`. The legacy shapes are normalized internally. This dual-acceptance is intentional but creates two paths. `fillRegion` does NOT accept a constraint (it IS the coverage by definition). |

### 4.2 Fill tuning parameters

| Dimension | Status |
|-----------|--------|
| **Implementation** | Full. `FillTuning` with `tolerance`, `connectivity`, `maxPixels`, `gapClosing`, `edgeExpansion`, `speckleCleanup`. All with sensible defaults and max-cap clamping. |
| **Tests** | Integration: `fill-operation.test.ts` — `maxPixels` budget enforcement (NaN/negative/infinity validation), tolerance-based color matching. Speckle/edge/gap tests: none at the engine level — only preset definitions exist. |
| **Documentation** | Accurate. `docs/fill-operations.md` — full tuning shape, presets table, pass descriptions, defaults, no-partial-commit budget. |
| **Public API** | Exported: `FillTuning`, `FillGapClosing`, `FillEdgeExpansion`, `FillSpeckleCleanup`, `FillConnectivity` types. All defaults exported. All five `FILL_PRESET_*` frozen objects exported. |
| **Demo wiring** | Bucket tool preset selector maps `BucketPresetId` → preset. Default is `'sketchy'`. |
| **Gaps** | The fill algorithm implementation (fill-algorithm.ts) has gap-closing, edge-expansion, and speckle-cleanup passes that are NOT tested individually at the unit level. No tests prove the passes actually modify fill coverage correctly — only that maxPixels/validation/seed-matching work. This is a significant test coverage gap. |

### 4.3 Fill presets

| Preset | Tolerance | Gap Closing | Edge Expansion | Speckle Cleanup | Wired in Demo |
|--------|-----------|-------------|----------------|-----------------|---------------|
| `FILL_PRESET_STRICT` | 24 | 0 passes | 0 passes | 0 passes | Yes (bucket tool) |
| `FILL_PRESET_GENERAL` | 24 | 0 passes | 1 pass, tol=96 | 0 passes | Yes |
| `FILL_PRESET_SKETCHY_LINE` | 24 | 2 passes, thr=176, nbr=4 | 2 passes, tol=112 | 2 passes, tol=176, nbr=5 | Yes (default) |
| `FILL_PRESET_AGGRESSIVE_GAP_CLOSE` | 24 | 4 passes, thr=224, nbr=2 | 4 passes, tol=160 | 6 passes, tol=240, nbr=2 | Yes |
| `FILL_PRESET_COLORING_PAGE` | 24 | 0 passes | 1 pass, tol=80 | 0 passes | Yes (via bucket tool) |

All presets are `Object.freeze`d. All exported from the public barrel (`@drawtopia/engine-core`).

---

## 5. Region Fill / Coloring Page

### 5.1 `fillRegion` (deterministic region fill)

| Dimension | Status |
|-----------|--------|
| **Implementation** | Full. Writes every pixel where `regionMapData[i] === regionId`. No traversal, no tolerance. Single undoable history entry. |
| **Tests** | Integration: `region-fill.test.ts` — 19 tests covering fillRegion, fillRegionAtPoint, getRegionIdAtPoint, defensive copies, budget, blocked-during-stroke, locked-layer, unknown map id, region id 0 rejection, NaN coords, out-of-bounds. |
| **Documentation** | Accurate. `docs/fill-operations.md` § "Region fill". `docs/coloring-page-region-demo.md` § "Strict region fill vs. expanded-mask fill". |
| **Public API** | Engine methods: `fillRegion`, `fillRegionAtPoint`. Types exported. |
| **Demo wiring** | Standalone coloring-page test panel has toggle between strict region fill and expanded mask fill. Canvas-tab coloring-page mode uses expanded mask only. |
| **Gaps** | `fillRegion` does NOT accept a `constraint` field — it IS a coverage primitive from the region map. This is by design. |

### 5.2 Region map system

| Dimension | Status |
|-----------|--------|
| **Implementation** | Full. `RegionMapRegistry` with register/get/release/clear. `buildRegionBinaryMask` for extracting a single region. `getRegionIdAtPointInMap`. `resolveRegionMapSource` for uint8/uint16. |
| **Tests** | Integration test coverage for `getRegionIdAtPoint`, `fillRegion`, `getRegionMapInfo` defensive copy. |
| **Documentation** | Accurate. `docs/region-maps.md`, `docs/coloring-page-region-demo.md`. |
| **Public API** | Exported: `RegionMapRegistry`, `RegionMapAsset`, `RegionMapInfo`, `RegionMapSource`, `buildRegionBinaryMask`, `getRegionIdAtPointInMap`, `regionContainsId`, `resolveRegionMapSource`. Engine methods for register/release/getInfo/getRegionIdAtPoint/fillRegion/fillRegionAtPoint. |
| **Demo wiring** | Core of coloring-page mode. Region map registered from preprocessed image. |
| **Gaps** | Runtime-only (no serialization). |

### 5.3 Region cleanup algorithms

| Dimension | Status |
|-----------|--------|
| **Implementation** | Full in `@drawtopia/engine-core`. `analyzeRegionMap`, `cleanupRegionMap`, `mergeTinyRegions`, `renumberRegions`, `removeIsolatedLineNoise`, `closeTinyLineGaps`. Pure functions on Uint16Array. |
| **Tests** | Core tests in `region-map-cleanup.test.ts` covering: region stats, renumbering, tiny-region merge with tie-breaks, cycle prevention, cleanup orchestration, line noise removal, gap closing. |
| **Documentation** | Accurate. `docs/coloring-page-region-demo.md` § "Region cleanup / repair". |
| **Public API** | All exported from `@drawtopia/engine-core`. `REGION_MAP_CLEANUP_DEFAULTS`, `COLORING_PAGE_REGION_CLEANUP_DEFAULTS` (alias). |
| **Demo wiring** | Coloring-page test panel has "Apply Cleanup" / "Reset to Original Regions" controls. Sliders for minRegionPixels, mergeRadius, maxAutoMerge. Stats display + highlight-tiny overlay. |
| **Gaps** | `removeIsolatedLineNoise` and `closeTinyLineGaps` exported from core but NOT wired into the v1 cleanup pipeline — they require rerunning region detection. Documented as future work / opt-in. |

### 5.4 Coloring-page expanded mask (boundary-aware dilation)

| Dimension | Status |
|-----------|--------|
| **Implementation** | Demo-side (not core). `buildExpandedRegionMask` in `apps/demo/src/coloring-page/coloring-page-mask.ts`. Separable Chebyshev dilation + boundary-aware gate. `ExpandedMaskCache` bounded LRU (capacity 8). |
| **Tests** | Demo tests: `coloring-page-mask.test.ts` — dilation enters line pixels but never crosses into another positive region, nearest-region search, representative-pixel fallback, LRU cache. |
| **Documentation** | Accurate. `docs/coloring-page-region-demo.md` § "How the dilation stays boundary-aware", "Performance guardrails". |
| **Public API** | Not in core — demo-only code. |
| **Demo wiring** | Central to both coloring-page panels. Used for brush stroke constraints and expanded mask fills. |
| **Gaps** | Dilation radius is fixed (default 2). No workerization for mask generation. |

### 5.5 Coloring-page workerized preprocessing

| Dimension | Status |
|-----------|--------|
| **Implementation** | Full. Worker-client architecture in `apps/demo/src/coloring-page/`. CCL via union-find with path compression. AbortSignal cancellation (worker termination). Main-thread fallback. |
| **Tests** | Demo tests for region detection (connected regions, line pixels, 8-way connectivity, bounding rects, version stamps). Worker client test. |
| **Documentation** | Accurate. `docs/coloring-page-region-demo.md` § "Workerized preprocessing", "Tests". |
| **Public API** | Demo-only. |
| **Demo wiring** | Both coloring-page panels use `preprocessColoringPageImage` which routes through worker. |
| **Gaps** | Image decode/canvas readback still on main thread (documented). |

---

## 6. Constraint Compositing in Rendering

### 6.1 Stroke finalize masking (RGBA8 path)

| Dimension | Status |
|-----------|--------|
| **Implementation** | Full. `applyConstraintToTiles` in `constraint-composite.ts`. Called by `stroke-ops.ts` at finalize. Reads AFTER tiles, compares with BEFORE, restores BEFORE bytes for disallowed pixels. Handles FBO y-up. |
| **Tests** | Unit: two tests (basic clipping, missing-BEFORE safety). Integration: stroke constraint tests exercise the full path through `stroke-ops.ts`. |
| **Documentation** | Accurate. `docs/constraints.md` § "Constraint application stage — Strokes", "Performance posture". |
| **Public API** | Internal helper (not exported from public barrel). |
| **Demo wiring** | Implicit — every constrained stroke goes through this path. |
| **Gaps** | No 'outside-mode' compositing test at the tile level. No multi-tile test. |

### 6.2 Fill traversal constraint checking

| Dimension | Status |
|-----------|--------|
| **Implementation** | Full. `isPixelAllowedByConstraint` called at seed check, scanline walk, and polish pass validation in `fill-algorithm.ts`. |
| **Tests** | Unit: `isPixelAllowedByConstraint` and `isPointAllowedByConstraint` tests. Integration: alpha-mask fill test, mask-ref fill test. |
| **Documentation** | Accurate. `docs/constraints.md` § "Constraint application stage — Fill". |
| **Public API** | `isPixelAllowedByConstraint` and `isPointAllowedByConstraint` exported. |
| **Demo wiring** | Every constrained fill goes through this path. |
| **Gaps** | Polish passes (speckleCleanup) ignoring `lockedPixels` but still respecting `constraint` — this interaction is documented but not specifically tested. |

### 6.3 Wet pipeline constraint (renderer-level)

| Dimension | Status |
|-----------|--------|
| **Implementation** | Renderer-side. `supportsConstrainedWetStrokes` capability flag. Engine refuses constrained watercolor strokes if renderer doesn't advertise support. WebGL renderer multiplies mask into pigment mass in wet-deposit shader. |
| **Tests** | Integration: rejects constrained watercolor when renderer doesn't advertise support. |
| **Documentation** | Accurate. `docs/constraints.md` § "Wet / watercolor strokes". |
| **Public API** | `RendererCapabilities.supportsConstrainedWetStrokes` flag. |
| **Demo wiring** | Not directly wired — coloring-page mode uses `paint_raster` layer, not watercolor. |
| **Gaps** | Diffusion after deposit is not constrained by the engine — it's the renderer's call. Documented as Phase 1 baseline. |

---

## 7. Public API Coverage Summary

All listed items are exported from `@drawtopia/engine-core` barrel (`packages/core/src/index.ts`):

### Types (type-only exports)

| Type | Exported |
|------|----------|
| `RasterConstraint` | Yes |
| `ResolvedRasterConstraint` | Yes |
| `RegionConstraint` | Yes |
| `RasterMaskSource` | Yes |
| `BinaryMaskSource` | Yes |
| `AlphaMaskSource` | Yes |
| `RgbaMaskSource` | Yes |
| `ConstraintMode` | Yes |
| `MaskChannel` | Yes |
| `MaskAssetId` | Yes |
| `RegisterRasterMaskInput` | Yes |
| `RasterMaskAsset` | Yes |
| `RasterMaskInfo` | Yes |
| `ResolveRasterConstraintInput` | Yes |
| `RegionMapId` | Yes |
| `RegionId` | Yes |
| `FillConstraint` | Yes |
| `FillTuning` | Yes |
| `FillGapClosing` | Yes |
| `FillEdgeExpansion` | Yes |
| `FillSpeckleCleanup` | Yes |
| `FillConnectivity` | Yes |
| `FillAtPointInput` | Yes |
| `FillOperationResult` | Yes |
| `FillSkippedReason` | Yes |

### Constants

| Constant | Exported |
|----------|----------|
| `DEFAULT_CONSTRAINT_MODE` | Yes |
| `DEFAULT_MASK_CHANNEL` | Yes |
| `DEFAULT_ALPHA_MASK_THRESHOLD` | Yes |
| `DEFAULT_RASTER_MASK_THRESHOLD` | Yes (re-export alias) |
| `DEFAULT_COLORING_PAGE_ALPHA_MASK_THRESHOLD` | Yes |
| `DEFAULT_ALPHA_LOCK_THRESHOLD` | Yes |
| `FILL_PRESET_STRICT` | Yes |
| `FILL_PRESET_GENERAL` | Yes |
| `FILL_PRESET_SKETCHY_LINE` | Yes |
| `FILL_PRESET_AGGRESSIVE_GAP_CLOSE` | Yes |
| `FILL_PRESET_COLORING_PAGE` | Yes |
| `COLORING_PAGE_ALPHA_MASK_THRESHOLD` | Yes (from fill.ts) |
| `REGION_MAP_CLEANUP_DEFAULTS` | Yes |
| `COLORING_PAGE_REGION_CLEANUP_DEFAULTS` | Yes |
| All fill default constants | Yes |

### Classes

| Class | Exported |
|-------|----------|
| `MaskAssetRegistry` | Yes |
| `RegionMapRegistry` | Yes |

### Functions (value exports)

| Function | Exported |
|----------|----------|
| `resolveRasterConstraint` | Yes |
| `isPixelAllowedByConstraint` | Yes |
| `isPointAllowedByConstraint` | Yes |
| `resolveMaskSourceToBinaryData` | Yes |
| `buildRegionBinaryMask` | Yes |
| `getRegionIdAtPointInMap` | Yes |
| `regionContainsId` | Yes |
| `resolveRegionMapSource` | Yes |
| `analyzeRegionMap` | Yes |
| `cleanupRegionMap` | Yes |
| `mergeTinyRegions` | Yes |
| `renumberRegions` | Yes |
| `removeIsolatedLineNoise` | Yes |
| `closeTinyLineGaps` | Yes |

### Engine Methods (on `DrawingEngine`)

| Method | Exists |
|--------|--------|
| `registerRasterMask` | Yes |
| `releaseRasterMask` | Yes |
| `getRasterMask` | Yes |
| `getRasterMaskInfo` | Yes |
| `registerRegionMap` | Yes |
| `releaseRegionMap` | Yes |
| `getRegionMapInfo` | Yes |
| `getRegionIdAtPoint` | Yes |
| `fillRegion` | Yes |
| `fillRegionAtPoint` | Yes |
| `fillAtPoint` (with constraint) | Yes |

---

## 8. Known Gaps

### 8.1 Test coverage gaps

1. **Fill polish passes untested at algorithm level.** The `fill-algorithm.ts` gap-closing, edge-expansion, and speckle-cleanup passes have NO individual unit tests. Only the overall fill integration tests (no-partial-commit, maxPixels, alpha-mask constraint) exercise the algorithm. The actual visual output of polish passes (gap closing, edge expanding, speckle filling) is untested.

2. **RGB channel selectors untested.** `resolveMaskSourceToBinaryData` supports `channel: 'red' | 'green' | 'blue'` but only `'alpha'` (default) and `'luminance'` are tested.

3. **No 'outside' mode tile compositing test.** `applyConstraintToTiles` with `mode: 'outside'` is not tested at the tile level — only the evaluator has outside-mode tests.

4. **Multi-tile constraint compositing untested.** `applyConstraintToTiles` tests use single 4x4 tile. Multi-tile scenarios with coordinate crossing are not tested.

5. **Mask `register` with custom id untested.** The `id` field on `RegisterRasterMaskInput` is not covered by any test.

### 8.2 Documentation gaps / inaccuracies

1. **`DEFAULT_RASTER_MASK_THRESHOLD` is an alias.** `docs/constraints.md` refers to `DEFAULT_RASTER_MASK_THRESHOLD` as if it's a unique constant. It's actually `DEFAULT_ALPHA_MASK_THRESHOLD` re-exported under an alias. The doc table says "Default", the value (128) is correct, but the naming is misleading.

2. **`docs/constraints.md` region maps.** The doc lists region maps under "Future work" but the feature is already live (`region-ref` constraint, `fillRegion`). The same doc correctly documents `RegionConstraint` in the type section — the "Future work" note is stale.

3. **Fill presets table discrepancy.** `docs/fill-operations.md` § "Use a named preset" table says `FILL_PRESET_COLORING_PAGE` edge expansion tolerance is 80 — confirmed correct from source. The aggressiveness table below it also matches. No discrepancy found — confirmed accurate.

### 8.3 Feature gaps (by design)

1. **Mask assets are runtime-only.** No serialization in `exportRich`/`importRich`. Hosts re-register on load. (Documented intentional v1 limitation.)

2. **Preview-stage masking.** Active stroke preview in v1 is unmasked — only final committed pixels are masked. (Documented.)

3. **`alpha-lock` constraint.** Reserved type, returns `unsupported_feature`. (Documented.)

4. **`resizeDocument` mask invalidation.** Not implemented. (Documented as future work.)

5. **No manual merge/split tools** for region cleanup. (Documented as future work.)

6. **No persistent region edits** across reloads. (Documented as future work.)

7. **No feathered masks.** Binary only in v1. (Documented as future work.)

8. **No vector masks.** Binary raster only in v1. (Documented as future work.)

### 8.4 Demo wiring gaps

1. **Watercolor + constraint not demoed.** The engine supports constrained wet strokes via renderer capability, but coloring-page mode uses `paint_raster` layer, not watercolor. No demo wiring exercises constrained watercolor.

2. **`region-ref` constraint not directly demoed for strokes.** Coloring-page mode always uses the expanded mask → `mask-ref` path, never direct `region-ref` constraints on strokes. The strict `region-ref` path is only tested via unit/integration tests.

3. **`FILL_PRESET_COLORING_PAGE` in bucket tool.** The bucket tool (`bucket-tool.ts`) imports all five presets including `FILL_PRESET_COLORING_PAGE` but the coloring-page mode's bucket tool is not wired differently — it uses the same `getConstraint()` provider. The coloring page preset has `edgeExpansion: { passes: 1, tolerance: 80 }` while the expanded mask already tucks paint under the line. The interaction between preset edge expansion and expanded mask dilation is not visually verified in any test.

### 8.5 Minor issues

1. **`constraint-composite.ts` — no early return for empty tile arrays.** If `tiles` is empty, the function loops zero times and returns `{ maskedAfterTiles: [], clippedPixelCount: 0, missingBeforeTileCount: 0 }`. Correct but unoptimized — not a real gap.

2. **`resolveMaskSourceToBinaryData` — no test for `source.kind: 'unknown'` path.** The `unknown mask source kind` error branch is untested (line 118 of mask-source.ts).

3. **`MaskAssetRegistry.register` doesn't validate `documentWidth/documentHeight` are positive.** It passes them straight to `resolveMaskSourceToBinaryData` which does validate. No gap — validation exists downstream.

---

## Summary: Feature Maturity

| Feature | Maturity |
|---------|----------|
| Constraint types (none, mask-inline, mask-ref, region-ref) | ✅ Shipped |
| Alpha-lock (reserved stub) | ✅ Stub |
| Mask source resolution (binary, alpha, rgba) | ✅ Shipped |
| Mask asset registry (lifecycle, copy semantics) | ✅ Shipped |
| Stroke constraint (beginStroke check, finalize clipping) | ✅ Shipped |
| Fill constraint (traversal, polish pass) | ✅ Shipped |
| Fill tuning & presets | ✅ Shipped |
| Region fill (fillRegion, fillRegionAtPoint) | ✅ Shipped |
| Region map system (registry, analysis, cleanup) | ✅ Shipped |
| Coloring-page expanded mask (dilation, cache) | ✅ Shipped (demo) |
| Coloring-page workerized preprocessing | ✅ Shipped (demo) |
| Wet pipeline constraint (renderer-level) | ✅ Shipped |
| Constraint compositing (applyConstraintToTiles) | ✅ Shipped |

**Key risk**: Fill polish passes (gap-closing, edge-expansion, speckle-cleanup) have no unit-level tests verifying their correctness — only integration tests for surrounding infrastructure (validation, budget, history). The actual algorithmic behavior of these passes is untested.
