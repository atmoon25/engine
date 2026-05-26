# Watercolor Generalization Analysis

## 1. Executive Summary

Yes, several systems created or hardened for watercolor should be generalized, but mostly at the architectural boundary layer, not at the physics layer. The strongest reusable pieces are: explicit material routing by brush family and layer family, renderer capability gates that reject unsupported material features instead of silently falling back, the separation of PaintSource color from brush coverage/contact, document-fixed surface texture handling, and the idea that material strokes carry persistent non-RGBA state. The watercolor-specific pieces -- Kubelka-Munk K/S pigment math, wet maps, capillary/advect/diffuse/evaporate passes, edge darkening, backruns, granulation, and wet-layer baking -- should remain watercolor-owned. Acrylic and oil already have a more appropriate general path in the live material tile system, so the right direction is to generalize shared material contracts and routing around both systems, then keep each medium's behavior behind family-specific adapters.

## 2. Watercolor Systems Inventory

### Canonical Paint Operation Integration

Watercolor is now described as an extension of the canonical paint pipeline in `docs/paint-application-pipeline.md`: `Coverage x PaintSource x Constraint x Composite x History`, with watercolor consuming PaintSource as initial pigment deposit rather than as direct RGBA source-over paint. The same doc explicitly separates PaintSource, brush texture/custom tip coverage, paper texture, and watercolor material behavior.

This is already a general engine concept. Watercolor did not invent PaintSource, but watercolor forced the architecture to clarify that material simulation happens after incoming color/content and contact are known.

### PaintSource Acceptance In The Wet Pipeline

`docs/paint-source-strokes.md`, `packages/core/src/engine/operations/watercolor-deposit.ts`, and `packages/core/src/types/wet-sim.ts` show that watercolor accepts the same PaintSource kinds as regular strokes: solid, gradients, rainbow gradients, procedural patterns, and image patterns. Non-solid PaintSource is sampled per stamp for document/stroke sampling and can be sampled per fragment through a `pigmentFootprint` for stamp-local sampling.

This subsystem lives mainly in:

- `packages/core/src/engine/operations/watercolor-deposit.ts`
- `packages/core/src/types/wet-sim.ts`
- `packages/core/src/engine/operations/stroke-ops.ts`
- `packages/renderer-webgl/src/renderer.ts`
- `packages/renderer-webgl/src/shaders/wet-sources.ts`

Its job is to convert PaintSource color into watercolor pigment absorption values, not direct visible pixels.

### Watercolor Parameter Schema And Resolver

`packages/core/src/types/wet-sim.ts` defines `WatercolorParams`, `WatercolorLayerParams`, and `ResolvedWatercolorParams`. `packages/core/src/materials/watercolor-params.ts` merges family defaults, layer params, and brush params into one resolved bag.

The resolver distinguishes per-brush knobs from layer/sheet knobs:

- Brush-ish behavior: `flow`, `wetness`, `pigmentLoad`, `dilution`, `bleed`, `edgeDarkening`, `dryingRate`, `backrunStrength`, `pickup`, `depositRate`, `pigmentKS`, `capillaryRadius`, `rimWidth`, `surfaceTension`, cell controls.
- Layer/surface behavior: `absorbency`, `paperId`, `paperScale`, `initialWetness`, and layer defaults for paper/pigment behavior.

This is a watercolor-specific parameter set, but the merge shape is a reusable family-param pattern.

### WetSplatCommand Deposit Contract

`WetSplatCommand` is the renderer contract for initial watercolor deposit. It carries stamp pose, opacity, flow, pigment load, K-M color, texture seed, cumulative stroke distance, tangent, and optional per-stamp pigment footprint.

This lives in `packages/core/src/types/wet-sim.ts` and is produced by `stampsToWetSplats` in `packages/core/src/engine/operations/watercolor-deposit.ts`.

It is architecturally useful as an example of a family-specific material deposit command, but the specific fields are watercolor-coupled.

### K-M Pigment And Pigment Presets

Watercolor uses Kubelka-Munk absorption/scattering coefficients. Solid watercolor strokes can use calibrated pigment presets; non-solid PaintSource paths back-solve a single-constant K value from sampled sRGB.

This lives across:

- `packages/core/src/types/wet-sim.ts`
- `packages/core/src/materials/pigment-presets.ts`
- `packages/core/src/materials/kubelka-munk.ts`
- `packages/core/src/modules/wet-simulation-module.ts`
- `packages/core/src/engine/operations/watercolor-deposit.ts`
- the K-M compositor in the WebGL renderer stack

This is watercolor-specific by nature. It should not become the generic material color model for acrylic or oil.

