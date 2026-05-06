# Painter's Dungeon integration plan

This document is a starter handoff for using Drawing-Engine as the painting engine inside Painter's Dungeon.

It is intentionally product-facing and integration-focused. It should not become a copy of the Drawing-Engine demo.

## Goal

Use Drawing-Engine as the painting engine inside Painter's Dungeon.

Painter's Dungeon may scrap its placeholder painting UI if needed.

The integration should use reusable Drawing-Engine APIs and host-app styling.

Do not port demo-only hacks.

Do not fork canvas math.

Do not recreate viewport behavior in Painter's Dungeon.

## Product intent

Painter's Dungeon should feel like a magical painting workspace, not a developer demo.

The engine should provide the painting capability. Painter's Dungeon should provide the world, fantasy UI, progression systems, and art direction.

The first integration milestone should prioritize a solid painting screen over game systems.

## Integration model

Painter's Dungeon should:

```txt
mount the engine canvas inside its painting viewport
style its own fantasy pasteboard/workspace behind the canvas
use Drawing-Engine viewport state for pan/zoom/rotate/mirror
use Drawing-Engine input adapter for pointer/touch/stylus input
register app-specific brush presets through engine APIs
use document-only export for saved paintings/items
```

The host app owns UI and art direction. The engine owns canvas behavior.

## Initial recommended document size

Use this starting document size:

```txt
1024 × 1024 logical pixels
```

Rationale:

- square is simple for game inventory/items
- large enough for satisfying painting
- small enough for mobile and web performance testing
- easy to export and preview in-game

Future versions can support different canvas sizes, but the first milestone should avoid size complexity.

## Initial brush set

Start with five brushes:

```txt
soft pencil / sketch
watercolor wash
opaque acrylic
textured dry brush
eraser
```

These should be actual engine brush presets, not fake UI labels.

Recommended product mapping:

### Soft pencil / sketch

Purpose:

```txt
planning, linework, light sketching
```

Feel:

```txt
soft edge
pressure/opacity sensitivity if available
low intimidation
```

### Watercolor wash

Purpose:

```txt
soft magical color, background washes, atmospheric painting
```

Feel:

```txt
translucent
textured
wet/paper feel if available
```

### Opaque acrylic

Purpose:

```txt
solid shapes, bold painting, corrections
```

Feel:

```txt
opaque
reliable
painterly but controllable
```

### Textured dry brush

Purpose:

```txt
fantasy texture, rough edges, material detail
```

Feel:

```txt
grainy
irregular
expressive
```

### Eraser

Purpose:

```txt
correction and carving shapes
```

Feel:

```txt
predictable
not destructive beyond document pixels/layer behavior
```

## First integration milestone

Painter's Dungeon has a painting screen where:

```txt
finite document is visible on fantasy pasteboard
one finger/stylus/mouse draws
two fingers pan/zoom/rotate
Fit View works
100% works if included
Restore works if included
Flip View works if included
five brushes work
export saves document-only art
```

This is the milestone that proves the engine can be used in another app.

## Recommended architecture in Painter's Dungeon

### Host app owns

```txt
fantasy pasteboard styling
painting screen layout
toolbar style
brush icons/names
game-specific save flow
game-specific item/painting metadata
transitions, particles, narrative UI
mobile layout decisions
```

### Drawing-Engine owns

```txt
document creation
viewport/camera state
pan/zoom/rotate/mirror
input mapping
brush rendering
layers
constraints/masks
export
history
```

## What to reuse

Reuse these engine concepts/APIs where available:

```txt
createDrawingEngine
createWebGLRenderer
createWebInputAdapter
camera intents
buildDocumentPresentation
brush registry / presets
export APIs
history APIs
layer APIs
constraint APIs
```

Use `buildDocumentPresentation()` only if Painter's Dungeon needs overlays such as selection frames, decorative document borders, ruler guides, or custom handles. Do not recreate transform math.

## What not to copy from the demo

Do not copy the entire demo UI.

Do not copy debug panels unless actively needed.

Do not copy visual-test or tuning tabs into Painter's Dungeon.

Do not copy one-off DOM layout code if a smaller host integration path exists.

Do not create Painter's Dungeon-specific canvas math.

Do not fork viewport behavior.

Do not wrap the canvas in CSS transforms for mirror or rotation.

Do not build a second input system.

## Pasteboard guidance

