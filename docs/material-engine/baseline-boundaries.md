# Material Engine Baseline Boundaries

## Phase 0 — Baseline Recovery And Guardrails

Current state: PR 107 baseline. PR 108/109 fully reverted. All 116 test files pass.

## Active Legacy Path: Watercolor Paper

The current active watercolor paper path is:

1. Layer param `paperId` identifies the paper texture
2. Host calls `engine.registerPaperTexture(id, source)` to upload RGBA height-map data
3. Renderer stores in `PaperTextureStore` (legacy WebGL path)
4. Wet shaders sample paper height via `u_paperTexture` at `paperScale`
5. Paper affects: deposit grain, capillary flow, granulation, K-M display/bake

### Encoding
- Legacy height-only encoding: R channel = height; older assets repeat height through all RGBA channels (detected as `legacy-height` at register time)
- `paperId = 'none'` disables paper sampling entirely
- `paperGrainStrength = 0` (and all paper knobs at 0) short-circuits capability gate

## Future Plumbing: Shared Surface Primitives

PR 107 established cross-medium scaffolding:

- `surface-registry.ts` / `SurfaceRegistry` — metadata registry, no runtime visual effect
- `types/surface.ts` — `SurfaceId`, `SurfaceSource`, `SurfaceChannelEncoding`, `SurfaceLayerParams`
- `engine.registerSurface()` / `engine.releaseSurface()` / `engine.getSurfaceInfo()`
- `renderer.registerSurfaceTexture()` — currently aliases into `PaperTextureStore`

### Important: Not Active Substrate
These are shared plumbing only. They do NOT:
- Render any visual paper/canvas texture
- Change watercolor pixel output
- Drive shader sampling paths
- Activate without explicit host action

## Visual Substrate vs Interaction Substrate (Future Design)

For Phase 2+ design reference:

- **Visual substrate**: What blank paper/canvas looks like before paint. Document background/underlay rendering. May use scanned assets, procedural synthesis, or hybrid.
- **Interaction substrate**: Per-pixel physical channels sampled by brushes. Height, absorbency, tooth, weave. Independent from visual rendering — a brush may query interaction without visual substrate being rendered.

These are separate concerns that may share source data but must be independently testable and independently renderable.

## Opt-In Migration Rule

Shared primitives must not change existing behavior. New substrate behavior requires:
1. Explicit host action (register + enable)
2. Explicit renderer support (capability flag)
3. Dedicated tests and acceptance criteria
4. Default behavior unchanged for existing watercolor layers

## No Default Runtime Behavior Changes

Adding types, registry metadata, docs, or future-oriented params must not change pixels. Pixel-changing work requires dedicated tests and parity evidence.

## PR 108/109 Lessons Learned

- Do not land large substrate renderer + material expansion in one PR
- Do not mix watercolor protection changes with crayon/acrylic/oil work
- Do not introduce default substrate visuals through shared type names
- Do not leave demo QA or dist artifacts after reverting a feature branch
- QA must include blank-page screenshots, debug channel views, and tile-repetition checks
- `surface*` params must not hijack `paper*` defaults

## PR Checklist For Future Phase 7 (Surface → Wet Sim Bridge)

When bridging `surfaceId` into the wet simulation, this checklist must pass:

- [ ] `WET_PARAM_SWITCH_KEYS` includes `'surfaceId'`
- [ ] Wet deposit shader samples surface texture alongside paper texture
- [ ] Capillary shader channels through surface absorbency alongside paper height
- [ ] K-M composite shader respects surface tooth for granulation
- [ ] `surfaceRotation` implemented as texture matrix transform in shaders
- [ ] `surfaceStrength` implemented as uniform multiplier in shaders
- [ ] Both `surfaceId = none` and `paperId = none` produce correct single-source behavior
- [ ] `registerSurfaceTexture()` lifts from `PaperTextureStore` alias to its own store
