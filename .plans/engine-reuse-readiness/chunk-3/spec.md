# Chunk 3: Minimal Host-Integration Example

## What to Implement

Create `examples/minimal-host/` with source files that demonstrate how an
external host application consumes the Drawing-Engine packages.

## Files to Create

```
examples/minimal-host/
  index.html           ← HTML with canvas, document-frame overlay, basic CSS
  src/main.ts          ← Engine integration code
  src/overlay.ts       ← Document-frame overlay using buildDocumentPresentation
  package.json         ← Deps on workspace packages + vite
  tsconfig.json        ← TypeScript config with path aliases to packages
  vite.config.ts       ← Vite config with package aliases
```

## Implementation Notes

### main.ts

Demonstrate these steps in order:
1. **Renderer**: createWebGLRenderer + initialize + setPasteboardClear(true)
2. **Engine**: createDrawingEngine
3. **Viewport**: configureViewport with boundsMode, minScale, maxScale
4. **Document**: createDocument (1024x768 white background)
5. **Layer**: addLayer (paint_raster), setActiveLayer
6. **Brush**: validate pencilPreset, useBrushPreset
7. **Input**: createWebInputAdapter with touchRouting, palmRejection,
   mapClientPointToDocumentPoint using fromEngineViewport + screenToDocumentPoint
8. **Initial view**: zoom_to_fit
9. **Overlay**: wireDocumentFrameOverlay

Import from:
- `@drawtopia/engine-core` for createDrawingEngine, documentId, pencilPreset, validateBrushDefinition
- `@drawtopia/engine-renderer-webgl` for createWebGLRenderer
- `@drawtopia/engine-web` for createWebInputAdapter, standardPolicy, noneRejection,
  screenToDocumentPoint, fromEngineViewport, buildDocumentPresentation

### overlay.ts

Use `buildDocumentPresentation` from `@drawtopia/engine-web` to position the
document-frame DOM element on every `viewport_changed` event.

### package.json

Name: @drawtopia/minimal-host-example, private. Scripts: dev, build, typecheck.
Deps: engine-core, engine-renderer-webgl, engine-web (all `workspace:*`).
DevDeps: vite, typescript.

### tsconfig.json

Extend ../../tsconfig.base.json. Include paths aliases to packages.

### vite.config.ts

Set resolve.alias for all three engine packages to src index files.

## Acceptance Criteria

- [ ] All files exist with correct content
- [ ] `pnpm --filter @drawtopia/minimal-host-example run typecheck` passes
- [ ] No import from demo-only packages or files
