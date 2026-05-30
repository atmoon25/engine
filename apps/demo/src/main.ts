import {
  createDrawingEngine,
  createMaterialsModule,
  createWetSimulationModule,
  documentId,
  buildDocumentPresentation,
  BUILT_IN_SURFACE_PROFILES,
  createBuiltInSurfaceSource,
  crayonSubstrateReviewPreset,
} from '@drawtopia/engine-core'
import { createWebGLRenderer } from '@drawtopia/engine-renderer-webgl'
import { createWebInputAdapter, standardPolicy, noneRejection, fromEngineViewport, screenToDocumentPoint } from '@drawtopia/engine-web'
import { buildNoiseTexture } from './brushes/noise-texture.js'
import { DEFAULT_PAPER_ASSETS } from './brushes/paper-textures.js'
import { createBrushWorkbench } from './brushes/workbench.js'
import { allDemoPresets, defaultDemoBrushId } from './brushes/families.js'
import { wireBrushToolbar } from './ui/brush-toolbar.js'
import { wireBucketTool, type BucketPresetId } from './ui/bucket-tool.js'
import { wireMaskDemo } from './ui/mask-demo.js'
import { wirePaintSourceStrokePanel } from './ui/paint-source-stroke-panel.js'
import { wireKeyboard } from './ui/keyboard.js'
import { wireValidationOverlay } from './ui/validation-overlay.js'
import { DEFAULT_WATERCOLOR_LAYER_PARAMS, wireBrushSettingsPanel } from './ui/brush-settings-panel.js'
import { wireFxOverlay } from './ui/fx-overlay.js'
import { wireDiagnosticsOverlay } from './ui/diagnostics-overlay.js'
import { wireColorPalette } from './ui/color-palette.js'
import { wireCursorPreview } from './ui/cursor-preview.js'
import { wireStatusBar } from './ui/status-bar.js'
import { wireVisualTestsPanel } from './ui/visual-tests-panel.js'
import { wireEvalPanel } from './ui/eval-panel.js'
import { wireColoringPageRegionTestPanel } from './ui/coloring-page-region-test.js'
import { wireColoringPageMode } from './ui/coloring-page-mode.js'
import { wirePaintSourceQAPanel } from './ui/paint-source-qa-panel.js'
import { wireLiveMaterialQAPanel } from './ui/live-material-qa-panel.js'
import { wireSubstrateQAPanel } from './ui/substrate-qa-panel.js'
import { installPaintSourceQAGlobal } from './qa/paint-source-qa-global.js'
import { installLiveMaterialQAGlobal } from './qa/live-material/live-material-global.js'
import { mountEvidenceView } from './qa/live-material/live-material-evidence-view.js'
import { installSubstrateQAGlobal } from './qa/substrate/substrate-global.js'
import { createEngineTuningWizard } from './tuning/EngineTuningWizard.js'
import './ui/coloring-page-region-test.css'
import './ui/paint-source-qa.css'
import './tuning/tuning-wizard.css'

const stage = document.querySelector<HTMLCanvasElement>('#stage')
const overlay = document.querySelector<HTMLCanvasElement>('#overlay')
const fxOverlay = document.querySelector<HTMLCanvasElement>('#fx-overlay')
const cursor = document.querySelector<HTMLElement>('#brush-cursor')
if (!stage) throw new Error('missing #stage canvas')
if (!overlay) throw new Error('missing #overlay canvas')
if (!fxOverlay) throw new Error('missing #fx-overlay canvas')
if (!cursor) throw new Error('missing #brush-cursor element')

const urlParams = new URLSearchParams(window.location.search)
const deterministicTick =
  urlParams.get('deterministic') === '1' || urlParams.get('deterministic') === 'true'
const substrateSurfaceParam = urlParams.get('substrateSurface')
const substrateCaptureMode = typeof substrateSurfaceParam === 'string' && substrateSurfaceParam.length > 0

const renderer = createWebGLRenderer({
  ...(substrateCaptureMode ? { substrateVisuals: true } : {}),
})
renderer.initialize(stage)
renderer.setPasteboardClear?.(true)

const engine = createDrawingEngine({
  renderer,
  history: { maxBytes: 64 * 1024 * 1024 },
  // Wet-sim module needs the renderer reference to drive its per-tick
  // diffusion + evaporation passes from inside the engine's onTick
  // dispatch.
  modules: [createMaterialsModule(), createWetSimulationModule({ renderer })],
  deterministicTick,
})

// Enable document-aware pan constraints + zoom bounds for main Canvas tab
engine.configureViewport({
  boundsMode: 'elastic',
  minScale: 0.05,
  maxScale: 32,
  rotationEnabled: true,
  padding: 96,
})

// All family presets + the eraser are registered up-front so the toolbar can
// switch among them without round-tripping through the engine.
const workbench = createBrushWorkbench(engine, allDemoPresets, defaultDemoBrushId)

// Texture asset shared by any brush whose `texture.assetRef === 'demo-noise'`.
engine.registerBrushTexture('demo-noise', buildNoiseTexture())

// Paper height-map assets for the wet-sim pipeline. Looked up by paperId on
// the watercolor layer's materialParams; the deposit shader samples these as
// REPEAT-wrapped R-channel heights in document space (Phase 3) to modulate
// stamp coverage by paper grain. Paper textures live in their own registry,
// distinct from brush textures, because paper is a property of the surface,
// not of the brush.
for (const { ref, build } of DEFAULT_PAPER_ASSETS) {
  engine.registerPaperTexture(ref, build())
}

// Phase 7: Register built-in substrate surfaces for crayon + future brushes.
// These are always available so the surface selector can list them.
for (const profile of BUILT_IN_SURFACE_PROFILES) {
  const source = createBuiltInSurfaceSource(profile.id, 256, 256)
  engine.registerSurface(profile.id, source)
}

const created = engine.createDocument({
  id: documentId('demo'),
  name: 'Demo',
  size: { width: 1024, height: 768 },
  background: { r: 1, g: 1, b: 1, a: 1 },
})
if (!created.ok) throw new Error(created.error.message)

// The default layer is a watercolor material_raster so every brush family
// "just works" without layer-switching. Watercolor brushes trigger the K-M
// wet pipeline (pigment mixing, later phases add diffusion/drying); all
// other brushes (pencil, marker, acrylic, eraser) render classic stamps
// straight into the layer RGBA8 — stroke-ops branches on brush AND layer
// family together, so a pencil on a watercolor layer behaves like a pencil.
const layerRes = engine.addLayer({
  kind: 'material_raster',
  name: 'Layer 1',
  materialFamily: 'watercolor',
  materialParams: {
    ...DEFAULT_WATERCOLOR_LAYER_PARAMS,
    surfaceId: 'cold-press-paper',
    surfaceScale: 1,
    surfaceStrength: 1,
    surfaceRotation: 0,
  },
})
if (!layerRes.ok) throw new Error(layerRes.error.message)
engine.setActiveLayer(layerRes.value.layerId)
// Track active layer id for surface selector
let currentLayerId = layerRes.value.layerId

