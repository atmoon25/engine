/**
 * Minimal host example — demonstrates Drawing-Engine integration
 * without any demo-only UI chrome.
 */
import {
  createDrawingEngine,
  documentId,
  pencilPreset,
  validateBrushDefinition,
} from '@drawtopia/engine-core'
import type { DrawingEngine } from '@drawtopia/engine-core'
import { createWebGLRenderer } from '@drawtopia/engine-renderer-webgl'
import {
  createWebInputAdapter,
  standardPolicy,
  noneRejection,
  screenToDocumentPoint,
  fromEngineViewport,
} from '@drawtopia/engine-web'
import { wireDocumentFrameOverlay } from './overlay.js'

const stage = document.getElementById('stage') as HTMLCanvasElement | null
if (!stage) throw new Error('Missing #stage canvas element')

const documentFrame = document.getElementById('document-frame') as HTMLElement | null

// 1. Renderer
const renderer = createWebGLRenderer()
renderer.initialize(stage)
renderer.setPasteboardClear?.(true)

// 2. Engine
const engine = createDrawingEngine({ renderer })

// 3. Viewport
engine.configureViewport({
  boundsMode: 'elastic',
  minScale: 0.05,
  maxScale: 32,
  rotationEnabled: true,
  padding: 96,
})

// 4. Document
const created = engine.createDocument({
  id: documentId('minimal'),
  name: 'Minimal',
  size: { width: 1024, height: 768 },
  background: { r: 1, g: 1, b: 1, a: 1 },
})
if (!created.ok) throw new Error(created.error.message)

// 5. Layer
const layerRes = engine.addLayer({ kind: 'paint_raster', name: 'Layer 1' })
if (!layerRes.ok) throw new Error(layerRes.error.message)
engine.setActiveLayer(layerRes.value.layerId)

// 6. Brush — pencilPreset is a BrushDefinition object, not a factory
const valid = validateBrushDefinition(pencilPreset)
if (!valid.ok) throw new Error(valid.error.message)
engine.registerBrush(pencilPreset)

// 7. Input adapter
const adapter = createWebInputAdapter({
  canvas: stage,
  engine,
  defaultBrushId: pencilPreset.id,
  touchRouting: standardPolicy(),
  palmRejection: noneRejection(),
  getStrokeColor: () => ({ r: 0.2, g: 0.2, b: 0.2, a: 1 }),
  getToolMode: () => 'draw' as const,
  getActiveLayerId: () => engine.getSnapshot()?.activeLayerId ?? null,
  mapClientPointToDocumentPoint: (point) => {
    const rect = stage.getBoundingClientRect()
    const screenX = point.clientX - rect.left
    const screenY = point.clientY - rect.top
    const docVpState = fromEngineViewport(engine.getViewport())
    return screenToDocumentPoint({ x: screenX, y: screenY }, docVpState)
  },
})

// 8. Initial view — defer zoom_to_fit until after the first layout frame so
// the CanvasResizeObserver (wired by createWebInputAdapter via queueMicrotask)
// has pushed the real canvas dimensions into the engine's viewport size.
requestAnimationFrame(() => {
  engine.applyCameraIntent({ kind: 'zoom_to_fit' })
  engine.requestRender()
})

// 9. Overlay
let overlay: { dispose(): void } | null = null
if (documentFrame) {
  overlay = wireDocumentFrameOverlay({ engine, frame: documentFrame })
}

// 10. Cleanup
window.addEventListener('beforeunload', () => {
  overlay?.dispose()
  adapter.dispose()
  engine.dispose()
})
