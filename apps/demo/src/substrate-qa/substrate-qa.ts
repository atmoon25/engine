import {
  createDrawingEngine,
  createMaterialsModule,
  createWetSimulationModule,
  documentId,
} from '@drawtopia/engine-core'
import { createWebGLRenderer } from '@drawtopia/engine-renderer-webgl'
import { SUBSTRATE_PRESET_IDS } from '@drawtopia/engine-core'

/**
 * Substrate QA — renders all 7 presets side-by-side using a single
 * engine. Each preset is exported via exportFlat sequentially.
 *
 * Usage:
 *   npm run demo
 *   Visit the QA tab to see all presets compared.
 *   Or open apps/demo/substrate-qa.html in a browser.
 */

const CELL_SIZE = 360
const LABEL_HEIGHT = 24
const GAP = 8
const COLS = 4
const PADDING = 12

const canvas = document.getElementById('qa-canvas') as HTMLCanvasElement | null
const statusEl = document.getElementById('qa-status') as HTMLElement | null
if (!canvas) throw new Error('missing #qa-canvas')

const presetNames: Record<string, string> = {
  'substrate-smooth-drawing': 'Smooth Drawing',
  'substrate-sketchbook': 'Sketchbook Paper',
  'substrate-hotpress-watercolor': 'Hot Press WC',
  'substrate-coldpress-watercolor': 'Cold Press WC',
  'substrate-rough-watercolor': 'Rough WC',
  'substrate-fine-canvas': 'Fine Canvas',
  'substrate-illustration-board': 'Illustration Board',
}
const presets = [...SUBSTRATE_PRESET_IDS, 'none'] as const

const ROWS = Math.ceil(presets.length / COLS)
const CANVAS_W = COLS * (CELL_SIZE + GAP) + PADDING - GAP
const CANVAS_H = ROWS * (CELL_SIZE + LABEL_HEIGHT + GAP) + PADDING - GAP
canvas.width = CANVAS_W
canvas.height = CANVAS_H

const renderer = createWebGLRenderer()
renderer.initialize(canvas)
const engine = createDrawingEngine({
  renderer,
  modules: [createMaterialsModule(), createWetSimulationModule({ renderer })],
  deterministicTick: true,
})

engine.configureViewport({
  boundsMode: 'none',
  minScale: 1,
  maxScale: 1,
  padding: 0,
})

const doc = engine.createDocument({
  id: documentId('qa-substrate'),
  name: 'QA',
  size: { width: CELL_SIZE, height: CELL_SIZE },
  background: { r: 1, g: 1, b: 1, a: 1 },
})
if (!doc.ok) throw new Error(doc.error.message)

const baseLayer = engine.addLayer({
  kind: 'material_raster',
  name: 'Layer',
  materialFamily: 'watercolor',
  materialParams: { surfaceId: 'none', surfaceScale: 1, surfaceStrength: 1, surfaceRotation: 0 },
})
if (!baseLayer.ok) throw new Error(baseLayer.error.message)
engine.setActiveLayer(baseLayer.value.layerId)

if (statusEl) statusEl.textContent = 'Rendering...'

const ctx = canvas.getContext('2d')!
ctx.fillStyle = '#1a1a1a'
ctx.fillRect(0, 0, CANVAS_W, CANVAS_H)

const renderPreset = async (preset: string, index: number): Promise<void> => {
  const col = index % COLS
  const row = Math.floor(index / COLS)
  const dx = PADDING + col * (CELL_SIZE + GAP)
  const dy = PADDING + LABEL_HEIGHT + row * (CELL_SIZE + LABEL_HEIGHT + GAP)

  if (preset === 'none') {
    engine.setDocumentSubstrate(null)
  } else {
    const r = engine.setDocumentSubstrate(preset)
    if (!r.ok) console.warn(`[qa] ${preset}: ${r.error.message}`)
  }

  if (statusEl) statusEl.textContent = `${presetNames[preset] ?? preset}...`

  // Present at 100% zoom so the substrate fills the viewport
  renderer.presentScene(
    { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } as const,
    {
      viewportSize: { width: CELL_SIZE, height: CELL_SIZE },
      devicePixelRatio: 1,
      documentBounds: { x: 0, y: 0, width: CELL_SIZE, height: CELL_SIZE },
      canvasOrigin: { x: 0, y: 0 },
    },
  )

  // Wait for present to flush
  await new Promise(r => requestAnimationFrame(r))

  const captured = new ImageData(CELL_SIZE, CELL_SIZE)
  canvas.width = CANVAS_W
  canvas.height = CANVAS_H

  // Capture offscreen: draw into the target area
  const tileCanvas = document.createElement('canvas')
  tileCanvas.width = CELL_SIZE
  tileCanvas.height = CELL_SIZE
  const tileCtx = tileCanvas.getContext('2d')!
  tileCtx.drawImage(canvas, 0, 0, CELL_SIZE, CELL_SIZE, 0, 0, CELL_SIZE, CELL_SIZE)

  // Draw label
  ctx.fillStyle = '#ccc'
  ctx.font = '12px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(presetNames[preset] ?? preset, dx + CELL_SIZE / 2, dy - 6)

  // Render tile
  ctx.drawImage(tileCanvas, dx, dy, CELL_SIZE, CELL_SIZE)
}

const runAll = async (): Promise<void> => {
  for (let i = 0; i < presets.length; i++) {
    await renderPreset(presets[i] as string, i)
  }
  if (statusEl) statusEl.textContent = `Done — ${presets.length} presets`
}

runAll().catch(err => {
  if (statusEl) statusEl.textContent = `Error: ${err.message}`
  console.error(err)
})