// Substrate capture mode: register the requested surface and set it active
if (substrateCaptureMode) {
  const profile = BUILT_IN_SURFACE_PROFILES.find(p => p.id === substrateSurfaceParam)
  if (profile) {
    const source = createBuiltInSurfaceSource(profile.id, 2048, 2048)
    const regResult = engine.registerSurface(profile.id, source)
    if (regResult.ok) {
      const tints: Record<string, { readonly r: number; readonly g: number; readonly b: number; readonly a: number }> = {
        'smooth-paper': { r: 0.97, g: 0.96, b: 0.92, a: 1 },
        'cold-press-paper': { r: 0.94, g: 0.90, b: 0.83, a: 1 },
        'fine-canvas': { r: 0.91, g: 0.88, b: 0.82, a: 1 },
      }
      const tint = tints[profile.id] ?? { r: 0.94, g: 0.90, b: 0.83, a: 1 }
      renderer.setActiveSubstrate?.(profile.id, tint)
    }
  }
}

// Register the substrate review preset so the demo toolbar can select it.
// This preset has no internal texture noise — substrate effects are visible.
engine.registerBrush(crayonSubstrateReviewPreset)

const palette = wireColorPalette()

// Phase 7: Substrate surface tints for renderer underlay.
// Maps surface profile id to a warm paper tint for visual confirmation.
const SURFACE_TINTS: Record<string, { readonly r: number; readonly g: number; readonly b: number; readonly a: number }> = {
  'smooth-paper': { r: 0.97, g: 0.96, b: 0.92, a: 1 },
  'cold-press-paper': { r: 0.94, g: 0.90, b: 0.83, a: 1 },
  'fine-canvas': { r: 0.91, g: 0.88, b: 0.82, a: 1 },
}

// Phase 7: Surface selector — sets the active layer's surfaceId.
const surfaceSelect = document.getElementById('surface-select') as HTMLSelectElement | null
const surfaceStatus = document.getElementById('surface-status') as HTMLElement | null
const reviewToggle = document.getElementById('substrate-review-toggle') as HTMLInputElement | null
const reviewStrength = document.getElementById('substrate-review-strength') as HTMLInputElement | null
const reviewStrengthVal = document.getElementById('substrate-review-strength-val') as HTMLElement | null

const updateSurfaceStatus = () => {
  if (!surfaceStatus) return
  const snapshot = engine.getSnapshot()
  const activeLayer = snapshot.layers.find(l => l.id === currentLayerId)
  const mp = activeLayer?.kind === 'material_raster' && activeLayer.materialParams
    ? activeLayer.materialParams as Readonly<Record<string, unknown>>
    : null
  if (!mp || mp.surfaceId === 'none' || mp.surfaceId === undefined) {
    surfaceStatus.textContent = 'Surface: none (flat)'
  } else {
    const name = BUILT_IN_SURFACE_PROFILES.find(p => p.id === mp.surfaceId)?.name ?? String(mp.surfaceId)
    const strength = typeof mp.surfaceStrength === 'number' ? mp.surfaceStrength : 1
    const mode = reviewToggle?.checked ? ' [Review mode]' : ''
    surfaceStatus.textContent = `Surface: ${name} (s=${strength.toFixed(1)})${mode}`
  }
}

/// Set the active surface: update layer params, renderer tint, and status text.
const applySurface = (val: string, strength: number) => {
  const snapshot = engine.getSnapshot()
  const activeLayer = snapshot.layers.find(l => l.id === currentLayerId)
  const existing = (activeLayer?.kind === 'material_raster' && activeLayer.materialParams)
    ? { ...activeLayer.materialParams as Readonly<Record<string, unknown>> }
    : {}
  if (val === 'none') {
    engine.setLayerMaterialParams(currentLayerId, { ...existing, surfaceId: 'none', surfaceStrength: strength })
    renderer.setActiveSubstrate?.(null, { r: 1, g: 1, b: 1, a: 1 })
  } else {
    engine.setLayerMaterialParams(currentLayerId, {
      ...existing,
      surfaceId: val,
      surfaceScale: 1,
      surfaceStrength: strength,
      surfaceRotation: 0,
    })
    const tint = SURFACE_TINTS[val] ?? { r: 0.94, g: 0.90, b: 0.83, a: 1 }
    renderer.setActiveSubstrate?.(val, tint)
  }
  updateSurfaceStatus()
}

if (surfaceSelect) {
  const noneOpt = document.createElement('option')
  noneOpt.value = 'none'
  noneOpt.textContent = 'None (flat)'
  surfaceSelect.appendChild(noneOpt)
  for (const profile of BUILT_IN_SURFACE_PROFILES) {
    const opt = document.createElement('option')
    opt.value = profile.id
    opt.textContent = profile.name
    surfaceSelect.appendChild(opt)
  }
  surfaceSelect.value = 'cold-press-paper'

  surfaceSelect.addEventListener('change', () => {
    const st = reviewToggle?.checked && reviewStrength
      ? parseFloat(reviewStrength.value)
      : 1
    applySurface(surfaceSelect.value, st)
  })
}

// Review mode toggle: amplify substrate strength for visible comparison.
if (reviewToggle) {
  reviewToggle.addEventListener('change', () => {
    const st = reviewToggle.checked && reviewStrength
      ? parseFloat(reviewStrength.value)
      : 1
    applySurface(surfaceSelect?.value ?? 'none', st)
    updateSurfaceStatus()
  })
}

// Review strength slider: 1–10, default 5 for exaggerated effect.
if (reviewStrength && reviewStrengthVal) {
  reviewStrengthVal.textContent = reviewStrength.value
  reviewStrength.addEventListener('input', () => {
    reviewStrengthVal.textContent = reviewStrength.value
    if (reviewToggle?.checked) {
      applySurface(surfaceSelect?.value ?? 'none', parseFloat(reviewStrength.value))
    }
  })
}

// Initial status display
updateSurfaceStatus()

const toolbar = wireBrushToolbar({ engine, workbench })

// Bucket tool — the fill itself is an engine primitive (`engine.fillAtPoint`);
// this wiring just toggles a tool mode and intercepts canvas pointerdown.
const bucketBtn = document.getElementById('btn-tool-bucket') as HTMLButtonElement | null
const bucketPresetSelect = document.getElementById('bucket-preset') as HTMLSelectElement | null
const drawBtn = document.getElementById('btn-tool-draw') as HTMLButtonElement | null
const eraseBtn = document.getElementById('btn-tool-erase') as HTMLButtonElement | null
// Mask demo — registers a centered rectangle mask asset and feeds it into
// the stroke + fill pipelines whenever the toggle is on. Demonstrates the
// engine-native raster constraint system without coloring-book UI.
const maskBtn = document.getElementById('btn-tool-mask') as HTMLButtonElement | null
const maskDemo = wireMaskDemo({ engine, stage, toggle: maskBtn })

// Coloring-page mode — when active, every stroke/fill is clipped to
// the expanded mask of the region under the press point. The mode's
// pointerdown CAPTURE listener resolves the region and updates a
// cached constraint that the existing tool wiring picks up via
// `getConstraint`.
const cpLoadBtn = document.getElementById('btn-cp-load') as HTMLButtonElement | null
const cpSampleModeBtn = document.getElementById('btn-cp-sample') as HTMLButtonElement | null
const cpExitBtn = document.getElementById('btn-cp-exit') as HTMLButtonElement | null
const cpModeFile = document.getElementById('cp-mode-file-input') as HTMLInputElement | null
const cpModeStatus = document.getElementById('cp-mode-status') as HTMLElement | null
// Region brush lock — when checked, the next pointerdown picks the
// region under the press point and clips strokes (PaintSource or
// solid) to that region's expanded mask. When unchecked, strokes
// paint freely on the paint_raster layer with the line-art overlay
// still on top, so users can scribble across the whole page.
const cpRegionLockToggle = document.getElementById('cp-region-lock-toggle') as HTMLInputElement | null
const coloringPageMode = (cpLoadBtn && cpSampleModeBtn && cpExitBtn && cpModeFile)
  ? wireColoringPageMode({
      engine, stage,
      loadButton: cpLoadBtn,
      sampleButton: cpSampleModeBtn,
      exitButton: cpExitBtn,
      fileInput: cpModeFile,
      statusEl: cpModeStatus,
      // Default true when the toggle isn't present in the DOM so any
      // host that strips this row keeps the original constrained
      // behavior.
      isRegionLockEnabled: () => cpRegionLockToggle ? !!cpRegionLockToggle.checked : true,
    })
  : null

