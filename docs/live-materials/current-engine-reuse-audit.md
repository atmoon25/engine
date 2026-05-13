# Current Engine Reuse Audit

This audit documents the production engine as it exists today and identifies
which pieces should be reused, upgraded, or built new for a production Live
Materials engine. It is intentionally repo-grounded: "current facts" cite
actual files and functions; "recommendations" are forward-looking and do not
claim the production oil/acrylic engine exists.

## Scope And Non-Goals

This document covers:

- Stroke begin/append/finalize flow.
- PaintSource resolution and sampling.
- Brush coverage, custom tip, and brush texture handling.
- Constraint routing and final write protection.
- Classic preview/final paths, PaintSource tile paths, and watercolor wet paths.
- History, document persistence, renderer capability, and material layer seams.
- Existing tests that protect current behavior.

This document does not propose changing PaintSource semantics, brush texture
semantics, watercolor behavior, public engine APIs, or the existing QA renderers.

## Current Architecture Map

### High-level stroke routes

The production stroke engine currently has three meaningful routes inside
`packages/core/src/engine/operations/stroke-ops.ts`:

```text
beginStrokeOp
  -> validate document, layer, brush, input, lock state
  -> resolve RasterConstraint
  -> lockStrokeConfig
  -> renderer.beginActiveStroke
  -> optional route setup
       classic active surface
       PaintSource CPU coverage cache
       watercolor wet simulation state
  -> process initial sample

appendInputOp
  -> process new samples through stroke generator
  -> route stamps through classic, PaintSource, or watercolor wet path
  -> accumulate dirty bounds
  -> schedule render

finalizeStrokeOp
  -> process final sample and generator tail
  -> commit route-specific output
       classic: active stroke texture -> layer texture -> paint tile delta
       PaintSource: cached colored tiles -> layer texture -> paint tile delta
       watercolor: renderer.endWetLayer; material state remains GPU/module-owned
  -> record history when payload is not a no-op
  -> discard active stroke and session state
```

Relevant anchors:

- `isWetStroke` chooses the watercolor wet route in
  `packages/core/src/engine/operations/stroke-ops.ts:165`.
- `drawStampsOrSplats` dispatches classic, PaintSource, or watercolor stamps in
  `packages/core/src/engine/operations/stroke-ops.ts:184`.
- `dispatchPaintSourceStamps` colors CPU coverage tiles and previews them in
  `packages/core/src/engine/operations/stroke-ops.ts:229`.
- `beginStrokeOp`, `appendInputOp`, and `finalizeStrokeOp` start at
  `packages/core/src/engine/operations/stroke-ops.ts:281`,
  `packages/core/src/engine/operations/stroke-ops.ts:684`, and
  `packages/core/src/engine/operations/stroke-ops.ts:730`.

### Begin stroke facts

Current begin flow:

1. `beginStrokeOp` validates document state, target layer existence, visibility,
   lock state, brush existence, input shape, and active session state.
2. It resolves the incoming `RasterConstraint` once using
   `resolveRasterConstraint` in
   `packages/core/src/constraints/constraint-resolver.ts:50`.
3. If the start point is outside a resolved constraint, the stroke returns a
   blocked result before allocating renderer or session state.
4. Watercolor feature gates run before the stroke config is locked. Gates reject
   unsupported wet constraints, unsupported textured wet deposit, unsupported
   per-pixel stamp-space PaintSource deposit, and unsupported paper texture
   composition.
5. `lockStrokeConfig` in `packages/core/src/brush/lock-config.ts:284` freezes
   brush settings, resolves PaintSource, validates sampling space, resolves
   coverage assets when needed, and records the resolved constraint.
6. `renderer.beginActiveStroke` starts the renderer-side active stroke surface.
7. Non-watercolor PaintSource strokes allocate a `StrokeCoverageCache`. This is
   the CPU coverage path used for gradients, image patterns, custom tips, and
   texture-masked PaintSource strokes.
8. Module hooks run after config lock and before stamp deposit. The wet
   simulation module can attach per-stroke watercolor state.

Important current invariant: brush settings, PaintSource, coverage assets, and
constraints are locked at stroke begin. Later appends do not reinterpret brush
assets or recolor already-previewed PaintSource pixels.

### Append stroke facts

Current append flow:

```text
appendInputOp
  -> flatten primary/coalesced samples
  -> stroke generator emits StampCommand[]
  -> drawStampsOrSplats
       PaintSource cache: addStamps -> colorCoverageWithPaintSource
       watercolor: stampsToWetSplats -> renderer.depositWetSplat
       classic: renderer.drawStamps
  -> dirty bounds are accumulated
  -> modules.onStrokeInput
  -> render scheduled
```

PaintSource append route:

- `StrokeCoverageCache.addStamps` rasterizes coverage in CPU tile space.
- `colorCoverageWithPaintSource` in
  `packages/core/src/engine/operations/paint-source-stroke.ts:146` returns
  already-colored bytes from paint-aware caches.
- `renderer.previewPaintSourceStrokeTiles` previews those premultiplied tiles.

Watercolor append route:

- `stampsToWetSplats` in
  `packages/core/src/engine/operations/watercolor-deposit.ts:392` converts
  stamps into `WetSplatCommand` entries.
- `renderer.depositWetSplat` receives wet splats and watercolor params.
- Non-solid PaintSource can be sampled per stamp, and stamp-local sampling can
  emit a per-splat pigment footprint when renderer capability allows it.

### Finalize stroke facts

Classic finalize route:

```text
dirty bounds
  -> tile list
  -> read before tiles
  -> renderer.compositeActiveStrokeIntoLayer
  -> optional applyConstraintToTiles CPU backstop
  -> read after tiles
  -> paint_raster_tile_delta history payload
```

PaintSource finalize route:

```text
StrokeCoverageCache dirty tiles
  -> colorCoverageWithPaintSource
  -> source-over colored tile bytes into layer
  -> paint_raster_tile_delta history payload
```

Watercolor finalize route:

```text
wet route
  -> renderer.endWetLayer
  -> delete wet stroke maps
  -> empty paint tile delta today
  -> no material-channel tile delta today
```

The current watercolor route is a real production material route, but history
and rich persistence of wet pigment/wetness textures are limited. The
`HistoryPayloadKind` union includes `material_raster_state_delta` in
`packages/core/src/types/history.ts:3`, but `history-ops.ts` currently treats it
as a no-op at `packages/core/src/engine/operations/history-ops.ts:29`.

### Preview and final pixels

Current preview producers:

- Classic path: WebGL active stroke texture via `renderer.drawStamps`.
- PaintSource path: CPU-colored premultiplied tiles via
  `renderer.previewPaintSourceStrokeTiles`.
- Watercolor path: wet simulation textures composited by WebGL during
  `presentScene`.

Current final commit producers:

- Classic path: `renderer.compositeActiveStrokeIntoLayer`.
- PaintSource path: `commitPaintSourceStrokeTiles` in
  `packages/core/src/engine/operations/paint-source-stroke.ts:275`.
- Watercolor path: ongoing wet layer state, optional bake/debug APIs on the
  renderer, and no first-class material history payload yet.

The PaintSource path is the strongest current preview/final parity precedent:
the preview tile bytes are the same bytes committed at finalize.

## Reuse, Upgrade, Build-New Matrix

| System | Current facts | Reuse as-is | Upgrade | Build new |
| --- | --- | --- | --- | --- |
| PaintSource | Canonical incoming visible content in `types/fill.ts` and `types/stroke.ts`; resolved at lock time by `resolvePaintSource`. | Yes. Oil/acrylic should consume resolved PaintSource and sampling spaces exactly like current strokes. | Add material deposit adapters that convert sampled color to material color/mass without changing PaintSource. | No new color source model. |
| Brush coverage | CPU cache in `stroke-coverage.ts`; renderer shader path in `stamp-program.ts`; custom tips/textures alpha only. | Yes. Treat as contact/deposit modulation. | Expose shared coverage provider for material routes so oil/acrylic do not duplicate coverage rasterization. | No color-bearing brush texture path. |
| Constraints | Resolver/evaluator/composite backstop already supports mask and region constraints. | Yes. Reuse resolved constraints and begin-block behavior. | Material routes need material-channel masking and material tile no-op suppression. | New material state constraint apply/backstop for non-RGBA channels. |
| Classic paint raster path | Optimized active stroke texture and tile-delta commit. | Preserve. | Route through a named "classic" route so `stroke-ops.ts` stops growing. | No replacement required. |
| PaintSource CPU path | Stable preview/final for gradients/patterns/texture masked strokes. | Preserve as acceptance model for material color deposit. | Shared material route should call into the same resolved PaintSource sampler/cache concepts. | Material tile commit/history for non-RGBA channels. |
| Watercolor route | Real production material precedent with feature gates, wet renderer APIs, paper store, and module state. | Preserve behavior now. | Later wrap it in shared routing/pipeline interfaces once oil/acrylic prove the abstractions. | Do not reuse K-M/wet-sim internals for oil/acrylic. |
| Renderer | WebGL stores layers, active stroke, brush textures, paper textures, wet sim, scratch; exposes capabilities and memory stats. | Reuse stores and capability pattern. | Add material state surfaces/textures, debug outputs, memory stats, and capability flags. | Material tile/state renderer APIs. |
| History | Tile-delta history works for visible RGBA strokes. | Reuse tile delta shape and no-op suppression. | Implement `material_raster_state_delta` for material channels. | Material tile delta builder/apply/compression. |
| Document persistence | Rich package has `materialStateRef`; modules can serialize layer state. | Reuse manifest hooks and refs. | Persist material channel tile payloads/versioned state. | Oil/acrylic material state serializer. |
| Performance | Performance tier strips some expensive brush features and reports renderer memory. | Reuse tier/capability style. | Material routes need explicit degradation and memory budgets. | Material memory stat fields and tile cache accounting. |
| QA renderers | Demo-only deterministic oil/acrylic acceptance targets. | Keep as golden references. | Compare production output and debug overlays against these scenarios. | Production material rendering must not live in QA harness. |

