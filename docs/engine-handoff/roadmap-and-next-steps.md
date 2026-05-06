# Roadmap and next steps

This document captures where the Drawing-Engine work stands and what should happen next.

The intent is to make future Codex sessions start from the same roadmap instead of rediscovering context from chat.

## Larger goal

The larger goal is:

```txt
Make Drawing-Engine a reusable, trustworthy painting engine for Drawtopia, Painter's Dungeon, and future apps.
```

The demo is important because it proves the engine, but the demo is not the product architecture. Features should generally land in the engine, web adapter, renderer, or reusable package APIs first, then be proven in the main Canvas tab.

## Completed or nearly completed phases

### Phase 1 — finite document + pasteboard

Expected outcomes:

- finite drawable document
- non-white pasteboard/workspace around the document
- pasteboard is not drawable
- one finger / stylus / mouse draws on document
- two fingers pan/zoom
- export is document-only
- host app styles pasteboard
- engine owns viewport state and hit testing

Design decision:

```txt
The canvas viewport is larger than the drawable document. The document is finite. The pasteboard is workspace, not content.
```

### Phase 2A — mirror, fit, actual size, restore, bounds

Expected outcomes:

- `mirrorX` exists in engine viewport state
- Flip View is display-only and engine-level
- no CSS `scaleX` canvas wrapper
- Fit View works and resets mirror/rotation
- 100% / Actual Size works and preserves mirror/rotation
- Restore View restores camera fields but not stale environment fields
- zoom bounds are enforced
- pan constraints prevent losing the document forever

Design decision:

```txt
Mirror is a viewport/camera transform, not a document edit and not a CSS trick.
```

### Phase 2B — rotation + gesture polish

Expected outcomes:

- view rotation is engine-level
- no CSS rotation wrapper
- rotate left/right/reset controls exist in the main Canvas tab
- two-finger twist gesture rotates
- gesture thresholds reduce accidental rotate/zoom/pan
- frame/shadow overlay consumes shared presentation geometry
- render, input, and overlay agree through the same transform source
- export remains unrotated and unmirrored

Design decision:

```txt
Rotation belongs in ViewportState and buildViewportTransform(). Overlays should use buildDocumentPresentation().
```

At the time this document was created, PR 76 was the latest major Phase 2B work. Before building on it, verify whether PR 76 has merged. If it has not merged, resolve mergeability/check issues first.

## Current status checkpoint

Before beginning new work, run through this checklist:

```txt
[ ] Is PR 76 merged?
[ ] Does main Canvas support pan / zoom / mirror / rotate / fit / 100% / restore?
[ ] Does the frame/shadow stay aligned under pan / zoom / mirror / rotate?
[ ] Does one-finger drawing still land under the pointer after rotation?
[ ] Does two-finger pan feel natural after rotation?
[ ] Does export remain document-only and untransformed?
[ ] Are tests green?
```

If any answer is no, stabilize the canvas foundation before moving to new product features.

## Recommended immediate next step after PR 76

The recommended next step is:

```txt
Engine Reuse Readiness / Integration Prep
```

This means proving that Drawing-Engine can be consumed outside its demo without copying demo-only code.

Tasks:

```txt
Audit public exports.
Create a minimal host integration example.
Document how a host app mounts the engine canvas.
Document how to wire renderer, input adapter, viewport controls, export, and brush presets.
Confirm Drawing-Engine can be consumed outside the demo without forking canvas math.
Identify which demo code is product wiring vs reusable engine API.
```

Acceptance criteria:

```txt
[ ] A minimal host can mount the engine canvas.
[ ] The host can create a finite document.
[ ] One finger/stylus/mouse draws.
[ ] Two fingers pan/zoom/rotate.
[ ] Fit / 100% / Restore / Flip can be triggered from host UI.
[ ] Export produces document-only output.
[ ] Host does not copy demo transform math.
[ ] Host does not use CSS transform wrappers for canvas behavior.
```

## Recommended order of work

### 1. Merge/stabilize PR 76

Do this first. Canvas view is foundational.