// Toggling the region-lock checkbox doesn't itself fire a pointerdown,
// so the cached status text in `cp-mode-status` would otherwise stay
// frozen on whatever the previous press left there. Reflect the
// current lock state immediately so users get feedback without
// pressing first.
cpRegionLockToggle?.addEventListener('change', () => {
  if (!coloringPageMode || !coloringPageMode.isActive()) return
  if (cpModeStatus) {
    // The toggle is brush-specific. Bucket / fill tools always honor
    // the region constraint while a coloring page is loaded; only
    // strokes are released when the lock is off.
    cpModeStatus.textContent = cpRegionLockToggle.checked
      ? 'Region brush lock on — tap a region to select it'
      : 'Brush lock off — strokes paint freely (fills still region-locked)'
  }
})

/**
 * Resolve the constraint for non-stroke tools (bucket / fill / mask
 * demo). Coloring-page mode wins when active — its press-point-aware
 * region constraint applies to fills regardless of the brush-lock
 * toggle, because the toggle is brush-specific. Without this, a
 * bucket tap with the toggle off would flood the whole page (the
 * line art is an overlay canvas, not paint pixels).
 */
const resolveConstraint = () => {
  const cp = coloringPageMode?.getConstraint()
  if (cp !== undefined) return cp
  return maskDemo.getConstraint()
}

/**
 * Resolve the constraint for stroke begins. Honours the coloring-
 * page brush-lock toggle: when the toggle is off,
 * `getStrokeConstraint` returns undefined so strokes paint freely
 * on the paint layer with the line-art overlay still on top. Falls
 * back to the mask-demo toggle when coloring-page mode is off.
 */
const resolveStrokeConstraint = () => {
  const cp = coloringPageMode?.getStrokeConstraint()
  if (cp !== undefined) return cp
  return maskDemo.getConstraint()
}

const bucket = wireBucketTool({
  engine, stage,
  getColor: () => palette.getColor(),
  getConstraint: () => resolveConstraint(),
  ...(bucketPresetSelect
    ? { initialPresetId: bucketPresetSelect.value as BucketPresetId }
    : {}),
  onFillResolved: info => {
    if (!info.ok && info.reason) {
      // Surface failure messages quietly — `blocked` during a stroke or
      // `budget_exceeded` on huge fills are the realistic cases.
      console.warn(`[bucket:${info.presetId}] ${info.reason}`)
    } else if (info.ok && info.reason) {
      // Skipped reason on a successful no-op (e.g. replacement_matches_target).
      console.log(`[bucket:${info.presetId}] ${info.reason}`)
    }
  },
})
bucketPresetSelect?.addEventListener('change', () => {
  bucket.setPresetId(bucketPresetSelect.value as BucketPresetId)
})
const setBucketActive = (next: boolean): void => {
  bucket.setActive(next)
  bucketBtn?.classList.toggle('active', next)
  if (next) {
    drawBtn?.classList.remove('active')
    eraseBtn?.classList.remove('active')
  }
}
bucketBtn?.addEventListener('click', () => setBucketActive(!bucket.isActive()))
// Selecting Draw or Erase exits bucket mode so the next pointerdown produces
// a stroke.
drawBtn?.addEventListener('click', () => setBucketActive(false))
eraseBtn?.addEventListener('click', () => setBucketActive(false))

const cursorPreview = wireCursorPreview({ engine, stage, cursor })
cursorPreview.setBrush(workbench.get(toolbar.getBrushId()))

const statusBar = wireStatusBar({ engine })
statusBar.setBrushName(workbench.get(toolbar.getBrushId()).name)

// History availability — the public API doesn't expose canUndo/canRedo, so we
// optimistically enable on any history_changed event and clear the relevant
// flag when an undo/redo call returns invalid_state.
let canUndo = false
let canRedo = false
const refreshHistoryUI = (): void => {
  toolbar.setHistoryAvailability(canUndo, canRedo)
}
const handleUndo = (): void => {
  if (!canUndo) return
  const r = engine.undo()
  if (!r.ok) canUndo = false
  else canRedo = true
  refreshHistoryUI()
}
const handleRedo = (): void => {
  if (!canRedo) return
  const r = engine.redo()
  if (!r.ok) canRedo = false
  else canUndo = true
  refreshHistoryUI()
}
const historyOff = engine.on('history_changed', () => {
  // Any commit (stroke finalize, transaction, undo, redo) bumps the history
  // counter. Without a peek API, we conservatively re-enable undo on every
  // change; redo stays whatever it was last set to, since stroke commits
  // would have cleared it but our handlers above already track that.
  canUndo = true
  refreshHistoryUI()
})
toolbar.setUndoHandler(handleUndo)
toolbar.setRedoHandler(handleRedo)
wireKeyboard({ engine, canvas: stage, onUndo: handleUndo, onRedo: handleRedo })

// Brush change → cursor preview + status bar.
toolbar.onBrushChanged(def => {
  cursorPreview.setBrush(def)
  statusBar.setBrushName(def.name)
})

// Color change → cursor preview color (CSS rgba).
const refreshCursorColor = (): void => {
  const c = palette.getColor()
  const rgb = (v: number) => Math.round(v * 255)
  cursorPreview.setColor(`rgba(${rgb(c.r)}, ${rgb(c.g)}, ${rgb(c.b)}, 0.8)`)
}
refreshCursorColor()
palette.onChange(refreshCursorColor)

// Brush settings panel — opens for the active *draw* brush.
const settingsPanel = wireBrushSettingsPanel({
  engine,
  workbench,
  onApplied: () => {
    toolbar.refreshActiveBrush()
    cursorPreview.setBrush(workbench.get(toolbar.getBrushId()))
    statusBar.setBrushName(workbench.get(toolbar.getBrushId()).name)
  },
  onAssetUpload: ({ ref, kind, source }) => {
    // Route user PNG uploads to the host engine so the real canvas can see
    // the asset. The panel's isolated preview engine is handled inside the
    // panel itself — it registers on its own previewEngine too.
    const result = engine.registerBrushAsset({ ref, kind, source })
    if (!result.ok) {
      console.error(`[asset-upload] ${ref}: ${result.error.message}`)
    }
  },
})
toolbar.setBrushSettingsOpener(() => settingsPanel.open(toolbar.getDrawBrushId()))

// Validation overlays (smoothing dots / spacing rings).
const validation = wireValidationOverlay({ engine, overlay, stage })
const smoothingToggle = document.getElementById('toggle-smoothing') as HTMLInputElement | null
const spacingToggle = document.getElementById('toggle-spacing') as HTMLInputElement | null
smoothingToggle?.addEventListener('change', () => {
  validation.setShowSmoothing(!!smoothingToggle.checked)
})
spacingToggle?.addEventListener('change', () => {
  validation.setShowSpacing(!!spacingToggle.checked)
})

