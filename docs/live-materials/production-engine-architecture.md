# Production Live Materials Engine Architecture

This document proposes the production architecture for oil, acrylic, watercolor
alignment, and future material families. It separates current engine facts from
recommended future architecture and identifies the smallest safe MVP.

## Architectural Intent

Live Materials should become reusable engine-level systems, not demo-only
renderers. The production engine should preserve the existing paint pipeline
contracts:

```text
Coverage x PaintSource x Constraint x Composite x History
```

Material behavior extends that pipeline after incoming color/content and contact
are known:

```text
PaintSource sample -> incoming color/content
Brush coverage/custom tip/texture -> contact and deposit mass
Constraint -> allowed pixels/material cells
Surface texture -> receiving surface response
Material behavior -> material channels
Renderer -> preview/final/debug output
History -> visible and material channel deltas
```

## Current Engine Facts

### Existing route map

The current route decision lives mostly inside
`packages/core/src/engine/operations/stroke-ops.ts`:

```text
beginStrokeOp
  -> lockStrokeConfig
  -> if non-watercolor PaintSource/custom coverage: allocate StrokeCoverageCache
  -> if watercolor brush on watercolor material layer: initialize wet route
  -> else: classic active stroke route

appendInputOp
  -> drawStampsOrSplats
       paintSourceStrokes has session -> dispatchPaintSourceStamps
       wetStrokes has session -> stampsToWetSplats + renderer.depositWetSplat
       otherwise -> renderer.drawStamps

finalizeStrokeOp
  -> PaintSource commit
  -> watercolor endWetLayer
  -> classic composite active stroke
```

This works, but every new material family would add more branching to a file
that already owns validation, session lifecycle, constraints, module hooks,
dirty tracking, rendering, and history.

### Existing behavior to preserve

- Classic `paint_raster` strokes must continue using the optimized active stroke
  path.
- Existing PaintSource strokes must keep paint-aware cache preview/final parity.
- Existing watercolor behavior must be preserved while oil/acrylic are built.
- Unsupported features must reject explicitly rather than silently falling back
  to a different visual model.
- Public engine APIs should not change for the first routing PR.

## Recommended Architecture

Introduce a small routing and pipeline layer around the current stroke routes.
The first PR should be behavior-preserving: it should name and isolate the
decisions, not implement oil/acrylic behavior.

### Core concepts

```ts
type StrokeRoute =
  | { kind: 'classic-raster' }
  | { kind: 'paint-source-raster' }
  | { kind: 'watercolor-wet' }
  | { kind: 'live-material'; family: 'oil' | 'acrylic' | 'smudge' }
```

```ts
interface MaterialStrokePipeline {
  readonly family: MaterialFamily
  supports(input: MaterialRouteInput): EngineResult<MaterialRouteSupport>
  begin(ctx: MaterialStrokeBeginContext): EngineResult<MaterialStrokeRuntime>
  append(runtime: MaterialStrokeRuntime, stamps: readonly StampCommand[]): EngineResult<Rect | null>
  finalize(runtime: MaterialStrokeRuntime): EngineResult<MaterialCommitResult>
  cancel(runtime: MaterialStrokeRuntime): EngineResult<void>
}
```

These names are illustrative. The first implementation should choose concrete
types that fit the existing codebase and avoid public API churn.

### LiveMaterialRouter

Recommended file boundary:

```text
packages/core/src/engine/operations/material-routing.ts
  -> resolveStrokeRoute(input)
  -> validate route-specific capability requirements
  -> return explicit route decision and diagnostics

packages/core/src/engine/material-pipelines/
  classic-raster-pipeline.ts
  paint-source-raster-pipeline.ts
  watercolor-wet-pipeline.ts
  oil-material-pipeline.ts      (future)
  acrylic-material-pipeline.ts  (future)
```

Minimal first PR:

- Add route resolution types and a helper.
- Move current wet route checks into named helper functions where practical.
- Keep existing code paths and renderer calls unchanged.
- Add tests proving route decisions match current behavior.
- Do not add production oil/acrylic behavior.

### Route resolution inputs

Route resolution should use:

- Target layer kind and `materialFamily`.
- Brush material family and material params.
- Resolved `PaintSource` kind and sampling space.
- Resolved brush coverage/custom tip/texture needs.
- Resolved constraint kind.
- Renderer capabilities from `RendererCapabilities`.
- Performance tier and feature degradation.
- Registered paper/surface texture state.

Route resolution should not:

- Sample PaintSource pixels.
- Allocate material state.
- Mutate renderer state.
- Change brush or layer params.

### Route resolution rules

Recommended route order:

1. If target layer is `paint_raster`, route to classic or PaintSource raster.
2. If target layer is `material_raster` and family is `watercolor`, preserve
   the existing watercolor wet route conditions.
3. If target layer is `material_raster` and family is `oil` or `acrylic`, route
   to a future Live Material pipeline only when renderer/engine support exists.
4. If brush and layer material families are incompatible, reject explicitly.
5. If a requested feature is unsupported, reject with `unsupported_feature`
   unless a documented, user-visible degradation rule exists.