### 2. Engine reuse readiness docs/example

Create a small example or documented integration path that a host app can follow.

This should answer:

```txt
How do I install/use the package?
What do I import?
How do I mount the renderer?
How do I wire input?
How do I create a document?
How do I register brushes?
How do I expose viewport controls?
How do I export?
What should the host app own vs engine own?
```

### 3. Painter's Dungeon integration

Once engine reuse is documented, integrate it into Painter's Dungeon.

Do not copy the full demo UI. Use the reusable engine APIs.

### 4. Constraint/mask/coloring-book audit

Audit whether constraints work consistently across:

```txt
strokes
fills
textures
gradients
paint sources
watercolor/wet simulation
coloring-page region lock
line-art overlay mode
```

Important outcome:

```txt
If something clips or constrains painting in one tool, the same model should apply consistently to other tools unless explicitly documented.
```

### 5. Brush/paint feature completeness audit

Audit all current brush and paint features:

```txt
pencil
marker
acrylic
watercolor
eraser
texture fills
image fills
gradients
paint sources
paper texture
wet simulation
opacity behavior
smoothing/stabilization
speed dynamics
```

Find what is implemented, what is exposed, and what is only partially wired.

### 6. Tuning wizard / QA hardening

The tuning wizard should become the consolidated place for:

```txt
individual setting tuning
visual examples
expected behavior documentation
manual QA
automated visual capture
combined stress tests
coverage status
```

The goal is one wizard where a user can tune and verify everything without reviewing the same setting in multiple places.

### 7. Combined gesture transform intent

Current two-finger gesture emits separate intents:

```txt
pan_by
zoom_by
rotate_by
```

This is acceptable for Phase 2B, but a future combined intent may be more stable:

```ts
{
  kind: 'gesture_transform',
  origin: { x: number; y: number },
  pan: { dx: number; dy: number },
  scaleFactor: number,
  rotationDelta: number,
}
```

This would allow the viewport controller to apply pan/zoom/rotate as one atomic transform and reduce long-gesture drift.

### 8. Selection, rulers, guides, and symmetry primitives

Future engine feature buckets:

```txt
selection bounds
transform selected content
straight-edge ruler
horizontal/vertical symmetry
radial symmetry
snap-to-guide
future perspective guide
```

These should use the same presentation/transform model as the canvas view.

## Known risks

### Gesture drift

Two-finger gestures currently emit separate pan/zoom/rotate intents. This can accumulate small drift during long, complex gestures. Not a blocker for Phase 2B, but track it.

### Rotation-aware pan constraints

Pan constraints may use unrotated or axis-aligned bounds. This is okay for now if the behavior feels good. Future work may use the transformed document AABB from `buildDocumentPresentation()`.

### DOM frame overlay

The document frame uses a CSS matrix from `buildDocumentPresentation()`. This is acceptable. For more complex future overlays, consider SVG polygon overlays or canvas-drawn overlays using the same presentation corners.

### Demo bloat

The demo has many panels and QA tabs. Do not treat all demo code as integration guidance. Painter's Dungeon should reuse engine APIs, not copy the demo.

### Manual mobile QA

Automated tests can prove transform math, but they cannot fully prove gesture feel. Manual mobile/tablet QA remains important for panning, pinching, twisting, and stylus behavior.

## Acceptance criteria for future canvas PRs

A future canvas PR should satisfy:

```txt
[ ] No CSS transform wrapper hacks.
[ ] Main Canvas tab proves the feature.
[ ] Render/input/overlay share transform source.
[ ] Export remains document-only.
[ ] View transforms do not edit document data.
[ ] Tests cover forward and inverse mapping.
[ ] Gesture changes include threshold/feel considerations.
[ ] Docs are updated if architecture changes.
[ ] Manual QA status is honest.
```

## When in doubt

Prefer reusable engine architecture over demo-specific patches.

Prefer one shared math source over duplicated calculations.

Prefer a smaller correct PR over a broad PR that hides hacks.

If a visual fix requires magic numbers, stop and identify the missing source-of-truth API.