// FX overlay (bubbles).
const fxHandles = wireFxOverlay({ engine, overlay: fxOverlay, stage })
const fxToggle = document.getElementById('toggle-fx') as HTMLInputElement | null
fxToggle?.addEventListener('change', () => {
  const on = !!fxToggle.checked
  fxHandles.setEnabled(on)
  statusBar.setBubblesVisible(on)
})
const fxPoll = setInterval(() => {
  if (!fxHandles.isEnabled()) return
  statusBar.setBubbleCount(fxHandles.getActiveBubbleCount())
}, 250)

// Diagnostics overlay + status bar wiring.
const diagnosticsPanel = document.getElementById('diagnostics-panel') as HTMLElement | null
const diagnosticsToggle = document.getElementById('toggle-diagnostics') as HTMLInputElement | null
const diagnosticsHandles = diagnosticsPanel && diagnosticsToggle
  ? wireDiagnosticsOverlay({ engine, container: diagnosticsPanel, toggle: diagnosticsToggle })
  : null
diagnosticsToggle?.addEventListener('change', () => {
  statusBar.setDiagnosticsEnabled(!!diagnosticsToggle.checked)
})

// Auto-tier toggle — when off, the perf manager stops downgrading on
// slow frames and stops stripping textures/jitter from declared brushes
// mid-session. Default OFF: a stylus stroke that hitches one frame
// shouldn't silently turn the user's grain brush into a flat round
// brush. Persisted in localStorage so the choice sticks across reloads.
const AUTO_TIER_KEY = 'drawtopia.autoTier'
const autoTierToggle = document.getElementById('toggle-auto-tier') as HTMLInputElement | null
if (autoTierToggle) {
  const stored = localStorage.getItem(AUTO_TIER_KEY)
  // Default: false (auto-tier OFF, brush behavior locked).
  const initial = stored === '1'
  autoTierToggle.checked = initial
  engine.getPerformanceManager().setAutoTier(initial)
  autoTierToggle.addEventListener('change', () => {
    const enabled = autoTierToggle.checked
    engine.getPerformanceManager().setAutoTier(enabled)
    localStorage.setItem(AUTO_TIER_KEY, enabled ? '1' : '0')
  })
}

// Visual tests tab — isolated engine on its own canvas renders a grid of
// variant strokes so every brush property can be eyeballed at once.
const vtCanvas = document.getElementById('visual-tests-canvas') as HTMLCanvasElement | null
const vtLabels = document.getElementById('visual-tests-labels') as HTMLElement | null
const vtBaseSelect = document.getElementById('vt-base-preset') as HTMLSelectElement | null
const vtReplay = document.getElementById('vt-replay') as HTMLButtonElement | null
const vtStatus = document.getElementById('vt-status') as HTMLElement | null
if (!vtCanvas || !vtLabels || !vtBaseSelect || !vtReplay || !vtStatus) {
  throw new Error('visual-tests: missing DOM elements')
}
const visualTests = wireVisualTestsPanel({
  workbench,
  canvas: vtCanvas,
  labels: vtLabels,
  basePresetSelect: vtBaseSelect,
  replayButton: vtReplay,
  statusEl: vtStatus,
})

// Brush Eval tab — isolated runtime that drives the intent registry + metrics
// + check pipeline. Also exposes window.__BRUSH_EVAL__ for the CLI.
const evalCanvas = document.getElementById('eval-canvas') as HTMLCanvasElement | null
const evalBasePreset = document.getElementById('eval-base-preset') as HTMLSelectElement | null
const evalFamily = document.getElementById('eval-family') as HTMLSelectElement | null
const evalFast = document.getElementById('eval-fast') as HTMLInputElement | null
const evalList = document.getElementById('eval-scenario-list') as HTMLElement | null
const evalIntent = document.getElementById('eval-intent') as HTMLElement | null
const evalSweep = document.getElementById('eval-sweep') as HTMLElement | null
const evalVerdict = document.getElementById('eval-verdict') as HTMLElement | null
const evalMetrics = document.getElementById('eval-metrics') as HTMLElement | null
const evalChecks = document.getElementById('eval-checks') as HTMLElement | null
const evalVisualReview = document.getElementById('eval-visual-review') as HTMLElement | null
const evalRun = document.getElementById('eval-run') as HTMLButtonElement | null
const evalRunAll = document.getElementById('eval-run-all') as HTMLButtonElement | null
const evalDownload = document.getElementById('eval-download') as HTMLButtonElement | null
const evalCopyJson = document.getElementById('eval-copy-json') as HTMLButtonElement | null
const evalStatus = document.getElementById('eval-status') as HTMLElement | null
if (
  !evalCanvas || !evalBasePreset || !evalFamily || !evalFast || !evalList
  || !evalIntent || !evalSweep || !evalVerdict || !evalMetrics || !evalChecks
  || !evalVisualReview || !evalRun || !evalRunAll || !evalDownload
  || !evalCopyJson || !evalStatus
) {
  throw new Error('eval: missing DOM elements')
}
const evalPanel = wireEvalPanel({
  workbench,
  canvas: evalCanvas,
  basePresetSelect: evalBasePreset,
  familySelect: evalFamily,
  fastToggle: evalFast,
  scenarioList: evalList,
  intentEl: evalIntent,
  sweepEl: evalSweep,
  verdictEl: evalVerdict,
  metricsEl: evalMetrics,
  checksEl: evalChecks,
  visualReviewEl: evalVisualReview,
  runButton: evalRun,
  runAllButton: evalRunAll,
  downloadButton: evalDownload,
  copyJsonButton: evalCopyJson,
  statusEl: evalStatus,
})

