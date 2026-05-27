# Phase 2 Plan - Research-Backed Substrate V2 Design

## Goal

Design substrate v2 before coding production visuals. Define what "document substrate" means, separate visual and interaction substrate concerns, avoid PR 108/109 tiling/grid mistakes, and choose channel semantics for paper, canvas, and future materials.

## Architectural Options

| Option | Approach | Pros | Cons | Primary Risks |
| --- | --- | --- | --- | --- |
| A | Asset-only scanned textures | Real paper/canvas detail; art-directable; no procedural artifacts if assets are high quality | Asset licensing/storage pipeline needed; tiling seams can dominate; hard to expose physical channels | Repeats visible tile/grid artifacts if assets tile poorly |
| B | Pure procedural document-scale substrate | Deterministic; no asset dependency; easy to generate physical channels | Can look synthetic; hard to match beautiful blank paper; requires careful noise design | Procedural repetition or "computer noise" becomes visible |
| C | Hybrid asset plus procedural physical channels | Art-directed blank visual from assets plus deterministic channel variation; fallback procedural mode; best path for visual and interaction separation | More design work; needs channel calibration and QA harness | Complexity may creep into runtime before QA exists |

## Selected Approach

Use **Option C: hybrid asset plus procedural physical channels**.

The v2 design should treat substrate as a document/layer-scoped material input with two related but separate products:

- **Visual substrate**: what blank paper/canvas looks like before paint.
- **Interaction substrate**: sampled physical channels that affect deposit, drag, tooth fill, flow, and height.

These can share source data, but the renderer must not be the only way brushes query them.

## Implementation Steps

1. Create `docs/material-engine/substrate-v2-design.md`.
   - Define substrate as document-anchored receiving-surface data.
   - Explicitly distinguish:
     - `paperId`: legacy watercolor paper texture id.
     - `surfaceId`: shared substrate id.
     - Visual substrate: document background/underlay rendering.
     - Interaction substrate: CPU/GPU sampled physical channels.

2. Define channel model in the design doc and later in `packages/core/src/types/surface.ts`.
   - Required v2 channels:
     - `height`: micro relief, normalized valley-to-peak.
     - `absorbency`: fluid uptake / wet retention.
     - `tooth`: dry-media and body-paint mechanical catch.
     - `weave`: anisotropy / directional thread response.
   - Proposed extension channels for later:
     - `directionX`, `directionY` for explicit anisotropy vectors.
     - `tintR/G/B` for visual underlay only.
     - `scaleHintPx` metadata, not a channel.

3. Define visual/interaction independence.
   - Visual substrate may use tint, fibers, lighting, and large-scale variation.
   - Interaction substrate must sample stable normalized channels in document coordinates.
   - A brush must be able to query interaction channels even if visual substrate rendering is disabled.
   - Visual substrate must be able to render blank paper even if no brush uses interaction channels.

4. Research and document substrate generation constraints.
   - Paper:
     - multi-scale fibers, low-contrast tint, broad formation variation, no visible periodic seams.
     - cold press: moderate tooth, irregular valleys, mild granulation support.
     - smooth paper: low height/tooth, fine fibers, subtle absorbency.
   - Canvas:
     - clear but not overpowering weave, directionality, lower absorbency than paper, higher mechanical tooth.
   - QA metrics:
     - seam-energy test across tile boundaries.
     - autocorrelation peaks for grid repetition.
     - channel histogram bounds.
     - visual blank-page review.

5. Add non-runtime type proposal in `docs/material-engine/substrate-v2-design.md`.
   - `SubstrateDefinition`
   - `SubstrateVisualProfile`
   - `SubstratePhysicalProfile`
   - `SubstrateSample`
   - `SubstrateSampler`
   - `SubstrateDebugChannel`

6. Decide scale semantics.
   - `surfaceScale` remains layer/document coordinate multiplier.
   - Add design for `physicalDpi`/`naturalPeriodPx` metadata, but do not implement until Phase 4.
   - Sampling coordinate formula:
     - translate document point to substrate-local point.
     - rotate around document origin or configured anchor.
     - scale by `surfaceScale`.
     - sample repeat-free document-scale data if available; sample wrapped asset only through artifact-safe synthesis.

7. Write an anti-grid design section.
   - Do not render a single repeated tile at large scale.
   - Do not align noise octaves on the same tile size.
   - Do not use nearest sampling for visual substrate.
   - Do not combine channel maps by copying the same R channel into all physical meanings except for legacy `legacy-height` compatibility.
   - Do not use demo CSS backgrounds as production substrate.

8. Add review checklist in the doc.
   - "Can blank paper stand alone?"
   - "Can interaction channels be debugged independently?"
   - "Can a material disable substrate response without hiding the visual?"
   - "Can watercolor still use legacy paper?"
   - "Can crayon prove tooth with no wet simulation?"

## Acceptance Criteria

- The design doc defines substrate, visual substrate, and interaction substrate.
- The channel model is explicit and backward-compatible with `legacy-height`.
- Asset-only, procedural, and hybrid strategies are compared with risks.
- Anti-grid and scale rules are concrete enough to guide implementation.
- No production rendering behavior changes in this phase.

## Verification Commands

```sh
pnpm -r --filter "./packages/**" run typecheck
pnpm --filter @drawtopia/engine-core test
pnpm --filter @drawtopia/engine-renderer-webgl test
rg -n "substrate v2|visual substrate|interaction substrate|height|absorbency|tooth|weave" docs/material-engine/substrate-v2-design.md
```

## Files That Will Change

- `docs/material-engine/substrate-v2-design.md`
- Potentially comments only in `packages/core/src/types/surface.ts` if needed to match terminology

## Known Risks And Mitigations

| Risk | Mitigation |
| --- | --- |
| Design becomes too abstract | Include three concrete Phase 4 target surfaces and channel ranges |
| "Research-backed" becomes unverified aesthetics | Require Phase 3 QA metrics and Phase 4 blank-page screenshot evidence before production rollout |
| Physical channels are overfit to watercolor | Validate against crayon first in Phase 6 before watercolor bridge |
| Asset licensing blocks implementation | Keep procedural fallback as a first-class path |

## Dependencies On Other Phases

- Depends on Phase 0 and Phase 1.
- Phase 3 builds the QA harness from this design.
- Phase 4 implements the three-surface prototype.
- Phase 5 exposes the interaction API.

