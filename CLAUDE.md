# Drawing-Engine

## Architecture: Document Viewport Model

The demo uses a **document viewport** model with a clear separation between the viewport (window), pasteboard (workspace), and document (drawable artwork):

```
viewport / window
└── pasteboard / workspace  ← non-white, not drawable, not exported
    └── document / canvas    ← white, drawable, exported
```

- **Viewport**: The visible browser window. Sized by `ResizeObserver` tracking the canvas element.
- **Pasteboard**: The grey workspace area outside the document. Visible but not drawable. Not exported.
- **Document**: The fixed-size (1024×768 for demo) white rectangle where drawing happens. This is the exported artwork.

### Key Principles

1. **Document is not the viewport**: The document has an explicit logical size (1024×768). The viewport is just the visible window. Do not create the engine document from viewport size.

2. **Zoom/pan changes the view, not the document**: Zoom and pan modify the camera/viewport state, not the document size. The logical document remains stable.

3. **Visual transform and input transform are the same system**: The same `ViewportState` (exposed via `engine.getViewport()`) determines visible document position, screen→document input mapping, document→screen mapping, and inside/outside hit testing. No separate CSS-only transform path.

4. **One finger always draws**: No draw/pan mode toggle. One finger/stylus/mouse draws (inside document only). Two fingers always pan/zoom.

5. **Pasteboard is never drawable**: Drawing outside the document does nothing. This is enforced by `mapClientPointToDocumentPoint` returning `null` for points outside the document.

6. **Export is document-only**: `engine.exportFlat({ region: { kind: 'document' } })` exports only the document content, not the pasteboard.

### Input Contract

The web input adapter (`createWebInputAdapter`) accepts an optional `mapClientPointToDocumentPoint` callback:

```ts
mapClientPointToDocumentPoint?: (
  point: { clientX: number; clientY: number },
) => { x: number; y: number } | null
```

- Returns document coordinates for points inside the document → draw at that coordinate
- Returns `null` for points outside the document → don't draw, but keep the pointer tracked for gesture promotion
- When not provided → all points are assumed inside the document (legacy behavior)

### Pasteboard Clear Mode

The WebGL renderer supports `setPasteboardClear(true)` which clears the screen framebuffer to transparent instead of the document background color. The canvas CSS background is set to `transparent`, and the `<main>` element's background provides the pasteboard color (`#2a2d35`). The document scratch FBO still clears to the document background (white), so the document area renders correctly on top.

### Document-Frame Overlay

A `.demo-document-frame` div is positioned absolutely over the canvas to visually mark the document boundary. It's updated on every `viewport_changed` event using `fromEngineViewport()` + `documentTopLeft` / `documentVisualSize`. It has `pointer-events: none` so it doesn't intercept input.

### Rotation Limitation

The document-viewport module (`packages/web/src/document-viewport.ts`) assumes `rotation === 0`. The `fromEngineViewport()` function maps `translation.x/y` directly to `DocumentCamera.x/y` and `scale` to `zoom`. This is correct because default viewport constraints have `rotationEnabled: false`. If rotation support is added, the document-frame overlay and `screenToDocumentPoint` must switch to full affine transforms.

## Painter's Dungeon Migration

For Painter's Dungeon:
- Use explicit 1024×1024 document size
- Render a non-white pasteboard/workspace (use `setPasteboardClear(true)` + CSS background)
- Mount the Drawing-Engine canvas only on the document area
- One finger draws inside the document
- Two fingers pan/zoom the viewport
- Export document only (`{ region: { kind: 'document' } }`)
- Do not recreate document from viewport size