// Coloring Page Region Test panel — isolated demo engine on its own
// stage. Wires the engine-native region-map + raster-mask primitives
// to a tap/brush UI for validating the "no white halo" behavior.
const cpStage = document.getElementById('coloring-page-stage') as HTMLCanvasElement | null
const cpLineArt = document.getElementById('coloring-page-line-art') as HTMLCanvasElement | null
const cpDebug = document.getElementById('coloring-page-debug') as HTMLCanvasElement | null
const cpFile = document.getElementById('cp-file') as HTMLInputElement | null
const cpSampleBtn = document.getElementById('cp-load-sample') as HTMLButtonElement | null
const cpGenerateBtn = document.getElementById('cp-generate') as HTMLButtonElement | null
const cpClearBtn = document.getElementById('cp-clear') as HTMLButtonElement | null
const cpMode = document.getElementById('cp-mode') as HTMLSelectElement | null
const cpFillMode = document.getElementById('cp-fill-mode') as HTMLSelectElement | null
const cpColor = document.getElementById('cp-color') as HTMLInputElement | null
const cpColorB = document.getElementById('cp-color-b') as HTMLInputElement | null
const cpFillStyle = document.getElementById('cp-fill-style') as HTMLSelectElement | null
const cpGradientDirection = document.getElementById('cp-gradient-direction') as HTMLSelectElement | null
const cpGradientScope = document.getElementById('cp-gradient-scope') as HTMLSelectElement | null
const cpPatternSize = document.getElementById('cp-pattern-size') as HTMLInputElement | null
const cpPatternSpacing = document.getElementById('cp-pattern-spacing') as HTMLInputElement | null
const cpPatternAngle = document.getElementById('cp-pattern-angle') as HTMLInputElement | null
const cpPatternOpacity = document.getElementById('cp-pattern-opacity') as HTMLInputElement | null
const cpPatternImage = document.getElementById('cp-pattern-image') as HTMLInputElement | null
const cpPatternImageStatus = document.getElementById('cp-pattern-image-status') as HTMLElement | null
const cpAlpha = document.getElementById('cp-alpha') as HTMLInputElement | null
const cpDark = document.getElementById('cp-dark') as HTMLInputElement | null
const cpDilation = document.getElementById('cp-dilation') as HTMLInputElement | null
const cpNearest = document.getElementById('cp-nearest') as HTMLInputElement | null
const cpStats = document.getElementById('cp-stats') as HTMLElement | null
const cpStatus = document.getElementById('cp-status') as HTMLElement | null
const cpDebugRegionMap = document.getElementById('cp-debug-region-map') as HTMLInputElement | null
const cpDebugSelectedMask = document.getElementById('cp-debug-selected-mask') as HTMLInputElement | null
const cpDebugExpandedMask = document.getElementById('cp-debug-expanded-mask') as HTMLInputElement | null
const cpDebugLineArt = document.getElementById('cp-debug-line-art') as HTMLInputElement | null
const cpCleanupMerge = document.getElementById('cp-cleanup-merge') as HTMLInputElement | null
const cpCleanupHighlightTiny = document.getElementById('cp-cleanup-highlight-tiny') as HTMLInputElement | null
const cpCleanupMinPixels = document.getElementById('cp-cleanup-min-pixels') as HTMLInputElement | null
const cpCleanupMergeRadius = document.getElementById('cp-cleanup-merge-radius') as HTMLInputElement | null
const cpCleanupMaxAutoMerge = document.getElementById('cp-cleanup-max-auto-merge') as HTMLInputElement | null
const cpCleanupApply = document.getElementById('cp-cleanup-apply') as HTMLButtonElement | null
const cpCleanupReset = document.getElementById('cp-cleanup-reset') as HTMLButtonElement | null
if (
  !cpStage || !cpLineArt || !cpDebug || !cpFile || !cpSampleBtn || !cpGenerateBtn
  || !cpClearBtn || !cpMode || !cpFillMode || !cpColor || !cpColorB
  || !cpFillStyle || !cpGradientDirection || !cpGradientScope
  || !cpPatternSize || !cpPatternSpacing || !cpPatternAngle
  || !cpPatternOpacity || !cpPatternImage || !cpPatternImageStatus
  || !cpAlpha || !cpDark || !cpDilation
  || !cpNearest || !cpStats || !cpStatus || !cpDebugRegionMap
  || !cpDebugSelectedMask || !cpDebugExpandedMask || !cpDebugLineArt
  || !cpCleanupMerge || !cpCleanupHighlightTiny || !cpCleanupMinPixels
  || !cpCleanupMergeRadius || !cpCleanupMaxAutoMerge
  || !cpCleanupApply || !cpCleanupReset
) {
  throw new Error('coloring-page: missing DOM elements')
}
const coloringPagePanel = wireColoringPageRegionTestPanel({
  stage: cpStage,
  lineArtOverlay: cpLineArt,
  debugOverlay: cpDebug,
  fileInput: cpFile,
  sampleButton: cpSampleBtn,
  generateButton: cpGenerateBtn,
  clearButton: cpClearBtn,
  modeSelect: cpMode,
  fillModeSelect: cpFillMode,
  colorPicker: cpColor,
  colorBPicker: cpColorB,
  fillStyleSelect: cpFillStyle,
  gradientDirectionSelect: cpGradientDirection,
  gradientScopeSelect: cpGradientScope,
  patternSizeInput: cpPatternSize,
  patternSpacingInput: cpPatternSpacing,
  patternAngleInput: cpPatternAngle,
  patternOpacityInput: cpPatternOpacity,
  patternImageInput: cpPatternImage,
  patternImageStatusEl: cpPatternImageStatus,
  alphaInput: cpAlpha,
  darkInput: cpDark,
  dilationInput: cpDilation,
  nearestInput: cpNearest,
  statsEl: cpStats,
  statusEl: cpStatus,
  debugRegionMapToggle: cpDebugRegionMap,
  debugSelectedMaskToggle: cpDebugSelectedMask,
  debugExpandedMaskToggle: cpDebugExpandedMask,
  debugLineArtToggle: cpDebugLineArt,
  cleanupMergeToggle: cpCleanupMerge,
  cleanupHighlightTinyToggle: cpCleanupHighlightTiny,
  cleanupMinPixelsInput: cpCleanupMinPixels,
  cleanupMergeRadiusInput: cpCleanupMergeRadius,
  cleanupMaxAutoMergeInput: cpCleanupMaxAutoMerge,
  cleanupApplyButton: cpCleanupApply,
  cleanupResetButton: cpCleanupReset,
})

// Tab switching — toggles the body class; the tests panel lazily renders the
// first time it's opened (cheap no-op on subsequent opens if unchanged).
// PaintSource QA panel — isolated harness on its own (mock) renderer.
// All scenarios run in-memory; the panel just orchestrates and renders.
const psQaList = document.getElementById('ps-qa-scenario-list') as HTMLElement | null
const psQaDetail = document.getElementById('ps-qa-detail') as HTMLElement | null
const psQaSummary = document.getElementById('ps-qa-summary') as HTMLElement | null
const psQaStatus = document.getElementById('ps-qa-status') as HTMLElement | null
const psQaRunOne = document.getElementById('ps-qa-run-one') as HTMLButtonElement | null
const psQaRunAll = document.getElementById('ps-qa-run-all') as HTMLButtonElement | null
const psQaCopyJson = document.getElementById('ps-qa-copy-json') as HTMLButtonElement | null
const psQaTextureLib = document.getElementById('ps-qa-texture-library') as HTMLButtonElement | null
const paintSourceQAPanel = (
  psQaList && psQaDetail && psQaSummary && psQaStatus
  && psQaRunOne && psQaRunAll && psQaCopyJson
)
  ? wirePaintSourceQAPanel({
      scenarioList: psQaList,
      detailEl: psQaDetail,
      summaryEl: psQaSummary,
      statusEl: psQaStatus,
      runAllButton: psQaRunAll,
      runOneButton: psQaRunOne,
      copyJsonButton: psQaCopyJson,
      ...(psQaTextureLib ? { textureLibraryButton: psQaTextureLib } : {}),
    })
  : null
// Always install the browser global, even if the panel DOM elements
// were stripped — Codex / Playwright drives the harness through this
// surface independently of the visible UI.
installPaintSourceQAGlobal()