Example:

```text
brush.material.family = oil
layer.kind = material_raster
layer.materialFamily = oil
renderer.supportsLiveMaterialState = false
  -> unsupported_feature: oil material stroke requires material state support
```

No hidden fallback to `paint_raster` or classic RGBA should occur.

## Pipeline Shape

### Shared route lifecycle

```text
begin
  -> validate route
  -> lock config
  -> allocate route runtime
  -> initialize preview state

append
  -> receive StampCommand[]
  -> resolve coverage/contact
  -> sample PaintSource as needed
  -> apply constraints
  -> update preview material/visible output
  -> return dirty area

finalize
  -> reuse same material calculation/state from preview
  -> commit visible and material tiles
  -> build history payloads
  -> release temporary state

cancel
  -> discard temporary preview/material state
  -> leave persistent layer state unchanged
```

### Classic raster pipeline

Current production route:

```text
StampCommand[] -> renderer.drawStamps -> active stroke texture
finalize -> renderer.compositeActiveStrokeIntoLayer -> paint_raster_tile_delta
```

Keep this path optimized and stable.

### PaintSource raster pipeline

Current production route:

```text
StampCommand[]
  -> StrokeCoverageCache
  -> colorCoverageWithPaintSource
  -> renderer.previewPaintSourceStrokeTiles
  -> commitPaintSourceStrokeTiles
  -> paint_raster_tile_delta
```

This is the main preview/final parity model oil/acrylic should emulate for
material channels.

### Watercolor wet pipeline

Current production route:

```text
StampCommand[]
  -> stampsToWetSplats
  -> renderer.depositWetSplat
  -> renderer.tickWetSimulation
  -> presentScene K-M composite
```

This route should be wrapped only after oil/acrylic abstractions prove stable.
Do not force watercolor into a new interface prematurely.

### Future oil/acrylic material pipeline

Recommended production route:

```text
StampCommand[]
  -> coverage/contact tiles
  -> PaintSource color/mass deposit tiles
  -> material behavior update
       color/mass
       height/body
       wetness/workability/tack/dryness
       pickup/smear scratch state
       surface state
  -> material preview output
  -> final material tile commit
  -> visible RGBA tile delta + material channel tile delta
```

Oil and acrylic should share a route shape, not necessarily identical material
equations.

## Module Boundaries

### Engine core

Engine core should own:

- Route resolution.
- Stroke lifecycle.
- Locked config and input validation.
- Constraint resolution.
- Material state dirty tracking.
- History payload construction.
- Document save/load integration.
- Capability/degradation errors.

Engine core should not own:

- Demo-only scenario rendering.
- WebGL shader implementation details.
- Family-specific physics hidden in `stroke-ops.ts`.

### Material family modules

Family behavior modules should own:

- Parameter normalization.
- Family-specific deposit response.
- Family-specific lifecycle rules.
- Debug channel naming.
- Compatibility with shared material state channels.

Oil examples:

- Load/body controls mass and height.
- Workability decays slowly.
- Pickup/smear can pull existing workable paint into the stroke.
- Tack affects drag and mixing.

Acrylic examples:

- Blank deposit can be similar to oil at first.
- Workability decays faster.
- Tack and dry states should limit pickup/smear.
- Layering should preserve dry lower paint more strongly.

Watercolor examples:

- Existing K-M/wet simulation remains family-specific.
- Future adapter may expose common debug/memory/history seams without changing
  pigment behavior.

### Renderer

Renderer should own:

- Material preview surfaces/textures.
- GPU material state textures when available.
- Height/normal/lighting debug output.
- Focused screenshot/debug overlay support.
- Memory stats for material textures and scratch buffers.
- Capability flags.

Renderer should not decide whether a stroke is oil or acrylic. It should receive
an explicit route/pipeline request from engine core.

### History

History should own:

- Visible RGBA tile deltas.
- Material-channel tile deltas.
- No-op suppression.
- Undo/redo application.
- Byte accounting and compression hooks.

Material behavior should return the touched tile/channel set; history should
encode it.

## Proposed Future Renderer APIs

These are planning targets, not implemented APIs:

```ts
type MaterialChannel =
  | 'color'
  | 'coverage'
  | 'height'
  | 'wetness'
  | 'workability'
  | 'tackiness'
  | 'dryness'
  | 'surfaceState'

interface Renderer {
  beginMaterialStroke?(input: BeginMaterialStrokeInput): void
  previewMaterialStrokeTiles?(input: PreviewMaterialStrokeTilesInput): void
  commitMaterialStrokeTiles?(input: CommitMaterialStrokeTilesInput): void
  discardMaterialStroke?(strokeId: StrokeId): void
  bakeMaterialDebugView?(input: MaterialDebugViewInput): void
}
```

Renderer capabilities should grow in small slices:

```ts
type RendererCapabilities = {
  supportsMaterialStateTiles?: boolean
  supportsMaterialPreviewTiles?: boolean
  supportsMaterialHeightLighting?: boolean
  supportsMaterialPickupSmear?: boolean
  supportsMaterialLifecycle?: boolean
}
```

