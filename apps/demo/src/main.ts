import {
  builtInBrushPresets,
  createDrawingEngine,
  documentId,
  pencilPreset,
} from '@drawtopia/engine-core'
import { createWebGLRenderer } from '@drawtopia/engine-renderer-webgl'
import { createWebInputAdapter, standardPolicy, noneRejection } from '@drawtopia/engine-web'
import { buildNoiseTexture } from './brushes/noise-texture.js'
import { createBrushWorkbench } from './brushes/workbench.js'
import { wireToolbar } from './ui/toolbar.js'
import { wireKeyboard } from './ui/keyboard.js'
import { wireValidationOverlay } from './ui/validation-overlay.js'
import { wireBrushSettingsPanel } from './ui/brush-settings-panel.js'
import { wireFxOverlay } from './ui/fx-overlay.js'
import { wireDiagnosticsOverlay } from './ui/diagnostics-overlay.js'

const canvas = document.querySelector<HTMLCanvasElement>('#stage')
if (!canvas) throw new Error('missing #stage canvas')
const overlay = document.querySelector<HTMLCanvasElement>('#overlay')
if (!overlay) throw new Error('missing #overlay canvas')
const fxOverlay = document.querySelector<HTMLCanvasElement>('#fx-overlay')
if (!fxOverlay) throw new Error('missing #fx-overlay canvas')

const renderer = createWebGLRenderer()
renderer.initialize(canvas)

const engine = createDrawingEngine({
  renderer,
  history: { maxBytes: 64 * 1024 * 1024 },
})

// Built-in presets register the eraser too — the toolbar's "Eraser" button
// switches both toolMode AND active brush to the eraser preset so it has its
// own smoothing/spacing rather than reusing the paint brush's profile.
const workbench = createBrushWorkbench(engine, builtInBrushPresets, pencilPreset.id)

// Texture asset shared by any brush whose `texture.assetRef === 'demo-noise'`.
engine.registerBrushTexture('demo-noise', buildNoiseTexture())

const created = engine.createDocument({
  id: documentId('demo'),
  name: 'Demo',
  size: { width: 1600, height: 1000 },
  background: { r: 1, g: 1, b: 1, a: 1 },
})
if (!created.ok) throw new Error(created.error.message)

const layerRes = engine.addLayer({ kind: 'paint_raster', name: 'Layer 1' })
if (!layerRes.ok) throw new Error(layerRes.error.message)
engine.setActiveLayer(layerRes.value.layerId)

const handles = wireToolbar({ engine, workbench })
wireKeyboard({ engine, canvas })

const settingsPanel = wireBrushSettingsPanel({
  workbench,
  onApplied: () => handles.refreshActiveBrush(),
})
handles.setBrushSettingsOpener(() => settingsPanel.open(handles.getDrawBrushId()))

const validation = wireValidationOverlay({ engine, overlay, stage: canvas })
const smoothingToggle = document.getElementById('toggle-smoothing') as HTMLInputElement | null
const spacingToggle = document.getElementById('toggle-spacing') as HTMLInputElement | null
smoothingToggle?.addEventListener('change', () => {
  validation.setShowSmoothing(!!smoothingToggle.checked)
})
spacingToggle?.addEventListener('change', () => {
  validation.setShowSpacing(!!spacingToggle.checked)
})

const fxOverlayHandles = wireFxOverlay({ engine, overlay: fxOverlay, stage: canvas })
const fxToggle = document.getElementById('toggle-fx') as HTMLInputElement | null
const fxCountLabel = document.getElementById('fx-count-label')
fxToggle?.addEventListener('change', () => {
  fxOverlayHandles.setEnabled(!!fxToggle.checked)
  if (fxCountLabel) fxCountLabel.textContent = fxToggle.checked ? 'fx: bubbles on' : ''
})
// Update bubble-count readout periodically — purely informational.
setInterval(() => {
  if (!fxCountLabel || !fxOverlayHandles.isEnabled()) return
  fxCountLabel.textContent = `fx: bubbles ${fxOverlayHandles.getActiveBubbleCount()}`
}, 250)

const tierLabel = document.getElementById('tier-label')
const refreshTierLabel = (): void => {
  if (!tierLabel) return
  const perf = engine.getPerformanceManager()
  const degraded = perf.isDegraded() ? ' (degraded)' : ''
  tierLabel.textContent = `tier: ${engine.getPerformanceTier()}${degraded}`
}
refreshTierLabel()
engine.getPerformanceManager().subscribe(refreshTierLabel)
engine.getPerformanceManager().subscribeDegradation(refreshTierLabel)

const diagnosticsPanel = document.getElementById('diagnostics-panel')
const diagnosticsToggle = document.getElementById('toggle-diagnostics') as HTMLInputElement | null
const diagnosticsHandles = diagnosticsPanel && diagnosticsToggle
  ? wireDiagnosticsOverlay({
      engine,
      container: diagnosticsPanel,
      toggle: diagnosticsToggle,
    })
  : null

const adapter = createWebInputAdapter({
  canvas,
  engine,
  defaultBrushId: pencilPreset.id,
  touchRouting: standardPolicy(),
  palmRejection: noneRejection(),
  getStrokeColor: () => handles.getColor(),
  getToolMode: () => handles.getTool(),
  getBrushId: () => handles.getBrushId(),
  getActiveLayerId: () => engine.getSnapshot()?.activeLayerId ?? null,
})

// Initial fit
engine.applyCameraIntent({ kind: 'zoom_to_fit' })
engine.requestRender()

window.addEventListener('beforeunload', () => {
  validation.dispose()
  fxOverlayHandles.dispose()
  settingsPanel.dispose()
  diagnosticsHandles?.dispose()
  adapter.dispose()
  engine.dispose()
})