const lmQaList = document.getElementById('lm-qa-scenario-list') as HTMLElement | null
const lmQaDetail = document.getElementById('lm-qa-detail') as HTMLElement | null
const lmQaStatus = document.getElementById('lm-qa-status') as HTMLElement | null
const lmQaMaterialFilter = document.getElementById('lm-qa-material-filter') as HTMLSelectElement | null
const lmQaStageFilter = document.getElementById('lm-qa-stage-filter') as HTMLSelectElement | null
const lmQaRunOne = document.getElementById('lm-qa-run-one') as HTMLButtonElement | null
const lmQaRunAll = document.getElementById('lm-qa-run-all') as HTMLButtonElement | null
const lmQaCopyJson = document.getElementById('lm-qa-copy-json') as HTMLButtonElement | null
const liveMaterialQAPanel = (
  lmQaList && lmQaDetail && lmQaStatus && lmQaMaterialFilter && lmQaStageFilter
  && lmQaRunOne && lmQaRunAll && lmQaCopyJson
)
  ? wireLiveMaterialQAPanel({
      scenarioList: lmQaList,
      detailEl: lmQaDetail,
      statusEl: lmQaStatus,
      materialFilter: lmQaMaterialFilter,
      stageFilter: lmQaStageFilter,
      runOneButton: lmQaRunOne,
      runAllButton: lmQaRunAll,
      copyJsonButton: lmQaCopyJson,
    })
  : null
installLiveMaterialQAGlobal()
installSubstrateQAGlobal()

const substrateQaList = document.getElementById('substrate-qa-scenario-list') as HTMLElement | null
const substrateQaDetail = document.getElementById('substrate-qa-detail') as HTMLElement | null
const substrateQaStatus = document.getElementById('substrate-qa-status') as HTMLElement | null
const substrateQaRunAll = document.getElementById('substrate-qa-run-all') as HTMLButtonElement | null
const substrateQaRunOne = document.getElementById('substrate-qa-run-one') as HTMLButtonElement | null
const substrateQaCopyJson = document.getElementById('substrate-qa-copy-json') as HTMLButtonElement | null
const substrateQAPanel = (
  substrateQaList && substrateQaDetail && substrateQaStatus
  && substrateQaRunAll && substrateQaRunOne && substrateQaCopyJson
)
  ? wireSubstrateQAPanel({
      scenarioList: substrateQaList,
      detailEl: substrateQaDetail,
      statusEl: substrateQaStatus,
      runAllButton: substrateQaRunAll,
      runOneButton: substrateQaRunOne,
      copyJsonButton: substrateQaCopyJson,
    })
  : null

let testsRenderedOnce = false
let evalRenderedOnce = false
let coloringPageRenderedOnce = false
let paintSourceQARenderedOnce = false
let liveMaterialQARenderedOnce = false
let substrateQARenderedOnce = false
let tuningWizardMounted = false
const tabCanvas = document.getElementById('tab-canvas') as HTMLButtonElement | null
const tabTests = document.getElementById('tab-tests') as HTMLButtonElement | null
const tabEval = document.getElementById('tab-eval') as HTMLButtonElement | null
const tabColoringPage = document.getElementById('tab-coloring-page') as HTMLButtonElement | null
const tabPaintSourceQA = document.getElementById('tab-paint-source-qa') as HTMLButtonElement | null
const tabLiveMaterialQA = document.getElementById('tab-live-material-qa') as HTMLButtonElement | null
const tabSubstrateQA = document.getElementById('tab-substrate-qa') as HTMLButtonElement | null
const tabTuningWizard = document.getElementById('tab-tuning-wizard') as HTMLButtonElement | null
const tuningWizardRoot = document.getElementById('tuning-wizard-root') as HTMLElement | null

// Wizard is created lazily on first tab open so its localStorage
// load and DOM build don't run until the user actually opens it.
let tuningWizardHandle: ReturnType<typeof createEngineTuningWizard> | null = null
const ensureTuningWizard = (): void => {
  if (tuningWizardMounted || !tuningWizardRoot) return
  tuningWizardMounted = true
  tuningWizardHandle = createEngineTuningWizard({ root: tuningWizardRoot })
}

const setView = (
  view: 'canvas' | 'tests' | 'eval' | 'coloring-page' | 'paint-source-qa' | 'live-material-qa' | 'tuning-wizard' | 'substrate-qa',
): void => {
  document.body.classList.toggle('view-canvas', view === 'canvas')
  document.body.classList.toggle('view-tests', view === 'tests')
  document.body.classList.toggle('view-eval', view === 'eval')
  document.body.classList.toggle('view-coloring-page', view === 'coloring-page')
  document.body.classList.toggle('view-paint-source-qa', view === 'paint-source-qa')
  document.body.classList.toggle('view-live-material-qa', view === 'live-material-qa')
  document.body.classList.toggle('view-tuning-wizard', view === 'tuning-wizard')
  document.body.classList.toggle('view-substrate-qa', view === 'substrate-qa')
  tabCanvas?.setAttribute('aria-selected', view === 'canvas' ? 'true' : 'false')
  tabTests?.setAttribute('aria-selected', view === 'tests' ? 'true' : 'false')
  tabEval?.setAttribute('aria-selected', view === 'eval' ? 'true' : 'false')
  tabColoringPage?.setAttribute('aria-selected', view === 'coloring-page' ? 'true' : 'false')
  tabPaintSourceQA?.setAttribute('aria-selected', view === 'paint-source-qa' ? 'true' : 'false')
  tabLiveMaterialQA?.setAttribute('aria-selected', view === 'live-material-qa' ? 'true' : 'false')
  tabTuningWizard?.setAttribute('aria-selected', view === 'tuning-wizard' ? 'true' : 'false')
  tabSubstrateQA?.setAttribute('aria-selected', view === 'substrate-qa' ? 'true' : 'false')
  if (view === 'tests' && !testsRenderedOnce) {
    testsRenderedOnce = true
    visualTests.refresh()
  }
  if (view === 'eval' && !evalRenderedOnce) {
    evalRenderedOnce = true
    evalPanel.refresh()
  }
  if (view === 'coloring-page' && !coloringPageRenderedOnce) {
    coloringPageRenderedOnce = true
    coloringPagePanel.refresh()
  }
  if (view === 'paint-source-qa' && !paintSourceQARenderedOnce) {
    paintSourceQARenderedOnce = true
    paintSourceQAPanel?.refresh()
  }
  if (view === 'live-material-qa' && !liveMaterialQARenderedOnce) {
    liveMaterialQARenderedOnce = true
    liveMaterialQAPanel?.refresh()
  }
  if (view === 'tuning-wizard') {
    ensureTuningWizard()
    tuningWizardHandle?.refresh()
  }
  if (view === 'substrate-qa' && !substrateQARenderedOnce) {
    substrateQARenderedOnce = true
    substrateQAPanel?.refresh()
  }
}

// Evidence mode: when ?liveMaterialEvidence=1 is present, show the focused
// evidence view instead of the full Live Material QA tab chrome.
;((): void => {
  const urlParams = new URLSearchParams(window.location.search)
  if (urlParams.get('liveMaterialEvidence') !== '1' && urlParams.get('liveMaterialEvidence') !== 'true') return
  const evidenceRoot = document.getElementById('lm-evidence-root')
  const evidenceSection = document.getElementById('live-material-evidence')
  if (!evidenceRoot || !evidenceSection) return
  // Switch to the live-material-qa body class so the evidence section is visible
  evidenceSection.classList.add('lm-evidence-active')
  setView('live-material-qa')
  // Mount asynchronously after a microtask to let the DOM settle
  void Promise.resolve().then(() => mountEvidenceView(evidenceRoot))
})()

tabCanvas?.addEventListener('click', () => setView('canvas'))
tabTests?.addEventListener('click', () => setView('tests'))
tabEval?.addEventListener('click', () => setView('eval'))
tabColoringPage?.addEventListener('click', () => setView('coloring-page'))
tabPaintSourceQA?.addEventListener('click', () => setView('paint-source-qa'))
tabLiveMaterialQA?.addEventListener('click', () => setView('live-material-qa'))
tabTuningWizard?.addEventListener('click', () => setView('tuning-wizard'))
tabSubstrateQA?.addEventListener('click', () => setView('substrate-qa'))

