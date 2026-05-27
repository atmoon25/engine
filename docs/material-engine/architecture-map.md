# Material Architecture Map

## Overview

Map of post-PR 107 architecture identifying shared versus material-specific systems.

## Ownership Table

| File | Shared/Material-Specific | Coupling | Notes |
| --- | --- | --- | --- |
| `stroke-ops.ts` | Stroke begin/append/finalize entry point | Shared (orchestrator) | Medium | Dispatches to routes via PipelineRegistry; contains legacy WeakMap state shared by old paths |
| `live-material-router.ts` | Material route decision | Shared | Low | Pure function, no side effects |
| `pipeline-registry.ts` | Pipeline lookup by route kind | Shared | Low | Simple Map wrapper |
| `pipeline-types.ts` | Pipeline interface + route kind types | Shared | Low | Type definitions only |
| `classic-raster-pipeline.ts` | Basic alpha-only raster strokes | Shared | Low | Depends on renderer stampCommands, no material state |
| `paint-source-raster-pipeline.ts` | PaintSource-aware CPU masking | Material-specific (paint-source) | Medium | Depends on resolved brush coverage |
| `watercolor-wet-pipeline.ts` | Watercolor wet simulation strokes | Watercolor-specific | High | Deeply coupled to wet sim module, paper textures, K-M |
| `live-material-pipeline.ts` | Sparse material tile strokes (acrylic/oil) | Material-specific (live) | Medium | Uses material-tile-state, live-material-stroke |
| `contact-accumulator.ts` | Stamp coverage / contact evaluation | Shared | Low | Coverage accumulator, no material knowledge |
| `contact-evaluator.ts` | Contact mask per stamp | Shared | Low | No material knowledge |
| `material-tile-state.ts` | Sparse material tile storage | Shared (foundation) | Medium | Currently used by live materials; generalizable |
| `live-material-stroke.ts` | Material tile update + visible render | Material-specific (live) | Medium | Contains acrylic/oil tile logic |
| `watercolor-params.ts` | Watercolor param defaults + compat | Watercolor-specific | Low | Param defaults and paperId→surfaceId compat |
| `wet-simulation-module.ts` | Watercolor tick module | Watercolor-specific | High | Tick, wet maps, K-M simulation |
| `materials-module.ts` | Materials tick module | Shared (foundation) | Medium | Drying/lifecycle tick, family-agnostic |
| `renderer.ts` (webgl) | WebGL renderer | Shared | High | Capabilities, paper textures, wet programs, live material preview |
| `paper-textures.ts` | Paper texture upload store | Watercolor-specific | Low | Dedicated store |
| `wet-sim-textures.ts` | Wet simulation FBOs | Watercolor-specific | High | Wet layer FBO textures, capillary/deposit/composite render targets |

## Reusable Systems

**Reusable now:**
- PaintSource resolution + sampling (paint-source.ts)
- Brush coverage asset decoding + procedural coverage (brush-coverage-assets.ts)
- ContactAccumulator + evalContactAlpha (contact-accumulator.ts, contact-evaluator.ts)
- MaterialLayerState sparse tile storage (material-tile-state.ts)
- PipelineRegistry route naming (pipeline-registry.ts)
- Renderer capability contracts (types/renderer.ts, types/material-capabilities.ts)

**Reusable with cleanup:**
- live-material-stroke.ts — material tile update and visible render
- material-state-dispatch.ts — material state delta dispatch
- WebGL preview tile upload

**Too coupled to touch in early phases:**
- Watercolor wet texture layout
- K-M shader internals
- paperId wet shader uniforms
- Wet simulation tick sequencing

## Extraction Order
1. Stabilize route diagnostics
2. Add route decision tests
3. Move classic + PaintSource fully into pipelines (future)
4. Move live material old WeakMap path fully into createLiveMaterialPipeline (future)
5. Leave watercolor old path until Phase 7 parity bridge
6. Introduce substrate interaction API as pure input to pipelines (future)