### Wet Simulation Module

`packages/core/src/modules/wet-simulation-module.ts` owns engine-side wet state metadata: per-layer wetness estimates, layer params, resolved params, per-stroke K/S, staining, granulation, and tick scheduling. The GPU textures live in the renderer.

The module provides useful general precedents:

- Material modules can own per-layer and per-stroke state.
- A module can drive simulation ticks until quiescence.
- Material behavior can be renderer-backed while the engine tracks lifecycle metadata.

The actual wet-state model is watercolor-specific.

### Wet Renderer Surfaces And Shaders

The WebGL renderer has dedicated wet simulation storage and passes:

- `WetSimStore` for pigment/wet/velocity/display textures.
- `depositWetSplat` for additive pigment and wetness seeding.
- `tickWetSimulation` for capillary, advect, diffuse, front-edge deposit, and evaporate.
- `bakeDryWetLayer`, `bakeWetDebugView`, `discardWetLayer`, and `isWetLayer`.
- Shader sources in `packages/renderer-webgl/src/shaders/wet-sources.ts`.

This is a strong example of a material renderer backend, but the texture layout and passes should not be generalized as-is. Acrylic and oil need height/body/pickup/smear/workability channels rather than wetMap/velocity/K-M pigment textures.

### Renderer Capability Gates

Watercolor introduced explicit renderer capabilities:

- `supportsConstrainedWetStrokes`
- `supportsTexturedWetSplatDeposit`
- `supportsPerPixelWetPaintSourceDeposit`
- `supportsWatercolorPaperTexture`

`beginStrokeOp` checks these before allocating a stroke. This prevents incorrect fallback when a renderer cannot honor a requested material feature.

This pattern is highly general and should be reused for acrylic/oil.

### Brush Coverage In Wet Deposit

Watercolor Phase 2 made brush textures and custom tips modulate deposit mass in the wet shader. `lock-config.ts` resolves coverage assets once at stroke begin; `renderer.ts` snapshots GPU brush assets for the active wet stroke; `wet-sources.ts` mirrors brush coverage procedural sampling.

This reinforces the general contract already documented in `packages/core/src/types/brush.ts`: brush texture/custom tip is coverage/contact only, never RGB.

The contract is general. The duplicated shader implementation is route-specific.

### Paint Sampling Space Metadata

Watercolor carries `cumulativeStrokeDistance` and `tangent` in every wet splat so brush texture mapping and PaintSource sampling can align with the masked-source CPU path.

This is a general need for any stroke-local material route. Acrylic and oil already use `StrokeCoverageCache` and stamp metadata in `live-material-stroke.ts`, but there should eventually be one shared stroke metadata/contact provider instead of each route re-deriving it.

### Paper Texture And Surface Response

Watercolor has a separate paper texture registry and layer params (`paperId`, `paperScale`, `paperGrainStrength`, `paperTooth`, `granulation`). The renderer samples paper in document coordinates so the receiving surface is stable across strokes.

This lives in:

- `packages/core/src/types/wet-sim.ts`
- `packages/core/src/materials/watercolor-params.ts`
- `packages/core/src/engine/operations/stroke-ops.ts`
- `packages/renderer-webgl/src/renderer.ts`

The separation between brush texture and receiving surface texture is general. The public "paper" terminology and watercolor-specific uses of paper height are not fully general.

### Material Routing

`packages/core/src/engine/operations/live-material-router.ts` now names route decisions:

- `classic-raster`
- `paint-source-raster`
- `watercolor-wet`
- `live-material-acrylic`
- `live-material-oil`
- `unsupported-material`

This is the clearest candidate for generalization. It already routes watercolor, acrylic, and oil at a policy level and avoids classic fallback for live material strokes where that would leave hidden material state behind.

### Stroke Operation Branches

`packages/core/src/engine/operations/stroke-ops.ts` still contains most lifecycle branching: route validation, capability checks, session setup, dispatch, finalize, cancel, and route cleanup.

Watercolor-specific maps include:

- `wetStrokes`
- `wetPaintSourceState`
- `wetStampPathState`

Acrylic/oil-specific state lives in `liveMaterialStrokes`. PaintSource strokes live in `paintSourceStrokes`.

This is not where future material systems should keep accumulating complexity. It should be refactored toward route-specific pipeline handlers.

### Existing Acrylic/Oil Live Material System

Acrylic and oil already have a CPU material route:

- `packages/core/src/materials/live-material-params.ts`
- `packages/core/src/materials/material-tile-state.ts`
- `packages/core/src/materials/live-material-stroke.ts`
- `packages/core/src/modules/materials-module.ts`
- `packages/core/src/engine/operations/live-material-router.ts`