// Cross-tab signaling from the Tuning Wizard. The wizard's per-step
// eval / visual-tests panels emit these events when the user clicks
// "Open in …"; we switch the active tab and route to the right
// intent / row.
window.addEventListener('tuning-wizard:open-eval-intent', (e: Event) => {
  const detail = (e as CustomEvent<{ intentId: string }>).detail
  setView('eval')
  // Defer a frame so the eval panel mounts before we try to select.
  requestAnimationFrame(() => {
    const list = document.getElementById('eval-scenario-list')
    if (!list) return
    const target = list.querySelector(`[data-intent-id="${detail.intentId}"]`) as HTMLElement | null
    target?.click()
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  })
})
window.addEventListener('tuning-wizard:open-vtest-row', (e: Event) => {
  const detail = (e as CustomEvent<{ rowKey: string }>).detail
  setView('tests')
  requestAnimationFrame(() => {
    const labels = document.getElementById('visual-tests-labels')
    if (!labels) return
    const target = labels.querySelector(`[data-row-key="${detail.rowKey}"]`) as HTMLElement | null
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  })
})

// PaintSource stroke panel — when toggled on, supplies a PaintSource +
// sampling space for every new stroke so the engine takes the
// brush-coverage-mask × PaintSource × composite path. When off, the
// adapter falls back to the existing solid-color stamp path.
const psStrokeToggle = document.getElementById('ps-stroke-toggle') as HTMLInputElement | null
const psStyle = document.getElementById('ps-style') as HTMLSelectElement | null
const psSampling = document.getElementById('ps-sampling') as HTMLSelectElement | null
const psColorA = document.getElementById('ps-color-a') as HTMLInputElement | null
const psColorB = document.getElementById('ps-color-b') as HTMLInputElement | null
const psPatternSize = document.getElementById('ps-pattern-size') as HTMLInputElement | null
const psPatternSizeVal = document.getElementById('ps-pattern-size-val') as HTMLElement | null
const psPatternSpacing = document.getElementById('ps-pattern-spacing') as HTMLInputElement | null
const psPatternSpacingVal = document.getElementById('ps-pattern-spacing-val') as HTMLElement | null
const psPatternAngle = document.getElementById('ps-pattern-angle') as HTMLInputElement | null
const psPatternAngleVal = document.getElementById('ps-pattern-angle-val') as HTMLElement | null
const psPatternOpacity = document.getElementById('ps-pattern-opacity') as HTMLInputElement | null
const psPatternOpacityVal = document.getElementById('ps-pattern-opacity-val') as HTMLElement | null
const psImageInput = document.getElementById('ps-image-input') as HTMLInputElement | null
const psImageStatus = document.getElementById('ps-image-status') as HTMLElement | null
const psStyleHint = document.getElementById('ps-style-hint') as HTMLElement | null
const psPanel =
  psStrokeToggle && psStyle && psSampling && psColorA && psColorB
  && psPatternSize && psPatternSizeVal && psPatternSpacing && psPatternSpacingVal
  && psPatternAngle && psPatternAngleVal && psPatternOpacity && psPatternOpacityVal
  && psImageInput && psImageStatus
    ? wirePaintSourceStrokePanel({
        engine,
        toggle: psStrokeToggle,
        styleSelect: psStyle,
        samplingSelect: psSampling,
        colorA: psColorA,
        colorB: psColorB,
        patternSize: psPatternSize,
        patternSizeVal: psPatternSizeVal,
        patternSpacing: psPatternSpacing,
        patternSpacingVal: psPatternSpacingVal,
        patternAngle: psPatternAngle,
        patternAngleVal: psPatternAngleVal,
        patternOpacity: psPatternOpacity,
        patternOpacityVal: psPatternOpacityVal,
        imageInput: psImageInput,
        imageStatus: psImageStatus,
        ...(psStyleHint ? { styleHint: psStyleHint } : {}),
        getActiveBrush: () => engine.getBrush(toolbar.getBrushId()),
      })
    : null

const adapter = createWebInputAdapter({
  canvas: stage,
  engine,
  defaultBrushId: defaultDemoBrushId,
  touchRouting: standardPolicy(),
  palmRejection: noneRejection(),
  getStrokeColor: () => palette.getColor(),
  getToolMode: () => toolbar.getTool(),
  getBrushId: () => toolbar.getBrushId(),
  getActiveLayerId: () => engine.getSnapshot()?.activeLayerId ?? null,
  getStrokeConstraint: () => resolveStrokeConstraint(),
  mapClientPointToDocumentPoint: (point) => {
    const rect = stage.getBoundingClientRect()
    const screenX = point.clientX - rect.left
    const screenY = point.clientY - rect.top
    const docVpState = fromEngineViewport(engine.getViewport())
    return screenToDocumentPoint({ x: screenX, y: screenY }, docVpState)
  },
  ...(psPanel ? {
    getPaintSource: () => psPanel.getPaintSource(),
    getPaintSamplingSpace: () => psPanel.getSamplingSpace(),
  } : {}),
  onStrokeRejected: info => {
    // Surface the reason so a "Mask: on" + click-outside-the-box doesn't
    // look like the canvas is broken. The stroke really was blocked
    // intentionally — this just makes that visible to the user.
    if (maskDemo.isActive() && info.code === 'blocked') {
      console.info('[mask-demo] stroke blocked: start point is outside the mask region')
    }
    // Brush feature rejections (e.g. PaintSource stroke + rolling
    // texture mapping) — show in the status bar so the user doesn't
    // see "I drew but nothing happened" with no explanation.
    if (info.code === 'unsupported_feature') {
      const isRolling = /rolling/.test(info.message)
      const friendly = isRolling
        ? 'Rolling brush texture is not supported for PaintSource strokes yet. Use Document, Per-stroke, or Per-stamp.'
        : `Stroke unsupported: ${info.message}`
      statusBar.showMessage(friendly)
      console.warn('[stroke] unsupported_feature:', info.message)
    } else if (info.code === 'missing_target') {
      statusBar.showMessage(`Stroke blocked: ${info.message}`)
      console.warn('[stroke] missing_target:', info.message)
    }
  },
})