## PaintSource And Brush Coverage Findings

### What is already strong

PaintSource is already a production-quality input contract:

- The stroke invocation declares `paint?: PaintSource` in
  `packages/core/src/types/stroke.ts:72`.
- Sampling space is explicit via `paintSamplingSpace` in
  `packages/core/src/types/stroke.ts:77`.
- Fill variants live in `packages/core/src/types/fill.ts:65`, including solid,
  gradients, rainbow gradients, procedural patterns, and image patterns.
- `resolvePaintSource` validates and caches the input at
  `packages/core/src/engine/operations/paint-source.ts:512`.
- `sampleResolvedPaintSourceAtPoint` is the hot-path sampler at
  `packages/core/src/engine/operations/paint-source.ts:993`.
- `representativeColorFromResolvedPaint` exists only for paths that require one
  color, starting at
  `packages/core/src/engine/operations/paint-source.ts:1081`.

Brush coverage is also strong:

- `packages/core/src/types/brush.ts:8` documents that brush textures are
  coverage-only, not RGB inputs.
- `BrushTextureMapping` at `packages/core/src/types/brush.ts:79` separates
  document, per-stroke, per-stamp, and rolling semantics.
- `createStrokeCoverageCacheFromConfig` in
  `packages/core/src/engine/operations/stroke-coverage.ts:749` builds the CPU
  cache used by PaintSource strokes.
- The paint-aware cache stores final colored bytes so stable coverage does not
  recolor during later appends.

The current model should be reused without semantic change.

### What oil/acrylic must not change

Oil/acrylic must not:

- Add color to brush textures or custom tips.
- Reinterpret PaintSource as pigment physics state.
- Collapse non-solid PaintSource to a representative color except for explicit,
  documented unsupported or fallback paths.
- Let canvas/surface texture live in the brush texture field.
- Recompute already-previewed PaintSource color differently at finalize.
- Bypass resolved constraints for material channels.

### How oil/acrylic should consume PaintSource

Recommended deposit rule:

```text
PaintSource sample -> incoming material color
Brush coverage/custom tip/texture -> contact and deposit mass
Layer surface/canvas texture -> receiving-surface modulation
Material behavior -> height, wetness, workability, smear, tack, drying
```

PaintSource owns visible incoming RGB/content. The material behavior owns how
that deposited color becomes material state.

For oil/acrylic MVP, this means:

- Use resolved PaintSource and sampling space from `LockedStrokeConfig`.
- Sample color in the same coordinate spaces as current PaintSource strokes.
- Store deposited color/mass in material tiles; do not store brush texture color.
- Use the same colored material buffer for preview and final commit.

### Brush texture vs canvas texture

Brush texture:

- Comes from brush definition or registered brush asset.
- Moves according to brush texture mapping.
- Modulates contact, coverage, deposit mass, pickup contact, or smear contact.
- Never recolors paint.

Canvas/surface texture:

- Belongs to the receiving layer or document surface.
- Is document-fixed or layer-fixed.
- Modulates receiving tooth, height response, pickup resistance, wet spread, and
  material roughness.
