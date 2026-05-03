# Document Viewport & Gesture System

## Core Model

```
viewport / editor window
└── pasteboard / workspace  ← styled by host app, not exported
    └── finite document      ← rendered by engine, drawable/exported
```

- **Viewport**: The visible browser window. Sized by `ResizeObserver` tracking the canvas element.
- **Pasteboard**: The workspace area outside the document. Visible but not drawable. Not exported. Styled by the host application via CSS behind the transparent canvas.
- **Document**: A fixed-size artwork rectangle (e.g. 1024x768). This is the drawable surface and the exported artwork.

The engine renders the document through its viewport/camera. The pasteboard is not a separate render target — it is simply the area of the viewport outside the document rectangle, visible because the renderer clears the screen framebuffer to transparent (when `setPasteboardClear(true)` is enabled) and the host app's CSS background shows through.

---

## Engine Responsibilities

These are provided by the engine packages (`@drawtopia/engine-core`, `@drawtopia/engine-web`, `@drawtopia/engine-renderer-webgl`):

| Responsibility | API / Mechanism |
|---|---|
| Document logical size | `engine.createDocument({ size: { width, height } })` |
| Viewport / camera state | `engine.getViewport()` returns `ViewportState` |
| Render transform | Engine applies `ViewportState` (translation, scale, rotation) to render the document in the viewport |
| Screen ↔ document coordinate mapping | `fromEngineViewport()` + `screenToDocumentPoint()` / `documentToScreenPoint()` from `@drawtopia/engine-web` |
| Input adapter document-bounds contract | `mapClientPointToDocumentPoint` option on `createWebInputAdapter` — returns `{ x, y }` for points inside the document, `null` for outside |
| Pasteboard transparent clear | `renderer.setPasteboardClear(true)` — screen FBO clears to transparent; document scratch FBO still clears to white |
| Document-only export | `engine.exportFlat({ region: { kind: 'document' } })` |
| Gesture / camera behavior | `engine.applyCameraIntent(...)` — two-finger pan/zoom, wheel zoom, `zoom_to_fit`, `zoom_by`, `pan_by` |

---

## Host App Responsibilities

These are handled by the application that embeds the engine:

| Responsibility | How |
|---|---|
| Pasteboard styling | Set CSS `background` on the `<main>` or parent element behind the canvas |
| UI chrome / toolbars | Application-managed HTML/CSS |
| Document size choice | Passed to `engine.createDocument()` |
| Save / export product flow | Calls `engine.exportFlat()` or `engine.exportRich()` |
| App-specific brush presets | Registered via `engine.registerBrushPreset()` |
| App-specific layout / responsiveness | Application-managed CSS and viewport handling |

---

## Integration Model

Host app mounts the Drawing-Engine canvas in the editor viewport. The engine renders the finite document through its viewport/camera. The renderer can clear outside the document to transparent. The host app styles the pasteboard behind the canvas. The input adapter maps client points into document coordinates and rejects outside-document points. Export uses the document region only.

This is the recommended integration model for all host applications. The canvas covers the full viewport — the engine handles the visual distinction between document and pasteboard via transparent clear and the input adapter's document-bounds contract.

---

## Input Contract

The web input adapter (`createWebInputAdapter`) accepts an optional `mapClientPointToDocumentPoint` callback:

```ts
mapClientPointToDocumentPoint?: (
  point: { clientX: number; clientY: number },
) => { x: number; y: number } | null
```

When provided, `null` means the point is outside the finite document. The adapter behavior is:

| Event | Mapper returns `{ x, y }` | Mapper returns `null` |
|---|---|---|
| `pointerdown` | Stroke starts with mapped coordinates | No stroke starts; pointer stays tracked for gesture promotion |
| `pointermove` | `appendInput` with mapped coordinates | Sample is dropped entirely — no `appendInput` call, no fallback canvas coordinates |
| `pointerup` | `finalizeStroke` with mapped coordinates | `finalizeStroke` at last valid mapped point (no fallback canvas coordinates) |

No fallback full-canvas coordinates are ever injected when a custom mapper is present. When no mapper is provided, the legacy full-canvas `CoordinateMapper` is used (all points map through the viewport affine transform).

The `DocumentBoundsCoordinateMapper` class (internal to the adapter) extends `CoordinateMapper` and delegates `toDocument()` to the mapper function. When the mapper returns `null`, it returns the last valid mapped point so end/finalize events have valid coordinates at the document boundary.

---

## Gesture Behavior

- **One finger / stylus / mouse draws** inside the document only
- **Two fingers always pan/zoom** regardless of where fingers start (including on the pasteboard)
- **No draw/pan mode toggle** — the gesture router is pointer-count-driven, not mode-driven
- **Wheel zoom/pan** always works (Ctrl/Cmd+wheel for zoom, plain wheel or Space+drag for pan)
- **Touch-to-gesture promotion**: when a second finger arrives during a one-finger draw, the active draw stroke is finalized and both pointers fold into the two-finger gesture handler

---

## Pasteboard Clear Mode

The WebGL renderer supports `setPasteboardClear(true)` which clears the screen framebuffer to transparent instead of the document background color. The canvas CSS background is set to `transparent`, and the host element's background provides the pasteboard color (e.g. `#2a2d35`). The document scratch FBO still clears to the document background (white), so the document area renders correctly on top.

Prerequisites: the WebGL2 context is created with `alpha: true` and `premultipliedAlpha: true`, so transparent clears composite correctly with the CSS background.

---

## Document-Frame Overlay

A host app may position an HTML div over the canvas to visually mark the document boundary (border, shadow). This overlay:

- Must have `pointer-events: none` so it doesn't intercept input
- Must have `background: transparent` so it doesn't hide rendered strokes
- Is positioned/sized using `fromEngineViewport()` + `documentTopLeft` / `documentVisualSize`
- Is updated on every `viewport_changed` event

The white document appearance comes from the engine-rendered document background, not from an opaque HTML element.

---

## Rotation Limitation

The `fromEngineViewport()` function assumes `rotation === 0`. When rotation is 0, `translation.x/y` equals the document top-left in screen pixels, and `scale` equals the zoom factor. Default viewport constraints have `rotationEnabled: false`, so this is safe. If rotation support is added later, the document-frame overlay and `screenToDocumentPoint` must switch to full affine transforms.

---

## Painter's Dungeon Integration

For Painter's Dungeon:

- Use explicit 1024x1024 document size
- Mount the engine canvas in the paint viewport (the canvas covers the full viewport, not just the document area)
- Use `setPasteboardClear(true)` so the fantasy pasteboard shows outside the document
- Style the pasteboard as a fantasy desk/easel/workspace behind the canvas (CSS background on the parent element)
- Use `fromEngineViewport()` / `screenToDocumentPoint()` or the `mapClientPointToDocumentPoint` adapter contract for hit testing — do not hand-roll canvas/document coordinate math
- One finger draws inside the document
- Two fingers pan/zoom the viewport
- Export document only: `engine.exportFlat({ region: { kind: 'document' } })`
- Do not recreate the document from viewport size

Painter's Dungeon should use the engine's coordinate mapping facilities rather than implementing its own screen-to-document math. The `@drawtopia/engine-web` package exports `fromEngineViewport`, `screenToDocumentPoint`, `documentToScreenPoint`, and `isScreenPointInsideDocument` for this purpose.