Painter's Dungeon should style the pasteboard as a product surface.

Possible art direction:

```txt
wooden table
magical easel
painter's desk
parchment workspace
alchemy workbench
floating canvas in a spell circle
```

Important rule:

```txt
The pasteboard is visual/product styling. It is not document content and is not exported.
```

## Canvas controls

The first version does not need every pro art control visible in final product UI.

Recommended initial controls:

```txt
brush picker
color picker
undo
redo
fit view
export/save
```

Optional controls:

```txt
flip view
reset rotation
100%
restore view
```

Two-finger gestures should handle pan/zoom/rotate without requiring mode toggles.

## Export/save model

Painter's Dungeon should save document-only artwork.

Do not save pasteboard or UI.

Do not save rotated/mirrored viewport output unless the product explicitly asks for a screenshot-style capture.

Default save/export should use document content.

## Suggested implementation steps

### Step 1 — Identify current placeholder painting UI

Find the current Painter's Dungeon painting screen/components.

Mark placeholder-only pieces that can be removed.

Avoid preserving placeholder code if it conflicts with engine integration.

### Step 2 — Add a minimal engine host component

Create a component responsible for:

```txt
canvas mount
renderer initialization
engine creation
document creation
input adapter setup
resize handling
cleanup
```

Keep this component smaller than the Drawing-Engine demo.

### Step 3 — Create initial document

Create a `1024 × 1024` document.

Use a neutral/white document background unless product art direction requires a paper texture.

### Step 4 — Register five brushes

Use existing engine presets if available.

If Painter's Dungeon needs different names/icons, map product labels to engine brush definitions rather than duplicating brush code.

### Step 5 — Wire input

Use Drawing-Engine's web input adapter.

Expected behavior:

```txt
one finger/stylus/mouse draws
two fingers pan/zoom/rotate
pasteboard does not draw
```

### Step 6 — Wire host UI controls

At minimum:

```txt
select brush
select color
undo
redo
fit view
save/export
```

Use engine APIs and camera intents.

### Step 7 — Export and preview

Export document-only art.

Show it in Painter's Dungeon as an inventory item, framed painting, saved artwork, or simple preview depending on current product state.

## First integration acceptance criteria

```txt
[ ] Painter's Dungeon painting screen uses Drawing-Engine, not placeholder canvas logic.
[ ] Finite document appears on fantasy pasteboard.
[ ] One finger/stylus/mouse draws on the document.
[ ] One finger on pasteboard does not draw.
[ ] Two fingers pan/zoom/rotate.
[ ] Five brushes are selectable and visually distinct.
[ ] Undo/redo works if exposed.
[ ] Fit View works.
[ ] Export/save produces document-only art.
[ ] No CSS wrapper hacks implement mirror/rotation.
[ ] No duplicated viewport transform math exists in Painter's Dungeon.
```

## Future Painter's Dungeon possibilities

After the first integration milestone, consider:

```txt
paintings become in-game objects
brushes are crafted from materials
pigments are gathered in the world
paper/canvas surfaces have magical properties
watercolor/wet simulation maps to potion-like painting
constraints/masks become magical stencils
exported art decorates player house/studio
```

These should build on top of the engine rather than changing the engine's core canvas rules.

## Prompt for future Painter's Dungeon integration session

```md
You are working with Drawing-Engine and Painter's Dungeon.

Before coding, read in Drawing-Engine:

1. `docs/engine-handoff/README.md`
2. `docs/engine-handoff/canvas-viewport-philosophy.md`
3. `docs/document-viewport-gesture-system.md`
4. `docs/engine-handoff/roadmap-and-next-steps.md`
5. `docs/engine-handoff/painters-dungeon-integration.md`

Goal:
Wire Drawing-Engine into the current Painter's Dungeon painting UI.

Rules:
- Use Drawing-Engine as the source of canvas behavior.
- Do not copy the full demo UI.
- Do not create Painter's Dungeon-specific transform math.
- Do not use CSS wrappers for mirror/rotation.
- One finger/stylus/mouse draws.
- Two fingers pan/zoom/rotate.
- Export is document-only.

Before coding, report:
1. Which Painter's Dungeon files currently own placeholder painting UI.
2. Which Drawing-Engine APIs you will use.
3. What code will be removed or replaced.
4. The integration plan.
5. Tests/manual QA you will run.
```