This system stores sparse material tiles with channels for color, mass, coverage, height, wetness, workability, tackiness, dryness, pickup, smear, and surface. It commits visible tiles plus material tile snapshots through `material_raster_state_delta`.

This is the better general substrate for opaque, body-bearing media. Watercolor should inform its contracts, not replace it.

### Demo Brush Families And Presets

`apps/demo/src/brushes/families.ts` shows watercolor, acrylic, and oil presets using the same `BrushDefinition` shape and `material.family` slot. Watercolor presets are currently much richer because the wet simulation exposes many knobs. Acrylic/oil presets are simpler and are resolved through `resolveLiveMaterialParams`.

This supports generalizing the brush material-family surface, while keeping each family param schema separate.

## 3. Generalization Candidates

### PaintSource As Canonical Incoming Color

- Already general: Yes.
- Trivial to generalize: Already done for regular brush strokes and live material strokes.
- Architecturally coupled: No. The coupling appears only where watercolor converts PaintSource to K-M pigment.
- Watercolor-specific by nature: No.

Recommendation: Keep PaintSource unchanged. Acrylic and oil should continue sampling it into material color/mass through the live material path. Do not introduce a separate "pigment color" input for non-watercolor media.

### Brush Texture And Custom Tip As Coverage/Contact

- Already general: Mostly yes.
- Trivial to generalize: Conceptually yes; implementation still has duplicated CPU/GPU samplers.
- Architecturally coupled: Moderately. Watercolor mirrors CPU brush coverage logic in GLSL.
- Watercolor-specific by nature: No.

Recommendation: Generalize the provider contract: "coverage/contact alpha at document pixel, with document/stroke/stamp mapping metadata." Avoid generalizing the watercolor shader code directly.

### Material Family Routing

- Already general: Partially. `live-material-router.ts` covers watercolor, acrylic, oil, and unsupported routes.
- Trivial to generalize: Moderate. The route decision exists, but lifecycle execution remains embedded in `stroke-ops.ts`.
- Architecturally coupled: Yes, to stroke session lifecycle and renderer capabilities.
- Watercolor-specific by nature: No.

Recommendation: This is the highest-impact generalization. Create route/pipeline boundaries around the existing routes before adding more medium behavior.

### Renderer Capability Gating

- Already general: Pattern yes; capability names are watercolor-specific.
- Trivial to generalize: Yes for new capabilities.
- Architecturally coupled: Low. Begin-time validation already has the necessary inputs.
- Watercolor-specific by nature: No.

Recommendation: Add analogous live material capabilities when needed, such as material tile preview, material height lighting, material pickup/smear, material lifecycle, and material debug views. Keep unsupported paths explicit.

### Family Params And Layer Params Resolution

- Already general: Pattern yes; implementations are family-specific.
- Trivial to generalize: Moderate.
- Architecturally coupled: Low to moderate.
- Watercolor-specific by nature: The current fields are watercolor-specific.

Recommendation: Keep separate resolvers per family but standardize the shape: defaults + layer params + brush params, with documented layer-exclusive fields.

### Material Layer State

- Already general: Yes in `MaterialLayerState` for acrylic/oil; no for watercolor GPU wet state.
- Trivial to generalize: No. Watercolor state is GPU texture state, while acrylic/oil state is CPU sparse tiles.
- Architecturally coupled: High for history, persistence, renderer, and undo.
- Watercolor-specific by nature: The wet texture state is watercolor-specific, but the need for material state is general.

Recommendation: Generalize the history/persistence contract around material state deltas, not a single shared internal state layout.

### Surface Texture Registry

- Already general: Conceptually yes; implementation is named paper and lives in the watercolor renderer path.
- Trivial to generalize: Moderate.
- Architecturally coupled: Moderate, because renderer APIs and layer params use paper names.
- Watercolor-specific by nature: Paper is watercolor-specific terminology, but document-fixed receiving surface response is general.

Recommendation: Introduce a generalized surface texture abstraction later, with watercolor keeping `paperId` as an adapter or alias. Acrylic/oil can use surface tooth/canvas without putting it in brush texture.

### Stroke Metadata For Stroke-Local Sampling

- Already general: Partially. PaintSource CPU coverage and watercolor both track cumulative distance/tangent; live material strokes also use stamp metadata.
- Trivial to generalize: Moderate.
- Architecturally coupled: Moderate to stroke generation and cache internals.
- Watercolor-specific by nature: No.

Recommendation: Factor a shared stroke contact/metadata surface when route pipelines are introduced. It should serve PaintSource raster, watercolor, acrylic, oil, and future material routes.

