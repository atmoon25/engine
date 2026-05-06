# Canvas viewport philosophy

This document captures the architecture and decision-making philosophy for Drawing-Engine canvas view work.

The short version:

```txt
ViewportState
→ buildViewportTransform()
→ buildDocumentPresentation()
→ renderer
→ input inverse
→ frame/shadow overlay
→ future selection/rulers/guides
```

The engine must have one authoritative model for how the finite document appears in viewport space. The renderer, input mapping, overlays, and future tools must share that model.

## Core model

Drawing-Engine uses a real finite-document model:

```txt
editor viewport / window
└── pasteboard / workspace — non-drawable, host-styled
    └── finite document — drawable/exported artwork
```

The pasteboard is not the document.

The visible canvas area is not necessarily drawable.

The document has finite logical dimensions.

Export uses the finite document only.

Host apps may style the pasteboard however they want: grey Photoshop-like workspace, fantasy desk, easel, parchment, table, or any other product-specific environment. That styling must not redefine what is drawable or exported.

## Coordinate spaces

The engine must keep these spaces conceptually separate:

### Document space

Logical artwork coordinates. The document starts at `(0, 0)` and has a fixed logical width and height.

Brush strokes, fills, masks, constraints, and export operate in document space.

### Viewport / screen space

CSS-pixel coordinates inside the visible editor viewport.

Pointer events arrive in viewport/screen space and must be mapped back to document space by the inverse viewport transform.

### Pasteboard space

The non-drawable workspace around the document. It is useful visually and interactively for panning/zooming, but it is not exported and is not document content.

## Source of truth

### `ViewportState`

`ViewportState` owns camera and environment state:

```txt
translation
scale
rotation
mirrorX
viewportSize
documentSize
devicePixelRatio
```

`translation` is in viewport/screen CSS pixels.

`scale` is zoom.

`rotation` is view rotation in radians.

`mirrorX` is a display-only horizontal mirror preview.

`viewportSize`, `documentSize`, and `devicePixelRatio` describe the environment in which the view transform is computed.

### `buildViewportTransform()`

`buildViewportTransform()` owns the affine transform for:

```txt
document → viewport
viewport → document
```

It is responsible for composing:

```txt
translation
scale
rotation
mirrorX
document size
```

This is the transform that rendering and input must agree on.

If `buildViewportTransform()` changes, tests must prove the inverse remains correct.

### `buildDocumentPresentation()`

`buildDocumentPresentation()` owns derived presentation geometry:

```txt
transform
matrix
inverse
transformed document corners
axis-aligned transformed bounds
scale
rotation
mirrorX
document size
viewport size
```

It must call `buildViewportTransform()` instead of duplicating transform math.

It is the right source for:

```txt
frame/shadow overlays
future selection boxes
future ruler/guides
future transform handles
debug bounds
hit-test diagnostics
```

Do not compute overlay geometry separately in the demo.

## Render / input / overlay agreement

The renderer, input mapping, and frame/shadow overlay must consume the same transform model.

If they disagree:

```txt
drawing drifts away from the pointer
pasteboard hit testing becomes wrong
frame/shadow overlays misalign
future selection/ruler overlays break
export expectations become confusing
```

The correct flow is:

```txt
ViewportState
→ buildViewportTransform()
→ renderer uses matrix
→ input uses inverse
→ buildDocumentPresentation() derives corners/AABB
→ overlay uses presentation geometry/matrix
```

## Forbidden patterns

Do not rotate or mirror the canvas stack with CSS wrapper transforms.

Do not add CSS like:

```css
transform: scaleX(-1);
transform: rotate(...);
```

around the canvas or canvas stack to implement engine behavior.

Do not manually recreate document top, left, width, height, scale, mirror, or rotation in the demo.

Do not use `documentVisualSize` and `documentTopLeft` as complete geometry under rotation. They may be convenience values for unrotated views only. Exact overlays must use `buildDocumentPresentation()`.

Do not build separate hand-written transform math in the web adapter if core already has it.

Do not fix visual drift with magic offsets.

Do not add a second demo surface to prove a core feature unless the user explicitly requests it.

Do not make the demo the owner of canvas semantics.

## View transforms are not document edits

These are view/camera operations:

```txt
pan
zoom
mirrorX
rotation
fit view
actual size
restore view
reset rotation
```

They do not modify document pixels.

They do not modify stroke data.

They do not affect document-only export.

The exported image should not be panned, zoomed, mirrored, rotated, or include pasteboard.

## Engine responsibilities

The engine owns:

```txt
document dimensions
viewport/camera state
transform math
input coordinate mapping contract
document hit-testing primitives
document-only export primitives
brush/paint behavior
constraints/masks
layers and document content
history and undo/redo semantics
```

## Web adapter responsibilities

The web adapter owns browser-specific input normalization and DOM event handling:

```txt
pointer/touch/stylus event normalization
gesture routing
screen-to-document mapping through engine transforms
policy decisions like one-finger draw, two-finger camera gesture
preventing browser gestures where appropriate
```

It should not own independent canvas geometry math.

## Renderer responsibilities

The renderer owns drawing the document and layers according to engine state.

It should use the viewport transform provided by engine state and should not derive its own camera state.

## Host app responsibilities

Host apps own:

```txt
pasteboard styling
toolbar layout
product-specific controls
brush preset choices
save/export product flow
theme/art direction
product-specific onboarding/help
```

Painter's Dungeon, for example, may make the pasteboard look like a fantasy table or magical easel, but it should still use the engine viewport and input system.

## Important prior decisions

### Mirror preview

Mirror preview is engine-level, not CSS.

`mirrorX` lives in viewport state and is applied through the viewport transform. Input mapping uses the same inverse transform.

### Rotation

Rotation is engine-level, not CSS.

Rotation lives in viewport state and is applied through the viewport transform. Input mapping uses the same inverse transform.

### Fit View

Fit View resets:

```txt
rotation = 0
mirrorX = false
```

It centers the document and saves the previous view before changing.

### Actual Size / 100%

Actual Size sets scale to `1.0`, clamped by zoom constraints.

It preserves:

```txt
rotation
mirrorX
```

It saves previous view before changing.

### Restore View

Restore View restores camera fields:

```txt
translation
scale
rotation
mirrorX
```

It must not restore stale:

```txt
viewportSize
documentSize
devicePixelRatio
```

This prevents bad behavior after resize.

### Reset Rotation

Reset Rotation sets rotation to `0` while preserving the document point under the viewport center as much as practical.

It should not blindly recenter the full document unless that behavior is explicitly desired.

### Two-finger gestures

Current implementation emits separate camera intents:

```txt
pan_by
zoom_by
rotate_by
```

The recognizer uses gesture thresholds:

```txt
pan: 2px
zoom: 1.5%
rotation: 2 degrees
```

Thresholds should be measured from gesture start. Once an axis activates, emitted deltas should be incremental.

A future `gesture_transform` intent may produce more stable long combined gestures.

### Pan constraints

The main demo uses elastic bounds with padding so panning feels natural but the document cannot be lost forever.

Constraints may use axis-aligned bounds for now. A rotated-document AABB constraint system may be a future improvement.

## Acceptance criteria for canvas architecture changes

A canvas architecture PR is not done until:

```txt
main Canvas proves the feature
render/input/overlay share the transform source
export remains document-only
view transforms do not edit document data
tests cover transform and inverse mapping
docs are updated when architecture changes
manual QA is reported honestly
```