// Draw-path diagnostics — lightweight overlay showing pointer mapping,
// stroke events, and viewport state. Toggled with ?debug=1 URL param.
const drawDiagnostics = document.getElementById('draw-diagnostics') as HTMLElement | null
const showDrawDiagnostics = urlParams.get('debug') === '1'
if (drawDiagnostics && showDrawDiagnostics) {
  drawDiagnostics.style.display = 'block'
  let lastEventType = 'none'
  let lastMappedPoint: string = ''
  let lastRejection: string = ''
  let pointerCount = 0
  let gestureState = 'idle'
  const updateDiag = () => {
    if (!drawDiagnostics) return
    const vp = engine.getViewport()
    const docVp = fromEngineViewport(vp)
    drawDiagnostics.textContent =
      `evt: ${lastEventType}\n` +
      `doc: ${lastMappedPoint || '(none)'}\n` +
      `reject: ${lastRejection || '(none)'}\n` +
      `ptrs: ${pointerCount}  gst: ${gestureState}\n` +
      `scale: ${(vp.scale * 100).toFixed(0)}%  doc: ${vp.documentSize.width}×${vp.documentSize.height}\n` +
      `rect: ${docVp.documentTopLeft.x.toFixed(0)},${docVp.documentTopLeft.y.toFixed(0)} ` +
      `${docVp.documentVisualSize.width.toFixed(0)}×${docVp.documentVisualSize.height.toFixed(0)}`
  }
  stage.addEventListener('pointerdown', (e: PointerEvent) => {
    pointerCount++
    gestureState = 'drawing'
    const rect = stage.getBoundingClientRect()
    const sx = e.clientX - rect.left
    const sy = e.clientY - rect.top
    const docVp = fromEngineViewport(engine.getViewport())
    const dp = screenToDocumentPoint({ x: sx, y: sy }, docVp)
    lastEventType = 'down'
    lastMappedPoint = dp ? `${dp.x.toFixed(1)},${dp.y.toFixed(1)}` : 'outside'
    updateDiag()
  })
  stage.addEventListener('pointerup', () => {
    pointerCount = Math.max(0, pointerCount - 1)
    if (pointerCount === 0) gestureState = 'idle'
    lastEventType = 'up'
    updateDiag()
  })
  engine.on('viewport_changed', updateDiag)
  updateDiag()
}

// Initial fit
engine.applyCameraIntent({ kind: 'zoom_to_fit' })
engine.requestRender()

// Document-frame overlay — driven by core's presentation transform.
// No separate matrix math. Consumes the same geometry as rendering.
const documentFrame = document.getElementById('document-frame') as HTMLElement | null
const updateDocumentFrame = (): void => {
  if (!documentFrame) return
  const vp = engine.getViewport()
  const snapshot = engine.getSnapshot()
  if (!snapshot) return

  const docW = snapshot.size.width
  const docH = snapshot.size.height

  // Use core's single source of truth for document presentation geometry
  const presentation = buildDocumentPresentation(vp)
  const m = presentation.matrix

  // Position frame at document origin with untransformed size,
  // then apply the exact affine matrix from the engine.
  documentFrame.style.left = `0px`
  documentFrame.style.top = `0px`
  documentFrame.style.width = `${docW}px`
  documentFrame.style.height = `${docH}px`
  documentFrame.style.transform = `matrix(${m.a}, ${m.b}, ${m.c}, ${m.d}, ${m.tx}, ${m.ty})`
}
const viewportChangedOff = engine.on('viewport_changed', updateDocumentFrame)
updateDocumentFrame()

// Zoom buttons
const zoomInBtn = document.getElementById('btn-zoom-in') as HTMLButtonElement | null
const zoomOutBtn = document.getElementById('btn-zoom-out') as HTMLButtonElement | null
zoomInBtn?.addEventListener('click', () => {
  const vp = engine.getViewport()
  const center = { x: vp.viewportSize.width / 2, y: vp.viewportSize.height / 2 }
  engine.applyCameraIntent({ kind: 'zoom_by', factor: 1.3, origin: center })
  engine.requestRender()
})
zoomOutBtn?.addEventListener('click', () => {
  const vp = engine.getViewport()
  const center = { x: vp.viewportSize.width / 2, y: vp.viewportSize.height / 2 }
  engine.applyCameraIntent({ kind: 'zoom_by', factor: 1 / 1.3, origin: center })
  engine.requestRender()
})

// New canvas view buttons
const actualSizeBtn = document.getElementById('btn-actual-size') as HTMLButtonElement | null
const restoreViewBtn = document.getElementById('btn-restore-view') as HTMLButtonElement | null
const flipViewBtn = document.getElementById('btn-flip-view') as HTMLButtonElement | null
const zoomPct = document.getElementById('zoom-pct') as HTMLElement | null

// Update zoom % display AND flip button active state from viewport_changed
const updateViewControls = (): void => {
  const vp = engine.getViewport()
  if (zoomPct) {
    zoomPct.textContent = `${Math.round(vp.scale * 100)}%`
  }
  if (flipViewBtn) {
    flipViewBtn.classList.toggle('active', !!vp.mirrorX)
    flipViewBtn.setAttribute('aria-pressed', vp.mirrorX ? 'true' : 'false')
  }
}
engine.on('viewport_changed', updateViewControls)
updateViewControls()

// Fit View button (existing btn-reset-view)
const resetViewBtn = document.getElementById('btn-reset-view') as HTMLButtonElement | null
resetViewBtn?.addEventListener('click', () => {
  engine.applyCameraIntent({ kind: 'zoom_to_fit' })
  engine.requestRender()
})

// 100% / Actual Size
actualSizeBtn?.addEventListener('click', () => {
  engine.applyCameraIntent({ kind: 'actual_size' })
  engine.requestRender()
})

// Restore View
restoreViewBtn?.addEventListener('click', () => {
  engine.applyCameraIntent({ kind: 'restore_view' })
  engine.requestRender()
})

// Flip View
flipViewBtn?.addEventListener('click', () => {
  engine.applyCameraIntent({ kind: 'toggle_mirror' })
  engine.requestRender()
})

// Rotation controls
const rotateLeftBtn = document.getElementById('btn-rotate-left') as HTMLButtonElement | null
const rotateRightBtn = document.getElementById('btn-rotate-right') as HTMLButtonElement | null
const resetRotationBtn = document.getElementById('btn-reset-rotation') as HTMLButtonElement | null
const rotationDeg = document.getElementById('rotation-deg') as HTMLElement | null

// Update rotation display
const updateRotationDisplay = (): void => {
  const vp = engine.getViewport()
  if (rotationDeg) {
    const degrees = Math.round((vp.rotation * 180) / Math.PI)
    rotationDeg.textContent = `${degrees}°`
  }
}
engine.on('viewport_changed', updateRotationDisplay)
updateRotationDisplay()

// Get viewport center for rotation origin
const getViewportCenter = (): { x: number; y: number } => {
  const vp = engine.getViewport()
  return { x: vp.viewportSize.width / 2, y: vp.viewportSize.height / 2 }
}

// Rotate left 15°
rotateLeftBtn?.addEventListener('click', () => {
  engine.applyCameraIntent({ kind: 'rotate_by', delta: -15 * (Math.PI / 180), origin: getViewportCenter() })
  engine.requestRender()
})

// Rotate right 15°
rotateRightBtn?.addEventListener('click', () => {
  engine.applyCameraIntent({ kind: 'rotate_by', delta: 15 * (Math.PI / 180), origin: getViewportCenter() })
  engine.requestRender()
})

// Reset rotation
resetRotationBtn?.addEventListener('click', () => {
  engine.applyCameraIntent({ kind: 'reset_rotation' })
  engine.requestRender()
})

window.addEventListener('beforeunload', () => {
  clearInterval(fxPoll)
  historyOff()
  validation.dispose()
  fxHandles.dispose()
  settingsPanel.dispose()
  diagnosticsHandles?.dispose()
  cursorPreview.dispose()
  statusBar.dispose()
  visualTests.dispose()
  evalPanel.dispose()
  coloringPagePanel.dispose()
  bucket.dispose()
  maskDemo.dispose()
  psPanel?.dispose()
  paintSourceQAPanel?.dispose()
  coloringPageMode?.dispose()
  tuningWizardHandle?.dispose()
  viewportChangedOff()
  adapter.dispose()
  engine.dispose()
})
