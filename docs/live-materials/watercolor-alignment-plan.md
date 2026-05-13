# Watercolor Alignment Plan

Watercolor is the strongest existing production material precedent. It should
remain stable while oil/acrylic are built, and it should align with the shared
Live Material architecture only after the shared seams are proven.

## Current Watercolor Facts

Watercolor is not a demo renderer. It is a production route spanning engine
core, module state, and WebGL renderer code:

- Route selection happens in `isWetStroke` in
  `packages/core/src/engine/operations/stroke-ops.ts:165`.
- Engine/module state lives in
  `packages/core/src/modules/wet-simulation-module.ts`.
- Deposit conversion lives in
  `packages/core/src/engine/operations/watercolor-deposit.ts`.
- Renderer wet APIs live in `packages/renderer-webgl/src/renderer.ts`.
- Wet sim textures live in
  `packages/renderer-webgl/src/surfaces/wet-sim-textures.ts`.
- Watercolor params live in `packages/core/src/types/wet-sim.ts` and
  `packages/core/src/materials/watercolor-params.ts`.

The current route already proves several Live Material principles:

- Material routing depends on brush family plus layer material family.
- Renderer capabilities gate unsupported material features.
- PaintSource remains the incoming color/content model.
- Brush texture/custom tip modulates deposit mass/contact only.
- Paper texture is separate from brush texture and belongs to the receiving
  surface/layer.
- Debug/bake APIs exist for material-specific views.

## What Must Stay Untouched For Now

Until oil/acrylic have production material state, history, and route seams,
watercolor should keep:

- Existing K-M pigment behavior.
- Existing wet-front/capillary simulation.
- Existing paper texture behavior.
- Existing granulation, edge darkening, rewetting, and pickup behavior.
- Existing renderer texture layout.
- Existing tests and screenshot expectations.
- Existing capability rejection behavior.

Do not force watercolor into oil/acrylic channels such as height, tackiness, or
acrylic-style dryness.

## Shared Architecture To Align Later

Watercolor can eventually align with shared Live Material architecture at these
boundaries:

### Route wrapper

Wrap the existing wet route in the same route resolver used by oil/acrylic:

```text
resolveStrokeRoute
  -> watercolor-wet
  -> existing beginWetLayer/depositWetSplat/tickWetSimulation path
```

This should be a no-behavior-change PR with existing watercolor tests and
before/after screenshots.

### Capability naming

Existing watercolor capabilities:

- `supportsConstrainedWetStrokes`
- `supportsTexturedWetSplatDeposit`
- `supportsPerPixelWetPaintSourceDeposit`
- `supportsWatercolorPaperTexture`

Future material capabilities should use the same explicit style:

- `supportsMaterialStateTiles`
- `supportsMaterialPreviewTiles`
- `supportsMaterialHeightLighting`
- `supportsMaterialPickupSmear`
- `supportsMaterialLifecycle`

Watercolor capabilities should not be renamed casually because tests and error
messages rely on them.

### Surface texture store

Watercolor already separates paper texture from brush texture through
`registerPaperTexture`. Oil/acrylic can reuse the concept of a receiving surface
texture, but the model may need a generalized "surface texture" registry rather
than forcing every family to call it paper.

Safe alignment target:

```text
paper texture store behavior
  -> generalized surface texture abstraction
  -> watercolor adapter keeps paper terminology and behavior
```

### Debug and memory reporting

Watercolor already contributes wet simulation memory stats and debug/bake views.
Future shared reporting can standardize names:

- Material family.
- Active material layers.
- Material channel texture bytes.
- Material scratch bytes.
- Debug view type.

Watercolor can map pigment/wetMap/velocity/display bytes into these categories
without changing the underlying textures.

### History and persistence

Current limitation:

- Watercolor wet pigment/wetness textures are not captured as material tile
  deltas by history.
- Module serialization stores metadata, not full GPU wet state.

Alignment target:

- If a safe wet texture snapshot strategy is designed, watercolor can implement
  `material_raster_state_delta` through the same history interface as oil/acrylic.
- If that snapshot is too expensive or behaviorally risky, watercolor should
  remain documented as a special material route until a better model exists.

## What Not To Share

Do not generalize these as shared Live Material concepts:

- K-M pigment `K/S` internals.
- Capillary diffusion as a universal material update.
- Paper absorption as a universal surface response.
- Edge darkening and granulation as mandatory channels.
- Wet sim texture layout.
- Watercolor baking semantics.

Oil/acrylic should share routing, state/history concepts, debug conventions, and
surface texture separation, not watercolor physics.

## Migration Sequence

Only consider this sequence after oil/acrylic production paths are stable:

1. Add shared route resolver and keep watercolor behavior unchanged.
2. Add route parity tests for watercolor.
3. Add renderer debug/memory naming compatibility without changing output.
4. Investigate watercolor material history snapshots separately.
5. If feasible, implement watercolor material history behind tests and explicit
   memory budgets.
6. If not feasible, document the limitation and preserve current behavior.

## Acceptance For Any Watercolor Alignment PR

Required:

- Existing watercolor PaintSource tests pass.
- Existing watercolor paper texture tests pass.
- Existing renderer wet tests pass.
- Before/after screenshots show no visual regression.
- No change to PaintSource semantics.
- No change to brush texture coverage-only semantics.
- No change to paper texture document-fixed semantics.

Stop immediately if an alignment PR changes watercolor output while also adding
oil/acrylic features.

## Open Questions

- Should watercolor wet state ever be captured as tile deltas, or should it be
  baked/serialized through a family-specific snapshot?
- Can wet sim GPU state be snapshotted without unacceptable memory or readback
  cost?
- Should watercolor paper textures become a special case of generalized surface
  textures, or should the public terminology remain separate?
- Should watercolor route migration happen before or after material debug/memory
  reporting is standardized?
