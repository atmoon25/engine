# Starter Brush Quality Initiative — Plan

## Goal

Create a core starter brush library where each hero brush has a canonical AI-generated reference image, a deterministic QA board scenario, a production brush preset, generated screenshot output, a visual review report, and tuned implementation changes — proving the brush clearly reads as the intended medium.

## Operating Model

- **Hermes** — orchestrator / PM. Manages state, delegate tasks, saves reports, never writes code directly.
- **Codex via Kimi 2.6** — *Long-running Planner* owns architecture understanding, repo structure, acceptance criteria, implementation planning. Limited to 30 image views per session; uses them sparingly. *Short-lived Visual Judge* sessions inspect small batches of reference images and engine screenshots, write structured reports, then terminate.
- **Claude Code via Ollama** — *Builder*. Reads spec, implements code changes. Non-interactive, `--max-turns` bounded.

## Hero Brush Set

| # | Brush | Family | Priority |
|---|-------|--------|----------|
| 1 | Crayon | dry-media | Phase 2 — vertical slice |
| 2 | Colored Pencil | dry-media | Phase 3 |
| 3 | Graphite Pencil | dry-media | Phase 3 |
| 4 | Chalk / Pastel | dry-media | Phase 3 |
| 5 | Watercolor Round | watercolor | Phase 4 |
| 6 | Watercolor Wash | watercolor | Phase 4 |
| 7 | Ink Pen | ink & marker | Phase 5 |
| 8 | Marker | ink & marker | Phase 5 |
| 9 | Clean Round | digital basics | Phase 5 |
| 10 | Soft Airbrush | digital basics | Phase 5 |
| 11 | Flat Brush | digital basics | Phase 5 |

## Vertical Slice Strategy

**Do not attempt to tune all brushes at once.** First prove the full loop on Crayon only:

1. Create reference prompt.
2. Generate or prepare the reference image.
3. Create QA scenario.
4. Create or tune the production crayon brush preset.
5. Generate QA screenshot board.
6. Run Codex Visual Judge review.
7. Convert review into implementation changes.
8. Iterate until Crayon is accepted or clearly close.
9. Then expand to Colored Pencil, Graphite Pencil, Chalk / Pastel.

## Codex Image-Viewing Strategy

- Treat each image view as expensive (max 30 per Codex/Kimi session).
- Use one QA board per brush whenever possible.
- Visual Judge sessions review small batches:
  - Dry media batch: Crayon, Colored Pencil, Graphite Pencil, Chalk / Pastel.
  - Watercolor batch: Watercolor Round, Watercolor Wash.
  - Ink/marker batch: Ink Pen, Marker.
  - Digital basics batch: Clean Round, Soft Airbrush, Flat Brush.
- The long-running Planner session avoids spending image views unless necessary.
- Visual Judge sessions produce markdown reports and are disposable.

## Repo Structure

```
references/
  brushes/
    <brush-id>/
      reference-prompt.md
      reference.png          # AI-generated reference image (or placeholder)
      acceptance.md

docs/
  brush-system/
    starter-brush-plan.md    # This file
    brush-quality-bar.md     # Quality acceptance criteria
    visual-review-protocol.md # Visual judge protocol
  brush-qa/
    reviews/
      YYYY-MM-DD-<brush-family>-review-<number>.md

apps/demo/src/qa/
  starter-brushes/
    <brush-id>.ts            # QA scenario per brush
```

## Reference Image Rules

Each reference image should be:
- One brush behavior per image.
- Pure white background.
- No text, no labels, no UI, no hand, no decorative elements.
- Centered horizontal stroke.
- Wide landscape composition.
- Generous white space.
- Consistent dimensions across references.
- Easy to compare against engine screenshots.

## Execution Phases

**Phase 1:** Inspect and document the current brush/material architecture, existing QA and screenshot capture tools, eval system. Create plan, quality bar, and review protocol docs.

**Phase 2:** Crayon vertical slice — reference, production preset, QA scenario, screenshot, visual judge review, tune, iterate.

**Phase 3:** Dry media expansion — Colored Pencil, Graphite Pencil, Chalk / Pastel.

**Phase 4:** Watercolor — Watercolor Round, Watercolor Wash. Use existing watercolor systems; tune for beauty and readability.

**Phase 5:** Ink, marker, digital basics — Ink Pen, Marker, Clean Round, Soft Airbrush, Flat Brush.

**Phase 6:** Final review — generate complete QA board set, final visual judge review, fix must-fix issues, produce final handoff.

## Avoid Acrylic/Oil Complexity

This initiative explicitly avoids:
- Height-field lighting unless already existing and trivial.
- Glossy specular system.
- Full wet paint simulation.
- Tacky drag system.
- Bristle relief physics.

Prefer small reusable brush-quality primitives:
- Paper tooth sampling.
- Grain masks.
- Seeded texture variation.
- Pressure-to-density curves.
- Pressure-to-opacity curves.
- Pressure-to-size curves.
- Edge breakup.
- Directional texture.
- Repeated-pass buildup.
- Dry media tooth fill.
- Opacity/density separation.

## Testing

Add or update tests for:
- Brush preset registration.
- Preset IDs.
- QA scenario availability.
- Deterministic seeded settings.
- Capture command stability.
- No obvious runtime errors in the demo.

## Final Output

- Summary of implemented brushes.
- Screenshots generated.
- Visual review reports created.
- Tests run.
- Known gaps.
- Next recommended brush improvements.
