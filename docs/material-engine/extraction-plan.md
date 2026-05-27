# Material Engine Extraction Plan

## Reusable Now
- PaintSource resolution + sampling
- Brush coverage asset decoding + procedural coverage
- ContactAccumulator and evalContactAlpha
- MaterialLayerState sparse tile storage
- PipelineRegistry route naming
- Renderer capability contracts

## Reusable With Cleanup
- live-material-stroke.ts material tile update and visible render
- material-state-dispatch.ts material state delta dispatch
- WebGL preview tile upload

## Too Coupled To Touch In Early Phases
- Watercolor wet texture layout
- K-M shader internals
- paperId wet shader uniforms
- Wet simulation tick sequencing

## Do Not Extract Yet
- Do not move wet simulation shader sequencing
- Do not rename watercolor capability keys
- Do not replace paperId with surfaceId
- Do not merge acrylic/oil physics into watercolor params

## Extraction Order
1. Stabilize route diagnostics.
2. Add route decision tests.
3. Move classic and PaintSource fully into pipelines (documented, not yet implemented).
4. Move live material old WeakMap path fully into createLiveMaterialPipeline (documented, not yet implemented).
5. Leave watercolor old path until Phase 7 parity bridge.
6. Introduce substrate interaction API as a pure input to pipelines, not renderer global state.