The first production MVP can be CPU-first while still exposing renderer preview
APIs for display. GPU-first storage should be a later optimization, not a
precondition for correctness.

## Preview/Final Parity Strategy

### Rule

Oil/acrylic preview must be produced from the same material state update that
final commit uses. A stroke must not look materially different on pen-up.

### MVP

```text
append
  -> update temporary CPU material stroke tiles
  -> derive preview RGBA/debug tiles from temporary material tiles
  -> upload preview tiles

finalize
  -> commit temporary CPU material tiles into layer material state
  -> build visible + material tile deltas from before/after snapshots
```

This mirrors the PaintSource cache: preview owns the exact bytes or channel
values that finalize commits.

### Long-term

```text
append
  -> update GPU material scratch textures using same shader/function as commit
  -> CPU tile summaries or GPU readback capture before/after deltas
  -> finalize swaps/squashes scratch into persistent material textures
```

This can be optimized after correctness and history are stable.

## History And Persistence Strategy

Production material strokes need two kinds of output:

1. Visible RGBA changes for display and legacy export.
2. Material channel changes for future edits, drying, pickup, debug, undo, redo,
   and rich save/load.

Minimal viable material undo:

```text
before material tiles for touched channels
after material tiles for touched channels
before visible tiles
after visible tiles
history entry combines both payloads transactionally
```

The existing `material_raster_state_delta` type should become real apply logic,
or a new explicit material tile delta payload should be added if that is clearer.

## Capability And Degradation Rules

Allowed degradation:

- Lower precision or fewer debug channels when user-visible behavior remains
  inside acceptance tolerances.
- CPU path instead of GPU path when results are equivalent.
- Explicitly documented feature disablement with a warning/error result.

Not allowed:

- Recoloring PaintSource because a material route lacks per-pixel support.
- Treating brush texture as color.
- Falling back from oil/acrylic material layer to classic RGBA without telling
  the caller.
- Previewing one model and committing another.
- Dropping material history while visible RGBA history succeeds.

## Acceptance Connection

The existing Live Material QA scenarios should become acceptance targets for
production output, not production implementation:

```text
apps/demo/src/qa/live-material/*
  -> deterministic reference expectations
production material pipeline
  -> real engine output and debug views
comparison
  -> screenshot evidence + metrics + human review
```

Production debug views should include:

- Material color/mass.
- Height.
- Normal or derived lighting.
- Wetness/workability.
- Tackiness/dryness.
- Pickup/smear influence.
- Surface state.
- Constraint mask/contact overlay.

## Smallest Safe MVP

The smallest safe production path is:

1. Behavior-preserving route abstraction.
2. Sparse CPU material tile state on `material_raster` layers.
3. Material tile history and persistence.
4. Acrylic blank deposit using PaintSource + coverage + constraints.
5. Oil blank deposit using the same route shape but family-specific params.

Do not start with pickup/smear, drying lifecycle, GPU-first storage, or
watercolor migration. Those depend on the material state/history foundation.

## Why This Beats More Branches In Stroke Ops

Adding one-off `if oil`, `if acrylic`, and `if smudge` branches to
`stroke-ops.ts` would mix route selection, family physics, renderer capability
checks, history construction, and preview/final policy in one hot file. That is
the path most likely to:

- Break watercolor while adding oil/acrylic.
- Recreate demo-only renderers inside production code.
- Forget material history.
- Drift from PaintSource and brush texture semantics.
- Make preview/final parity hard to reason about.

A router/pipeline layer keeps the existing paths stable while giving material
families a shared shape.

## Migration Strategy

1. Add route resolution tests with no behavior change.
2. Add material state types behind inactive code paths.
3. Add material history/persistence tests before behavior uses the state.
4. Implement acrylic blank deposit through the material route.
5. Implement oil blank deposit through the same route shape.
6. Add height/body/lighting.
7. Add oil pickup/smear/workability.
8. Add acrylic lifecycle.
9. Only then consider adapting watercolor to shared route wrappers.

## Unresolved Decisions

These require human review before implementation:

- Whether the first material tile state is stored entirely in core CPU memory or
  mirrored immediately to renderer textures.
- Exact material tile payload shape and compression strategy.
- Whether visible RGBA remains authoritative for export while material channels
  are authoritative for future editing.
- How much acrylic/oil behavior should share code versus stay family-specific.
- Whether material layer surface texture should generalize from paper textures
  or use a separate registry.
- When, if ever, watercolor history should be upgraded before oil/acrylic ships.

## Current material-engine branch delta

Phase 0 established baseline guardrails and boundary docs. Phase 1 added:
- Architecture map (architecture-map.md) with ownership table
- Extraction plan (extraction-plan.md) with shared vs material-specific classification
- Route decision tests (live-material-router.test.ts) covering all material families and mismatches
- Route diagnostics (material-route-diagnostics.ts) for explainable route selection

The live material pipeline, material tile state, and CPU preview path exist but are foundation-stage. Final acrylic/oil behavior depends on Phases 8/9. Watercolor remains protected behind paperId/PaperTextureStore until Phase 7.