- Should live in layer/material params or a generalized surface texture store,
  not in brush texture fields.

Watercolor already demonstrates this split: `registerBrushTexture` routes to
brush assets in `packages/core/src/engine/create.ts:381`, while
`registerPaperTexture` routes to paper texture APIs in
`packages/core/src/engine/create.ts:394`.

## Watercolor Production Precedent

### Current watercolor route

Watercolor is selected only when all of these are true:

- The brush material family is `watercolor`.
- The target layer kind is `material_raster`.
- The target layer `materialFamily` is `watercolor`.
- The performance tier is not low.

The route is detected by `isWetStroke` in
`packages/core/src/engine/operations/stroke-ops.ts:165`.

Watercolor responsibilities are split:

- `packages/core/src/modules/wet-simulation-module.ts` owns engine/module
  metadata, parameter resolution, wetness scheduling, and serialization hooks.
- `packages/core/src/engine/operations/watercolor-deposit.ts` converts brush
  stamps plus PaintSource plus coverage state into wet splats.
- `packages/renderer-webgl/src/renderer.ts` owns wet layer textures, wet deposit,
  simulation ticks, K-M composition, baking, debug views, paper textures, and
  memory stats.

### Ideas to generalize

These watercolor ideas should become shared Live Material architecture:

- Material routes should be selected by brush family, layer family, renderer
  capabilities, and performance tier.
- Unsupported material features should reject with `unsupported_feature` instead
  of silently falling back.
- Material behavior should consume PaintSource as incoming color/content, not
  replace PaintSource.
- Brush texture/custom tip should modulate deposit mass/contact only.
- Receiving surface texture should be separate from brush texture.
- Renderer capabilities should state exactly which material features are safe.
- Debug views and memory stats should be first-class.
- Material state must be owned by material layers, not demo renderers.

### Pieces that are too watercolor-specific

Do not copy these directly into oil/acrylic:

- K-M pigment `K/S` internals as the primary oil/acrylic color model.
- Autonomous capillary diffusion and wet-front simulation.
- Paper absorption and edge darkening as universal material state.
- Granulation and paper-tooth shader behavior as oil/acrylic texture behavior.
- Current wet GPU texture layout as the required material state layout.

Oil and acrylic need brush-driven body, height, workability, tack, drying,
pickup, smear, and surface state. They can learn from watercolor's routing and
capability structure without inheriting watercolor's physics.

### Watercolor limitations to respect

Known limitations from the audit:

- `material_raster_state_delta` exists as a history kind but is not applied by
  history operations.
- Watercolor wet strokes do not currently create material-channel tile deltas.
- Module serialization stores resolved params and a wetness maximum, not full
  pigment/wetMap GPU textures.
- Baking/debug APIs exist on the renderer, but bake semantics are watercolor
  specific.

The oil/acrylic plan should not require changing this behavior immediately.

## Renderer Findings

Current WebGL renderer structure in
`packages/renderer-webgl/src/renderer.ts`:

- `LayerTextureStore` stores layer RGBA textures.
- `ActiveStrokeSurface` stores the active classic/PaintSource preview texture.
- `ScratchPool` provides temporary framebuffer/texture storage.
- `BrushTextureStore` stores brush texture assets.
- `PaperTextureStore` stores watercolor paper/surface texture assets.
- `WetSimStore` stores watercolor pigment, wet map, velocity, and display
  textures.
- `RendererCapabilities` live in `packages/core/src/types/renderer.ts:28`.
- `RendererMemoryStats` live in `packages/core/src/types/renderer.ts:120`.

Important renderer APIs:

- `previewPaintSourceStrokeTiles` in
  `packages/renderer-webgl/src/renderer.ts:609`.
- `beginWetLayer` in `packages/renderer-webgl/src/renderer.ts:652`.
- `depositWetSplat` in `packages/renderer-webgl/src/renderer.ts:664`.
- `tickWetSimulation` in `packages/renderer-webgl/src/renderer.ts:833`.
- `bakeDryWetLayer` in `packages/renderer-webgl/src/renderer.ts:985`.

Recommended renderer reuse:

- Reuse layer texture management, active preview surface concepts, scratch pool,
  capability introspection, memory stats, texture store patterns, and debug view
  conventions.
- Build new material state surfaces/textures for oil/acrylic instead of
  overloading wet sim textures.

## History And Persistence Findings

