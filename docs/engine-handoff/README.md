# Drawing-Engine handoff

This folder is the durable handoff for the Drawing-Engine work. It exists so future Codex sessions can continue from repo context instead of relying on chat history.

## Purpose

Drawing-Engine is being hardened into a reusable painting engine for:

- Drawtopia
- Painter's Dungeon
- future drawing and painting apps

The goal is not merely to make the demo look correct. The goal is a reusable engine with clean separation between:

- engine core
- web input adapter
- renderer
- host app UI
- demo-only QA/tuning surfaces

A good change should make the engine easier to reuse outside the demo.

## Read order for future Codex sessions

Before making canvas, viewport, input, renderer, export, or integration changes, read these in order:

1. `docs/engine-handoff/README.md`
2. `docs/engine-handoff/canvas-viewport-philosophy.md`
3. `docs/document-viewport-gesture-system.md`
4. `docs/engine-handoff/roadmap-and-next-steps.md`
5. `docs/engine-handoff/painters-dungeon-integration.md`

If one of these docs conflicts with current code, inspect the current code and update the docs as part of the same PR.

## Current active area

Recent work has focused on the **Canvas View Foundation**:

### Phase 1: finite document + pasteboard

The canvas should behave like a real drawing app:

```txt
editor viewport / window
└── pasteboard / workspace — non-drawable, host-styled
    └── finite document — drawable/exported artwork
```

Expected outcomes:

- finite white document inside a non-white pasteboard
- one finger / stylus / mouse draws on the document
- one finger on pasteboard does not draw
- two fingers pan/zoom the view
- export is document-only
- engine viewport is the source of truth

### Phase 2A: mirror, fit, actual size, restore, bounds

Expected outcomes:

- Flip View / mirror preview is engine-level, not CSS
- Fit View works
- 100% / Actual Size works
- Restore View works
- zoom bounds are enforced
- pan constraints prevent losing the document forever

### Phase 2B: rotation + gesture polish

Expected outcomes:

- view rotation is engine-level, not CSS
- rotate left/right/reset controls exist in the main Canvas tab
- two-finger twist rotates the view
- gesture thresholds prevent accidental rotation/zoom/pan
- render, input, and frame/shadow overlay share the same transform model
- export ignores rotation/mirror/pan/zoom

At the time this handoff was created, PR 76 was the latest major canvas-view work. Before building on it, check whether PR 76 has merged. If not, resolve mergeability/check issues first.

## Non-negotiable rules

Do not implement canvas behavior with demo-only CSS hacks.

Do not use CSS wrappers for mirror or rotation.

Do not create separate math paths for render, input, and overlays.

Do not let the demo invent canvas semantics that belong in the engine.

Do not make export depend on pan, zoom, mirror, or rotation.

Do not add parallel demo tabs to prove engine features unless explicitly requested.

Prefer reusable engine-level APIs over app-specific wiring.

Main Canvas must prove core canvas behavior. If a feature only works in an isolated or parallel demo, it is not done.

## Definition of good work

A good PR:

- adds reusable engine, web, or renderer capability
- proves the behavior in the main Canvas tab
- keeps host-app UI concerns separate from engine logic
- adds meaningful tests, not only existence checks
- updates docs when architecture or integration guidance changes
- reports manual QA honestly
- avoids hiding incomplete work behind demo-only code

## Starter prompt for future Codex sessions

Use this prompt at the start of a future session:

```md
You are working in `atmoon25/Drawing-Engine`.

Before making changes, read:

1. `docs/engine-handoff/README.md`
2. `docs/engine-handoff/canvas-viewport-philosophy.md`
3. `docs/document-viewport-gesture-system.md`
4. `docs/engine-handoff/roadmap-and-next-steps.md`
5. `docs/engine-handoff/painters-dungeon-integration.md`

Follow the architectural rules in those docs.

Important:
- Do not implement canvas behavior with CSS wrapper hacks.
- Do not create separate transform math for render/input/overlay.
- Do not add parallel demo tabs unless explicitly requested.
- Main Canvas must prove engine features.
- Render, input, and overlays must use shared engine viewport/presentation geometry.
- Export must remain document-only and ignore view transforms.

After reading the docs, report:
1. Current active phase.
2. Which PR or branch you are starting from.
3. Whether the requested task affects engine, web adapter, renderer, demo, docs, or Painter's Dungeon.
4. The implementation plan.
5. Tests you will add or run.
6. Any architectural risks before coding.
```

## Useful mental model

We are building the engine in layers:

```txt
Layer 1: finite document + pasteboard
Layer 2: pro canvas navigation: pan / zoom / mirror / rotate / fit / restore
Layer 3: reusable app integration surface
Layer 4: brush, paint, constraints, masks, fills, textures, and watercolor correctness
Layer 5: visual QA and tuning workflow
Layer 6: Painter's Dungeon integration
```

Do not skip lower layers by patching behavior in the demo. If the engine needs a capability, add it to the engine or web adapter properly.