### Preview/Final Parity Model

- Already general: Strongly established for PaintSource raster and live material CPU tiles; less complete for ongoing watercolor wet state.
- Trivial to generalize: Conceptually yes; implementation varies by route.
- Architecturally coupled: High to renderer/history.
- Watercolor-specific by nature: No.

Recommendation: Make preview/final parity a route contract. For tile-based material routes, preview tiles should come from the same material calculation as commit. Watercolor can remain special because simulation continues after stroke finalization.

### WetSplatCommand As A Generic Deposit Command

- Already general: No.
- Trivial to generalize: No.
- Architecturally coupled: High to K-M and wet shader uniforms.
- Watercolor-specific by nature: Mostly yes.

Recommendation: Do not turn `WetSplatCommand` into the generic material command. Instead, define a generic concept like `MaterialStrokeRuntime` or `MaterialDepositBatch`, with family-specific payloads behind it.

### K-M Pigment Model

- Already general: No.
- Trivial to generalize: No.
- Architecturally coupled: High to watercolor compositor and pigment textures.
- Watercolor-specific by nature: Yes.

Recommendation: Keep K-M isolated to watercolor. Acrylic/oil should use material color/mass/height/workability models.

### Wet Map, Velocity, Diffusion, Capillary, Evaporation

- Already general: No.
- Trivial to generalize: No.
- Architecturally coupled: High to WebGL wet surfaces and shader passes.
- Watercolor-specific by nature: Yes.

Recommendation: Do not generalize as "material simulation." The reusable idea is a ticking material lifecycle, not these passes.

### Edge Darkening, Backrun, Granulation, Cell Controls

- Already general: No.
- Trivial to generalize: No.
- Architecturally coupled: Medium to high.
- Watercolor-specific by nature: Yes.

Recommendation: Keep as watercolor params. Acrylic/oil may have superficially similar effects, but they should be expressed through body, tack, pickup, smear, dry brush, and surface tooth.

### Baking Wet Layers

- Already general: No.
- Trivial to generalize: No.
- Architecturally coupled: High to K-M compositor and GPU readback/copy.
- Watercolor-specific by nature: Mostly yes.

Recommendation: Treat bake as a watercolor lifecycle operation. Future material routes need their own commit/export model based on visible + material channel tiles.

## 4. Specific Recommendations

1. Generalize material route execution before generalizing material physics.

   `stroke-ops.ts` already has separate handling for classic raster, PaintSource raster, watercolor wet, and live material strokes. Move toward route-specific pipeline objects or helpers that own begin/append/finalize/cancel for each route. This reduces the risk of every future medium adding more weak maps and branches to one file.

2. Make `live-material-router.ts` the route policy center.

   It already names the right routes and prevents unsafe fallback for acrylic/oil erasing or family mismatches. Expand it to own more route validation and diagnostics, including renderer capability checks where practical.

3. Standardize family parameter resolution shape, not the parameter fields.

   Watercolor's `resolveWatercolorParams` and live materials' `resolveLiveMaterialParams` should stay separate, but both should follow the same documented precedence model: family defaults, layer/surface params, brush params, and layer-exclusive fields.

4. Promote a shared stroke contact/coverage provider.

   PaintSource raster, watercolor wet deposit, and acrylic/oil live material strokes all need the same basic facts: per-pixel coverage/contact alpha, stamp pose, cumulative stroke distance, tangent, texture mapping, resolved custom assets, and constraints. A shared provider would reduce duplicated CPU/GLSL behavior and make new material routes easier.

5. Generalize surface texture as receiving-surface state.

   Keep `paperId` for watercolor, but design a future `surfaceId` or material surface registry that can represent canvas tooth, paper grain, panel texture, or other document-fixed surfaces. Do not overload brush texture for this.

6. Keep K-M and wet simulation isolated.

   Acrylic/oil should not inherit K/S pigment, wetMap, velocity, capillary, or K-M compositing just because watercolor was first. Their production path should continue through sparse material tiles and channels such as mass, height, wetness, workability, tackiness, dryness, pickup, and smear.

7. Treat material history as the cross-medium hard problem.

   Acrylic/oil already commit material tile snapshots and visible tiles. Watercolor currently finalizes wet strokes with empty raster deltas and keeps GPU wet state alive. Do not force these into one storage model prematurely. Instead, define a common history interface where each material family can supply an appropriate delta or documented special behavior.

8. Reuse watercolor's explicit capability style.

   Future material features should fail clearly when unsupported. Hidden fallback to classic RGBA is dangerous for any material route because it can leave material state absent, stale, or visually inconsistent.