Current history strengths:

- `HistoryStore` in `packages/core/src/history/store.ts` supports undo/redo
  stacks, transactions, byte budgets, and no-op suppression via payload equality.
- `paint_raster_tile_delta` payloads are implemented by
  `packages/core/src/history/payloads/paint-raster-tile-delta.ts`, with
  `TILE_SIZE = 128` at line 8.
- Classic and PaintSource strokes already create before/after visible tile
  deltas.

Current material gaps:

- `material_raster_state_delta` is typed but not applied.
- Watercolor wet strokes do not capture pigment/wetness tile deltas.
- `packages/core/src/modules/materials-module.ts` is a placeholder module. It
  tracks a scalar pigment load and pending deltas, but it is not a production
  material state engine.
- Rich document packaging includes `materialStateRef` for material raster
  layers in `packages/core/src/document/rich-package.ts:51`, but oil/acrylic
  material channel payloads do not exist yet.

Recommendation:

- Reuse tile-delta concepts and byte-budgeting.
- Build a real material-channel tile delta format before oil/acrylic behavior
  mutates persistent material channels.

## Existing Test Coverage

Current tests already protect important contracts:

- PaintSource preview/final parity:
  `packages/core/test/integration/paint-source-stroke-parity.test.ts`.
- PaintSource render, cancel, history, undo/redo, and premultiplied preview:
  `packages/core/test/integration/paint-source-stroke-render.test.ts`.
- PaintSource document/stroke/stamp sampling:
  `packages/core/test/integration/paint-source-stroke-sampling.test.ts`.
- PaintSource custom tips and brush textures:
  `packages/core/test/integration/paint-source-stroke-brush-assets.test.ts`.
- PaintSource constraints:
  `packages/core/test/integration/paint-source-stroke-constraint.test.ts`.
- Watercolor PaintSource, capability gates, texture/custom tip deposit, and
  cancel cleanup:
  `packages/core/test/integration/watercolor-paint-source.test.ts`.
- Watercolor paper texture registry, capability gates, and document-fixed
  sampling:
  `packages/core/test/integration/watercolor-paper-texture.test.ts`.
- Watercolor deposit conversion:
  `packages/core/test/engine/operations/watercolor-deposit.test.ts`.
- Wet simulation module layer/stroke lifecycle:
  `packages/core/test/modules/wet-simulation-module.test.ts`.
- Classic stroke undo/redo:
  `packages/core/test/integration/stroke-undo-redo.test.ts`.
- Live Material QA registry and deterministic acceptance packets:
  `apps/demo/src/qa/live-material/live-material-scenarios.test.ts`.

New tests needed for production oil/acrylic:

- Route resolution tests that prove classic, PaintSource, and watercolor
  behavior stays unchanged.
- Material state tile allocation, dirty tracking, no-op suppression, undo, redo,
  save, and load tests.
- Oil/acrylic PaintSource deposit tests for solid, gradient, stamp-space, and
  image-pattern sources.
- Brush texture/custom tip tests proving texture modulates deposit/contact only.
- Canvas/surface texture tests proving surface texture is document-fixed and
  independent from brush texture.
- Preview/final material parity tests comparing temporary material buffers to
  final committed material state.
- Renderer capability/degradation tests that reject unsupported material
  features explicitly.
- Visual acceptance tests that compare production output/debug overlays against
  the existing Live Material QA scenarios.

## Recommended Reuse Boundary

Reuse these as stable contracts:

- `PaintSource` types, resolver, sampling spaces, and asset registry semantics.
- Brush coverage/custom tip/texture as alpha/contact modulation.
- Constraint resolution and begin-block behavior.
- PaintSource paint-aware cache concept and preview/final byte stability.
- Renderer capability and memory-stat patterns.
- Watercolor route behavior and tests as a stability boundary.
- Rich document material layer references.

Upgrade these:

- Move route selection out of ad hoc branching in `stroke-ops.ts`.
- Add material-channel history payloads and apply logic.
- Add material layer state storage and serialization.
- Add renderer material surfaces, debug views, memory stats, and capabilities.
- Add production acceptance tests driven by current Live Material QA scenarios.

Build new:

- Oil/acrylic material state model.
- Oil/acrylic material behavior modules.
- Material preview/final shared calculation.
- Pickup/smear scratch state.
- Height/body/normal/lighting pipeline.
- Acrylic lifecycle and oil workability/tack behavior.
