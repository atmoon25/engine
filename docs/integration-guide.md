# Engine Integration Guide

This guide explains how to consume the Drawing-Engine packages in an external
host application. The minimal-host example at `examples/minimal-host/` is the
canonical reference — this document explains why each step exists and how to
adapt it to your app.

## 1. The Five-Step Wiring

### Step 1 — Create a renderer

```ts
import { createWebGLRenderer } from '@drawtopia/engine-renderer-webgl'

const renderer = createWebGLRenderer()
renderer.initialize(canvasElement)
renderer.setPasteboardClear?.(true)
```

`setPasteboardClear` is optional (marked `?` on the interface). When enabled,
the renderer clears the screen framebuffer to transparent so the host app's CSS
background shows through outside the document rectangle.

### Step 2 — Create the engine

```ts
import { createDrawingEngine, documentId } from '@drawtopia/engine-core'

const engine = createDrawingEngine({ renderer })

engine.configureViewport({
  boundsMode: 'elastic',
  minScale: 0.05,
  maxScale: 32,
})
```

Configure viewport bounds before creating the document so `zoom_to_fit` uses
your preferred limits. `boundsMode: 'elastic'` gives a rubber-band feel at pan
limits; `'hard'` provides a firm stop.

### Step 3 — Create document + layers

```ts
const created = engine.createDocument({
  id: documentId('my-doc'),
  name: 'My Artwork',
  size: { width: 1024, height: 768 },
  background: { r: 1, g: 1, b: 1, a: 1 },
})
if (!created.ok) throw new Error(created.error.message)

const layerRes = engine.addLayer({ kind: 'paint_raster', name: 'Layer 1' })
if (!layerRes.ok) throw new Error(layerRes.error.message)
engine.setActiveLayer(layerRes.value.layerId)
```

All engine operations return `EngineResult` — check `.ok` before accessing
`.value`. Use `documentId(s)` to create typed IDs.

### Step 4 — Register a brush

```ts
import { pencilPreset, validateBrushDefinition } from '@drawtopia/engine-core'

const valid = validateBrushDefinition(pencilPreset)
if (!valid.ok) throw new Error(valid.error.message)
engine.registerBrush(pencilPreset)
```

Built-in presets: `pencilPreset`, `markerPreset`, `crayonPreset`,
`watercolorPreset`, `eraserPreset`. Import from `@drawtopia/engine-core`.

To set the active brush for drawing:
```ts
engine.useBrushPreset({ id: pencilPreset.id, definition: pencilPreset })
```

### Step 5 — Wire input

```ts
import {
  createWebInputAdapter,
  standardPolicy,
  noneRejection,
  screenToDocumentPoint,
  fromEngineViewport,
} from '@drawtopia/engine-web'

const adapter = createWebInputAdapter({
  canvas: stage,
  engine,
  defaultBrushId: pencilPreset.id,
  touchRouting: standardPolicy(),
  palmRejection: noneRejection(),
  getStrokeColor: () => ({ r: 0.2, g: 0.2, b: 0.2, a: 1 }),
  getToolMode: () => 'draw',
  getActiveLayerId: () => engine.getSnapshot()?.activeLayerId ?? null,
  mapClientPointToDocumentPoint: (clientPoint) => {
    const rect = stage.getBoundingClientRect()
    const screenX = clientPoint.clientX - rect.left
    const screenY = clientPoint.clientY - rect.top
    const docVpState = fromEngineViewport(engine.getViewport())
    return screenToDocumentPoint({ x: screenX, y: screenY }, docVpState)
  },
})
```

The `mapClientPointToDocumentPoint` callback converts browser client coordinates
into document-space coordinates. Points outside the document return `null`,
which means the adapter will not start strokes there — only two-finger gestures
(pin/zoom) work on the pasteboard.

## 2. Public API Surface

### Package: `@drawtopia/engine-core`

| Export | Kind | Purpose |
|--------|------|---------|
| `createDrawingEngine` | function | Create the engine instance |
| `documentId(s)` | function | Create typed document ID |
| `pencilPreset` | object | Built-in brush definition |
| `validateBrushDefinition` | function | Validate a brush def before registering |
| `buildDocumentPresentation` | function | Compute document corners/AABB/transform |
| `documentToViewport` | function | Convert doc point → screen via transform |
| `viewportToDocument` | function | Convert screen point → doc via transform |
| `ViewportState` | type | Engine viewport state shape |
| `DocumentPresentation` | type | Return type of `buildDocumentPresentation` |
| `DrawingEngine` | type | Engine interface |

### Package: `@drawtopia/engine-web`

