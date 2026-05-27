# Material Engine Roadmap

## Summary

This roadmap plans Phase 0 through Phase 9 for the Material Engine. The core strategy is conservative: protect watercolor and PaintSource first, build substrate as separately testable visual and interaction systems, prove substrate response with crayon, then bridge watercolor, then harden acrylic and oil on shared material primitives.

## Phase Dependency Graph

```text
Phase 0 Baseline recovery and guardrails
  -> Phase 1 Architecture map and extraction plan
      -> Phase 2 Substrate v2 design
          -> Phase 3 Substrate QA harness
              -> Phase 4 Substrate v2 prototype
                  -> Phase 5 Substrate interaction API
                      -> Phase 6 Crayon substrate proof
                      -> Phase 7 Watercolor bridge
                          -> Phase 8 Acrylic foundation
                              -> Phase 9 Oil foundation
```

Parallel-friendly work after Phase 5:

- Phase 6 can proceed before Phase 7 because crayon does not use wet simulation.
- Phase 8 can begin after Phase 7 guardrails are stable, but it should not modify watercolor.
- Phase 9 should wait for Phase 8 shared primitives.

## Cross-Cutting Concerns

| Concern | Roadmap Rule |
| --- | --- |
| Watercolor safety | Keep `paperId`/`PaperTextureStore` active until Phase 7 opt-in bridge passes parity tests |
| PaintSource semantics | PaintSource owns incoming color/content for every material |
| Brush texture semantics | Brush texture/custom tip modulates coverage/contact/deposit mass, never color |
| Substrate semantics | Substrate is document/layer-scoped receiving-surface data, independent from brush texture |
| Preview/final parity | Preview bytes or material state updates must be the same data finalized later |
| History | Material routes must restore visible pixels and material channels atomically |
| QA | Numeric metrics, debug views, and screenshots are all required for visual claims |
| Performance | CPU-first for correctness; GPU acceleration only after state/history/QA are stable |
| Demo scope | QA panels are diagnostic; production architecture belongs in core/renderer/web packages |

## Risk Register

| Risk | Affected Phases | Detection | Mitigation |
| --- | --- | --- | --- |
| Repeating PR 108/109 substrate grid artifacts | 2, 3, 4 | Grid autocorrelation, seam metrics, blank-page screenshots | Design before code; no single repeated visual tile; QA before production rollout |
| Watercolor regression | 0, 7 | Existing watercolor tests, visual captures, bridge parity tests | Default legacy path, opt-in bridge, no wet shader physics changes |
| Brush texture/substrate conflation | 2, 5, 6, 8, 9 | Tests asserting PaintSource color is unchanged by texture/substrate | Separate `SurfaceSampler`; document coverage-only texture rule |
| Preview/final drift | 6, 8, 9 | Last preview tile equals final committed tile tests | Reuse same tile/material update for append and finalize |
| Material history incompleteness | 8, 9 | Undo/redo tests inspect visible and material state | Transactional material tile payloads and byte accounting |
| Acrylic and oil becoming identical | 8, 9 | Side-by-side QA and numerical channel comparisons | Family-specific behavior modules and oil-vs-acrylic acceptance tests |
| QA giving false confidence | 3, 4, 6, 8, 9 | Metrics plus screenshots plus debug views | No phase accepted on structure tests alone |
| CPU material path performance | 6, 8, 9 | Profiling large strokes and memory stats | Sparse tiles, early outs, defer GPU until correctness |

## Decision Log

| Phase | Decision | Reason |
| --- | --- | --- |
| 0 | Test-first guardrails plus docs | Protects safe baseline and prevents future hidden substrate renderer work |
| 1 | Documentation-first map with narrow extraction | Current architecture has partial seams; big-bang rewrite would endanger watercolor |
| 2 | Hybrid asset/procedural substrate design | Best balance of blank-page beauty, physical channels, deterministic fallback, and anti-grid control |
| 3 | Layered QA harness | Metrics alone or screenshots alone are insufficient; both failed modes need coverage |
| 4 | Three-surface opt-in prototype | Smooth paper, cold press, and fine canvas prove the essential substrate space without overexpansion |
| 5 | Core `SurfaceSampler` | Interaction must not depend on renderer visuals and must be testable in core |
| 6 | Crayon CPU substrate proof | Dry medium proves tooth/height response without wet simulation complexity |
| 7 | Dual-path watercolor bridge | Keeps legacy watercolor stable while allowing shared substrate adoption under parity tests |
| 8 | CPU-first acrylic foundation | Current sparse material state can be hardened; GPU-first would complicate history and parity |
| 9 | Shared route with oil-specific behavior | Oil must share infrastructure but differ in workability, smear, pickup, and body behavior |

## Plan Files

- `phase-0-plan.md` - baseline recovery and guardrails.
- `phase-1-plan.md` - architecture map and extraction plan.
- `phase-2-plan.md` - substrate v2 design.
- `phase-3-plan.md` - substrate QA harness.
- `phase-4-plan.md` - substrate v2 prototype.
- `phase-5-plan.md` - substrate interaction API.
- `phase-6-plan.md` - crayon substrate proof.
- `phase-7-plan.md` - watercolor bridge.
- `phase-8-plan.md` - acrylic foundation.
- `phase-9-plan.md` - oil foundation.