9. Preserve regular brush fast paths.

   Regular brushes should continue using classic raster or PaintSource raster routes. Generalization must not route ordinary solid brushes through material state unless the brush/layer pair explicitly asks for it.

## 5. Architecture Impact

### What Would Break If Watercolor Internals Were Generalized Directly

Generalizing `WetSplatCommand`, K-M pigment textures, wetMap, velocity, and wet shader passes as the shared material system would push acrylic and oil into the wrong model. Acrylic/oil need opacity, body, impasto height, tack/dry lifecycle, pickup, and smear. They do not need watercolor backruns, capillary diffusion, or K-M reflectance compositing as their primary representation.

It would also risk changing watercolor output. The current watercolor path has many calibrated interactions: deposit mass, pickup, rewetting, wetness seed, diffusion, capillary, edge deposit, evaporation, paper grain, and K-M composite. Pulling these through a generic abstraction too early would likely break visual tests and user-visible behavior.

### What Needs Refactoring

The main refactor target is `stroke-ops.ts`. It currently owns:

- begin-time material capability gates,
- lock-time route implications,
- route runtime allocation,
- stamp dispatch,
- preview updates,
- finalize behavior,
- history payload creation,
- route cleanup,
- cancellation.

This should be split into route-specific handlers while preserving behavior. A good target shape is:

- classic raster pipeline,
- PaintSource raster pipeline,
- watercolor wet pipeline wrapper,
- live material acrylic/oil pipeline.

The first step should be behavior-preserving extraction, not new physics.

### What Can Be Shared Safely

The following abstractions are safe to share:

- Material route decision and diagnostics.
- Renderer capability gates.
- Family param resolver conventions.
- PaintSource resolution and sampling.
- Brush coverage/contact resolution.
- Stroke metadata for document/stroke/stamp sampling.
- Constraint resolution and begin-block behavior.
- Material preview/final parity expectations.
- Material debug/memory reporting conventions.

### What Should Stay Family-Specific

The following should remain family-specific:

- Watercolor K-M pigment math and pigment presets.
- Watercolor wet texture layout and shader passes.
- Watercolor paper-driven capillary/granulation behavior.
- Watercolor wet-layer bake behavior.
- Acrylic/oil material tile channels and material pixel update rules.
- Acrylic/oil height lighting, pickup/smear, tack/dry lifecycle.
- Any future smudge-specific source/pickup model.

### History And Persistence Impact

This is the largest architectural gap. Acrylic/oil have a clear material tile delta path in the live material system. Watercolor has renderer-owned GPU state and module metadata, but not full wet texture history/persistence as tile deltas.

A shared material architecture should not assume all material state can be represented by the same tile channels. It should instead allow each material route to produce:

- visible tile deltas,
- material channel deltas,
- renderer/GPU state snapshots when feasible,
- or explicit no-history/special-history behavior where documented.

### Renderer Impact

The WebGL renderer already follows a useful pattern: capabilities, dedicated stores, memory stats, debug views, and route-specific APIs. Future renderer work should add material APIs for acrylic/oil without forcing them through wet-sim APIs.

Potential shared renderer concepts:

- material surface registry,
- material preview tile upload,
- material debug view bake,
- material memory accounting,
- per-family capability flags.

Potential non-shared renderer concepts:

- wet deposit shader,
- K-M compositor,
- wet simulation ping-pong textures,
- watercolor bake.

## 6. Conclusion

The systems that make sense to generalize are the boundaries watercolor helped clarify: material routing, explicit capabilities, PaintSource as canonical incoming color, brush coverage as contact/deposit modulation, document-fixed surface texture separation, parameter resolution conventions, and material-state history contracts. These are useful for regular brushes, acrylic, oil, smudge, and future media.

The systems that should not be generalized are the watercolor physics and storage internals: K-M pigment, K/S presets, wet splats, wet maps, velocity fields, capillary/diffusion/evaporation passes, backruns, granulation, and watercolor baking. They are valuable because they are specific.

Concrete next steps:

1. Extract route lifecycle handling from `stroke-ops.ts` behind behavior-preserving route/pipeline helpers.
2. Expand `live-material-router.ts` into the single source of route decisions and route diagnostics.
3. Standardize family parameter resolver conventions while keeping `WatercolorParams` and `LiveMaterialLayerParams` separate.
4. Build a shared stroke contact/coverage provider that material routes can consume.
5. Generalize paper into a receiving-surface abstraction only after route boundaries are stable.
6. Keep watercolor output locked down with existing tests while acrylic/oil mature through the live material tile path.