| Export | Kind | Purpose |
|--------|------|---------|
| `createWebInputAdapter` | function | Wire pointer/touch input to engine |
| `fromEngineViewport(vp)` | function | Convert `ViewportState` → `DocumentViewportState` |
| `screenToDocumentPoint(pt, state)` | function | Screen coords → document coords |
| `documentToScreenPoint(pt, state)` | function | Document coords → screen coords |
| `standardPolicy()` | function | Default touch routing |
| `noneRejection()` | function | Skip palm rejection |
| `buildDocumentPresentation` | function | Re-exported from core for convenience |
| `DocumentPresentation` | type | Re-exported from core for convenience |

### Package: `@drawtopia/engine-renderer-webgl`

| Export | Kind | Purpose |
|--------|------|---------|
| `createWebGLRenderer` | function | Create the WebGL2 renderer |

### Internal (do NOT import directly)

The following paths exist but are implementation details:

- `@drawtopia/engine-core/types/*` — internal types, use the barrel exports
- `@drawtopia/engine-core/engine/*` — engine internals, not public API
- `@drawtopia/engine-core/viewport/*` — viewport math is public via barrel
- `@drawtopia/engine-web/normalize/*` — pointer normalization, not public API
- `@drawtopia/engine-web/policy/*` — individual policies, use the factory funcs
- `@drawtopia/engine-web/gestures/*` — gesture handlers, not public API

## 3. Demo-vs-Product Catalog

Files under `apps/demo/src/` fall into three categories:

### Reusable patterns (study these)

| File | What it demonstrates |
|------|---------------------|
| `main.ts` | Full wiring: renderer → engine → doc → layers → brushes → input → overlays |
| `ui/cursor-preview.ts` | Following the pointer with an HTML element |
| `ui/status-bar.ts` | Subscribing to engine events for display |

### Demo-specific chrome (do NOT copy)

| File | Why it's not product code |
|------|--------------------------|
| `ui/brush-toolbar.ts` | App-specific brush switcher UI |
| `ui/brush-settings-panel.ts` | Demo parameter editor |
| `ui/color-palette.ts` | App-specific color picker |
| `ui/eval-panel.ts` | Brush evaluation harness |
| `ui/visual-tests-panel.ts` | Visual regression testing panel |
| `ui/paint-source-qa-panel.ts` | Paint source QA tooling |
| `ui/coloring-page-mode.ts` | Coloring-page-specific mode |
| `ui/coloring-page-region-test.ts` | Region test panel |
| `tuning/` | Engine tuning wizard (dev tool) |
| `brushes/` | Demo brush texture assets and workbench |

### Engine-backed overlays (already refactored)

| File | Engine API used |
|------|----------------|
| `ui/validation-overlay.ts` | `buildDocumentPresentation` + `documentToViewport` |
| `ui/fx-overlay.ts` | `buildDocumentPresentation` + `documentToViewport` |
| `ui/diagnostics-overlay.ts` | Engine diagnostics |
| `ui/cursor-preview.ts` | `fromEngineViewport` + `screenToDocumentPoint` |

## 4. Overlay Synchronization

Any overlay that visualizes document-relative information needs to stay in sync
with the viewport. The pattern:

```ts
function updateOverlay(): void {
  const vp = engine.getViewport()
  const presentation = buildDocumentPresentation(vp)
  // Use presentation.matrix, presentation.corners, or presentation.aabb
  // to position HTML elements or draw on a 2D canvas overlay
  frame.style.transform = `matrix(${presentation.matrix.a}, ...)`
}

const unsubscribe = engine.on('viewport_changed', updateOverlay)
updateOverlay()
```

The `viewport_changed` event fires whenever the camera moves (pan, zoom,
rotate, mirror toggle, fit/restore/actual-size). Always do an initial
`updateOverlay()` call since the event only fires on changes.

For unrotated views, `fromEngineViewport()` + `documentTopLeft` / 
`documentVisualSize` are a simpler convenience. Use `buildDocumentPresentation`
when the view might be rotated or mirrored.

## 5. Export

Export is always document-only and ignores view transforms:

```ts
const result = await engine.exportFlat({ region: { kind: 'document' } })
// result contains an ImageData of only the document area at full resolution
```

`mirrorX` and `rotation` are view-only — they never affect export output.

## 6. Cleaning Up

```ts
adapter.dispose()  // removes DOM listeners
engine.dispose()   // tears down engine + renderer
```

Call these when your host app unmounts the canvas.

## 7. Known Gaps

- **Modules (materials, effects, wet-sim)** — the minimal-host example does not
  demonstrate registering engine modules. See `apps/demo/src/main.ts` for how
  to wire `createMaterialsModule()` and `createWetSimulationModule()`.
- **FX hooks** — bubble spawners and other FX hooks are not shown in the
  minimal example. See `apps/demo/src/ui/fx-overlay.ts` for usage.
- **Rich import/export** — the engine supports document-package import/export
  via `importRich` / `exportRich`. Not shown in the minimal example.
- **Brush textures** — custom brush textures require
  `engine.registerBrushTexture(ref, source)`. The demo does this in `main.ts`.
