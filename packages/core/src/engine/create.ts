import type { CreateEngineOptions, DrawingEngine, EngineEventName } from '../types/engine.js'
import { BrushRegistry } from '../brush/registry.js'
import { validateBrushDefinition } from '../brush/validate.js'
import { HistoryStore } from '../history/store.js'
import { StrokeSessionManager } from '../stroke/session.js'
import { ViewportController } from '../viewport/controller.js'
import { EventBus } from '../util/event-bus.js'
import { ok, err } from '../util/result.js'
import { RenderScheduler } from './render-scheduler.js'
import {
  type PerformanceManager, type PerformanceManagerOptions,
  createPerformanceManager,
} from '../performance/index.js'
import { type FxManager, type FxManagerOptions, createFxManager } from '../fx/index.js'
import { DiagnosticsManager } from '../diagnostics/index.js'
import {
  addLayerOp, closeDocumentOp, createDocumentOp, getSnapshot, importRichOp,
  moveLayerOp, removeLayerOp,
  reorderLayerOp, setActiveLayerOp, setLayerBlendModeOp, setLayerLockedOp, setLayerNameOp,
  setLayerMaterialParamsOp, setLayerOpacityOp, setLayerVisibleOp,
} from './operations/document-ops.js'
import {
  appendInputOp, beginStrokeOp, cancelStrokeOp, finalizeStrokeOp, flushStrokeOp,
} from './operations/stroke-ops.js'
import {
  beginTransactionOp, commitTransactionOp, redoOp, rollbackTransactionOp, undoOp,
} from './operations/history-ops.js'
import {
  applyCameraIntentOp, configureViewportOp, setViewportSizeOp,
} from './operations/viewport-ops.js'
import { exportFlatOp, exportRichOp, planImportRichOp } from './operations/export-ops.js'
import { fillAtPointOp } from './operations/fill-ops.js'
import { fillRegionOp, fillRegionAtPointOp } from './operations/region-fill-ops.js'
import type { SnapshotStore } from '../document/snapshot-store.js'
import { EngineStateMachine } from './state-machine.js'
import { ModuleRegistry } from '../registry/module-registry.js'
import { AssetRegistry } from '../registry/asset-registry.js'
import { MaskAssetRegistry } from '../constraints/mask-asset-registry.js'
import { RegionMapRegistry } from '../regions/region-map-registry.js'
import { PaintImageRegistry } from '../paint/paint-image-registry.js'
import { getRegionIdAtPointInMap } from '../regions/region-map-evaluator.js'
import type { OfficialEngineModule, ModuleContext } from '../types/module.js'
import { getOperationDescriptor } from '../types/operation-catalog.js'
import { createMaterialsModule } from '../modules/materials-module.js'
import { SurfaceRegistry } from '../surfaces/surface-registry.js'
import { SubstratePresetManager } from '../surfaces/substrate-preset-manager.js'


const resolvePerformance = (
  opt: PerformanceManagerOptions | PerformanceManager | undefined,
): PerformanceManager => {
  if (opt && typeof (opt as PerformanceManager).getTier === 'function') {
    return opt as PerformanceManager
  }
  return createPerformanceManager((opt as PerformanceManagerOptions) ?? {})
}

const resolveFx = (
  opt: FxManager | FxManagerOptions | undefined,
): FxManager => {
  if (opt && typeof (opt as FxManager).emitStrokeEvent === 'function') {
    return opt as FxManager
  }
  return createFxManager((opt as FxManagerOptions) ?? {})
}

export const createDrawingEngine = (options: CreateEngineOptions): DrawingEngine => {
  // Plan section 2.A — engine boot order:
  //   1. Create instance  2. Attach renderer  3. Register modules (registry)
  //   4. Create ViewportController  5. Create HistoryManager  6. Create AssetRegistry
  //   7. Expose API
  const stateMachine = new EngineStateMachine()
  const renderer = options.renderer
  const modules = new ModuleRegistry()
  const assets = new AssetRegistry()
  const maskAssets = new MaskAssetRegistry()
  const regionMaps = new RegionMapRegistry()
  const paintImages = new PaintImageRegistry()
  const brushes = new BrushRegistry()
  const history = new HistoryStore(options.history)
  const sessions = new StrokeSessionManager()
  const performance = resolvePerformance(options.performance)
  const fx = resolveFx(options.fx)
  const diagnostics = new DiagnosticsManager()
  // Engine assembled — transition uninitialized → booted.
  stateMachine.transition('boot')
  const rendererCaps = renderer.getCapabilities?.() ?? {}
  if (rendererCaps.gpuVendor || rendererCaps.gpuRenderer || rendererCaps.maxTextureSize) {
    performance.setGPUInfo({
      ...(rendererCaps.gpuVendor !== undefined ? { vendor: rendererCaps.gpuVendor } : {}),
      ...(rendererCaps.gpuRenderer !== undefined ? { renderer: rendererCaps.gpuRenderer } : {}),
      ...(rendererCaps.maxTextureSize !== undefined ? { maxTextureSize: rendererCaps.maxTextureSize } : {}),
    })
  }
  let store: SnapshotStore | null = null
  const controller = new ViewportController({ width: 1, height: 1 })
  const bus = new EventBus<{
    document_changed: unknown
    history_changed: unknown
    viewport_changed: unknown
    stroke_finalized: unknown
    stroke_debug: unknown
    state_changed: unknown
    module_registered: unknown
    error: unknown
  }>()

  let lastFrameTime = 0
  // End-of-callback timestamp. Used below to detect a cold start — when the
  // scheduler has been idle (no pending request) between two render
  // callbacks, the next delta measures wall-clock idle rather than render
  // work and must not feed the perf manager.
  let lastFrameEndTime = 0
  const now = () => {
    const g = globalThis as unknown as { performance?: { now(): number } }
    return g.performance?.now?.() ?? Date.now()
  }
  const updateMemorySnapshot = (): void => {
    if (!diagnostics.isEnabled()) return
    const stats = renderer.getMemoryStats?.()
    if (stats) {
      diagnostics.memory.setLayers(stats.layerTextureBytes, stats.layerCount)
      diagnostics.memory.setActiveStroke(stats.activeStrokeBytes)
      diagnostics.memory.setScratchPool(stats.scratchPoolBytes, stats.scratchSlotCount)
      diagnostics.memory.setBrushTextures(stats.brushTextureBytes, stats.brushTextureCount)
    }
    diagnostics.memory.setHistory(history.byteUsage())
    diagnostics.recordMemorySnapshot()
  }
  // Gap (in ms) between the end of one render callback and the start of the
  // next above which we treat the new frame as a cold start. Continuous
  // rendering schedules the next rAF during the current callback, so
  // back-to-back callbacks are paced by rAF (~16ms at 60fps, up to ~33ms at
  // 30fps on slow devices). A gap well above that can only come from the
  // scheduler having been idle — no `requestRender` during the last frame,
  // the user paused drawing or the panel is waiting on another interaction.
  // Feeding that wall-clock pause to the perf manager as a "slow frame"
  // trips degradation and silently strips `brush.texture` from every
  // subsequent stroke.
  const COLD_START_GAP_MS = 100
  // Clamp the per-tick delta so a multi-second pause (tab hidden, debugger
  // paused) doesn't feed a giant dt into modules that integrate time.
  // Matches the perf manager's max-frame-ms window.
  const TICK_MAX_DT_MS = 100
  const scheduler = new RenderScheduler(() => {
    if (!store) return
    const t = now()
    const gapSinceLastEnd = lastFrameEndTime > 0 ? t - lastFrameEndTime : 0
    const isColdStart = gapSinceLastEnd > COLD_START_GAP_MS
    const rawDelta = lastFrameTime > 0 ? t - lastFrameTime : 16
    if (lastFrameTime > 0 && !isColdStart) {
      performance.recordFrameTime(rawDelta)
      if (diagnostics.isEnabled()) diagnostics.recordFrame(rawDelta)
    }
    lastFrameTime = t
    renderer.presentScene(controller.getTransform(), controller.getState())
    // Modules get a per-frame tick AFTER the scene is presented, so they
    // see the same pixels the user just saw. Cold-start frames use a
    // synthetic 16ms delta — no wall-clock integration across pauses.
    // Deterministic mode: always feed 16ms regardless of wall-clock gap,
    // so wet-sim diffusion/drying produces byte-identical output across
    // capture runs.
    const dtMs = options.deterministicTick
      ? 16
      : Math.min(isColdStart ? 16 : rawDelta, TICK_MAX_DT_MS)
    modules.dispatchTick(dtMs, buildModuleContext())
    if (diagnostics.isEnabled()) updateMemorySnapshot()
    lastFrameEndTime = now()
  })

  performance.subscribeDegradation(state => {
    if (!diagnostics.isEnabled()) return
    diagnostics.emitDegradation({
      active: state.active,
      reason: state.active ? 'slow_frames' : 'recovered',
      averageFrameMs: state.averageFrameMs,
    })
  })

  const emitChanged = () => {
    // Keep the renderer's cached snapshot in sync with the store so layer
    // adds/removes/reorders after the initial attachDocument show up at
    // render time. Idempotent — attachDocument only updates state and
    // re-ensures the active surface at the current doc size.
    const snap = store?.getSnapshot() ?? null
    if (snap) renderer.attachDocument(snap)
    bus.emit('document_changed', snap)
  }
  const emitHistoryChanged = () => bus.emit('history_changed', null)
  const emitViewportChanged = () => bus.emit('viewport_changed', controller.getState())
  const emitFinalized = (id: import('../types/ids.js').StrokeId) => bus.emit('stroke_finalized', { strokeId: id })
  const emitDebug = (payload: import('../types/engine.js').StrokeDebugEvent) => bus.emit('stroke_debug', payload)

  stateMachine.onChange((next, prev, transition) => {
    bus.emit('state_changed', { prev, next, transition })
  })

  const buildModuleContext = (): ModuleContext => ({
    engineState: stateMachine.getState(),
    documentSnapshot: store?.getSnapshot() ?? null,
    performanceTier: performance.getTier(),
    // Lets modules pump the render loop when they need continuous updates
    // (e.g. wet-sim diffusion/evaporation pumping frames until dry).
    scheduleRender: () => scheduler.request(),
  })

  // Unified brush-asset registration: routes to the GPU store for immediate
  // use AND the AssetRegistry so:
  //   * the CPU PaintSource coverage path (which reads asset bytes via
  //     `resolveBrushCoverage` -> `lookupAssetData`) sees the same
  //     payload the renderer sees;
  //   * export/import round-trips the asset.
  //
  // Re-registering the same `ref` is an UPSERT — both the GPU side and the
  // engine-side registry receive the new bytes. Earlier, only the GPU
  // saw the new payload while the engine registry kept the original
  // record, which silently drifted CPU PaintSource coverage out of sync
  // with what the user just uploaded.
  //
  // The registry stores an engine-owned defensive copy of the RGBA pixel
  // buffer so a host that mutates its original `Uint8Array` after the
  // call does not retroactively change what later strokes sample. Active
  // strokes hold their resolved bytes by reference at `beginStroke`, and
  // `fulfill` swaps in a NEW Uint8Array on re-register, so the prior
  // reference held by an in-flight stroke stays intact (snapshot
  // semantics — see `lockStrokeConfig` / `resolveBrushCoverage`).
  const cloneBrushTextureSource = (
    source: import('../types/renderer.js').BrushTextureSource,
  ): import('../types/renderer.js').BrushTextureSource => {
    if (source.kind === 'rgba') {
      return {
        kind: 'rgba',
        width: source.width,
        height: source.height,
        // Defensive copy so the engine owns the bytes the CPU coverage
        // path samples. Host mutation of the original buffer does not
        // reach the registry.
        pixels: new Uint8Array(source.pixels),
      }
    }
    // image-bitmap / image-data are GPU-only; the CPU coverage path
    // rejects them with `unsupported_feature` and never reads their
    // contents, so a defensive copy is unnecessary.
    return source
  }

  const registerBrushAssetImpl = (input: {
    readonly ref: string
    readonly kind: 'shape' | 'texture'
    readonly source: import('../types/renderer.js').BrushTextureSource
  }) => {
    if (typeof input.ref !== 'string' || input.ref.length === 0) {
      return err('invalid_argument', 'brush-asset ref must be a non-empty string')
    }
    if (input.kind !== 'shape' && input.kind !== 'texture') {
      return err('invalid_argument', `brush-asset kind must be 'shape' or 'texture'`)
    }
    const owned = cloneBrushTextureSource(input.source)
    renderer.registerBrushTexture(input.ref, owned)
    if (assets.has(input.ref)) {
      const upd = assets.fulfill(input.ref, owned)
      if (!upd.ok) return upd
    } else {
      const reg = assets.register({
        id: input.ref,
        kind: input.kind,
        source: 'embedded',
        data: owned,
      })
      if (!reg.ok) return reg
    }
    return ok(undefined)
  }

  /**
   * Phase 3 — engine-side paper-texture registry. Keys map to host-
   * registered paper height-maps; the engine's stroke gate consults
   * this set so it can detect "the layer requested a paper that was
   * actually registered" and decide whether to enforce
   * `RendererCapabilities.supportsWatercolorPaperTexture`. The
   * sentinel `'none'` is never inserted; layers that opt out of
   * paper texture pass it as `paperId` and the gate skips the
   * capability check entirely.
   */
  const paperTextures = new Set<string>()
  const surfaces = new SurfaceRegistry()
  const substrateManager = new SubstratePresetManager(surfaces)
  /** Current document substrate surfaceId, or null for no substrate rendering. */
  let currentSubstrateId: string | null = null

  const docCtx = {
    get store() { return store },
    setStore(s: SnapshotStore | null) {
      // Document lifecycle hook: clear runtime mask assets every time
      // the active document changes (create, close, importRich all
      // route through here). Mask assets are runtime-only and bound to
      // the document size/identity at registration; surviving across a
      // document swap would let stale ids from the old document silently
      // resolve against the new one. Stroke / fill ops that hold a
      // copy of the resolved mask in flight are unaffected — they
      // snapshot at op start, not by reference.
      maskAssets.clear()
      // Region maps follow the same runtime-only / document-bound
      // lifetime as mask assets — clear on every document swap so a
      // stale id from the old document can't silently resolve against
      // the new one.
      regionMaps.clear()
      // Paint images (texture / image-pattern asset registry) are
      // also runtime-only and bound to the current document. Clearing
      // here matches the mask / region map lifecycle so a stale id
      // from the previous document can't silently resolve through to
      // the new one. See `docs/fill-operations.md` for the lifecycle
      // contract.
      paintImages.clear()
      store = s
      if (s) {
        const size = s.getSnapshot().size
        controller.setDocumentSize(size)
        controller.setSize(size, 1)
      }
    },
    renderer, history, sessions, emitChanged,
    stateMachine, modules, assets, buildModuleContext,
  }

  const strokeCtx = {
    get store() { return store },
    brushes, sessions, history, renderer,
    performance,
    fx,
    diagnostics,
    maskAssets,
    regionMaps,
    paintImages,
    assets,
    paperTextures,
    surfaces,
    emitChanged, emitFinalized, emitDebug,
    scheduleRender: () => scheduler.request(),
    stateMachine, modules, buildModuleContext,
  }

  const historyCtx = {
    get store() { return store },
    history, sessions, renderer,
    modules,
    emitChanged, emitHistoryChanged,
    scheduleRender: () => scheduler.request(),
  }

  const vpCtx = {
    controller,
    emitViewportChanged,
    scheduleRender: () => scheduler.request(),
  }

  const exportCtx = {
    renderer,
    get store() { return store },
    viewport: controller,
    modules,
    assets,
    buildModuleContext,
  }

  const engine: DrawingEngine = {
    createDocument: def => createDocumentOp(docCtx, def),
    closeDocument: () => closeDocumentOp(docCtx),
    getSnapshot: () => getSnapshot(docCtx),

    addLayer: opts => addLayerOp(docCtx, opts),
    removeLayer: id => removeLayerOp(docCtx, id),
    reorderLayer: (id, to) => reorderLayerOp(docCtx, id, to),
    moveLayer: (id, parent, index) => moveLayerOp(docCtx, id, parent, index),
    setLayerVisible: (id, v) => setLayerVisibleOp(docCtx, id, v),
    setLayerLocked: (id, v) => setLayerLockedOp(docCtx, id, v),
    setLayerOpacity: (id, v) => setLayerOpacityOp(docCtx, id, v),
    setLayerBlendMode: (id, v) => setLayerBlendModeOp(docCtx, id, v),
    setLayerName: (id, v) => setLayerNameOp(docCtx, id, v),
    setLayerMaterialParams: (id, v) => setLayerMaterialParamsOp(docCtx, id, v),
    setActiveLayer: id => setActiveLayerOp(docCtx, id),

    registerBrush: def => {
      const v = validateBrushDefinition(def)
      if (!v.ok) return v
      brushes.register(def)
      return ok(undefined)
    },
    getBrush: id => brushes.get(id),

    registerBrushTexture: (assetRef, source) => {
      return registerBrushAssetImpl({ ref: assetRef, kind: 'texture', source })
    },
    releaseBrushTexture: assetRef => {
      if (typeof assetRef !== 'string' || assetRef.length === 0) {
        return err('invalid_argument', 'assetRef must be a non-empty string')
      }
      renderer.releaseBrushTexture(assetRef)
      assets.release(assetRef)
      return ok(undefined)
    },
    registerBrushAsset: input => registerBrushAssetImpl(input),

    registerPaperTexture: (paperId, source) => {
      if (typeof paperId !== 'string' || paperId.length === 0) {
        return err('invalid_argument', 'paperId must be a non-empty string')
      }
      // Phase 3 — `'none'` is the sentinel meaning "no paper texture".
      // Registering it would let a host accidentally "enable paper" by
      // registering a height-map under the disable sentinel; reject so
      // the layer-side opt-out semantics stay airtight.
      if (paperId === 'none') {
        return err('invalid_argument',
          "paperId 'none' is the sentinel for layers that opt out of paper " +
          'texture; pick a different id (e.g. "cold-press-140") or omit ' +
          'the registration.')
      }
      const owned = cloneBrushTextureSource(source)
      // Renderer-side registration is optional — the wet pipeline only
      // calls into it when paper texture is actually requested by a
      // stroke. Renderers that don't implement paper texture noop here.
      renderer.registerPaperTexture?.(paperId, owned)
      paperTextures.add(paperId)
      return ok(undefined)
    },
    releasePaperTexture: paperId => {
      if (typeof paperId !== 'string' || paperId.length === 0) {
        return err('invalid_argument', 'paperId must be a non-empty string')
      }
      renderer.releasePaperTexture?.(paperId)
      paperTextures.delete(paperId)
      return ok(undefined)
    },

    // Plan 2 — Surface Registry ------------------------------------------------
    registerSurface: (surfaceId, source) => {
      if (typeof surfaceId !== 'string' || surfaceId.length === 0) {
        return err('invalid_argument', 'surfaceId must be a non-empty string')
      }
      const reg = surfaces.register(surfaceId, source)
      // Procedural sources are expanded to rgba by the registry;
      // pass the canonicalised rgba to the renderer so it only needs
      // to handle bitmap-like uploads.
      let rendererSource: import('../types/renderer.js').BrushTextureSource
      if (source.kind === 'procedural') {
        const pixels = surfaces.getProceduralData(surfaceId)
        if (pixels) {
          const rgba = new Uint8Array(pixels.length)
          for (let i = 0; i < pixels.length; i++) {
            rgba[i] = Math.max(0, Math.min(255, Math.round(pixels[i]! * 255)))
          }
          rendererSource = { kind: 'rgba', width: reg.width, height: reg.height, pixels: rgba }
        } else {
          return err('internal', 'procedural surface generation failed')
        }
      } else if (source.kind === 'rgba') {
        rendererSource = cloneBrushTextureSource(source)
      } else {
        rendererSource = source
      }
      renderer.registerSurfaceTexture?.(surfaceId, rendererSource)
      return ok(undefined)
    },
    releaseSurface: surfaceId => {
      if (typeof surfaceId !== 'string' || surfaceId.length === 0) {
        return err('invalid_argument', 'surfaceId must be a non-empty string')
      }
      surfaces.release(surfaceId)
      renderer.releaseSurfaceTexture?.(surfaceId)
      return ok(undefined)
    },
    getSurfaceInfo: surfaceId => surfaces.get(surfaceId),

    // Substrate API ----------------------------------------------------------
    setDocumentSubstrate: surfaceId => {
      if (surfaceId !== null && (typeof surfaceId !== 'string' || surfaceId.length === 0)) {
        return err('invalid_argument', 'surfaceId must be a non-empty string or null')
      }
      if (surfaceId !== null && !surfaces.has(surfaceId)) {
        return err('missing_target', `surface '${surfaceId}' is not registered`)
      }
      currentSubstrateId = surfaceId
      // Wire to renderer: lazy upload with visual params.
      if (renderer.setDocumentSubstrate) {
        let baseColor: readonly [number, number, number] | undefined
        let heightStrength: number | undefined
        if (surfaceId !== null) {
          const preset = substrateManager.getPresetDefinition(surfaceId)
          if (preset) {
            baseColor = preset.visual.baseColor
            heightStrength = preset.visual.heightStrength
          }
        }
        renderer.setDocumentSubstrate(surfaceId, baseColor, heightStrength)
      }
      scheduler.request()
      return ok(undefined)
    },
    getDocumentSubstrate: () => currentSubstrateId,

    fillAtPoint: input => fillAtPointOp({
      get store() { return store },
      renderer, history, sessions, stateMachine, maskAssets, regionMaps,
      paintImages,
      emitChanged, emitHistoryChanged,
      scheduleRender: () => scheduler.request(),
    }, input),

    fillRegion: input => fillRegionOp({
      get store() { return store },
      renderer, history, sessions, stateMachine, regionMaps,
      paintImages,
      emitChanged, emitHistoryChanged,
      scheduleRender: () => scheduler.request(),
    }, input),

    fillRegionAtPoint: input => fillRegionAtPointOp({
      get store() { return store },
      renderer, history, sessions, stateMachine, regionMaps,
      paintImages,
      emitChanged, emitHistoryChanged,
      scheduleRender: () => scheduler.request(),
    }, input),

    registerRasterMask: input => {
      if (!store) return err('invalid_state', 'no document open')
      const { width, height } = store.getSnapshot().size
      const r = maskAssets.register(input, width, height)
      if (!r.ok) return r
      return ok({ maskId: r.value.id })
    },
    releaseRasterMask: id => maskAssets.release(id),

    registerRegionMap: input => {
      if (!store) return err('invalid_state', 'no document open')
      const { width, height } = store.getSnapshot().size
      const r = regionMaps.register(input, width, height)
      if (!r.ok) return r
      return ok({ regionMapId: r.value.id })
    },
    releaseRegionMap: id => regionMaps.release(id),
    getRegionMapInfo: id => regionMaps.getInfo(id),

    registerPaintImage: input => {
      const r = paintImages.register(input)
      if (!r.ok) return r
      return ok({ imageId: r.value.id })
    },
    releasePaintImage: id => paintImages.release(id),
    getPaintImageInfo: id => paintImages.getInfo(id),
    listPaintImages: () => paintImages.list(),
    // `PaintImageRegistry.get` returns a defensive copy by contract,
    // so the engine surface is host-safe without any extra wrapping.
    // The zero-copy `getForSampling` accessor is reserved for the
    // paint source resolver and intentionally NOT routed here.
    getPaintImage: id => paintImages.get(id),

    getRegionIdAtPoint: input => {
      if (!input || typeof input !== 'object') {
        return err('invalid_argument', 'getRegionIdAtPoint input is required')
      }
      if (typeof input.regionMapId !== 'string' || input.regionMapId.length === 0) {
        return err('invalid_argument', 'regionMapId must be a non-empty string')
      }
      const map = regionMaps.get(input.regionMapId)
      if (!map) {
        return err('missing_target', `region map '${input.regionMapId}' not registered`)
      }
      const r = getRegionIdAtPointInMap(map, input.point)
      if (!r.ok) return r
      return ok({ regionId: r.value })
    },
    // Defensive copy: registry-owned `data` must never escape into host
    // hands by reference. A caller mutating the returned buffer would
    // affect every future mask-ref resolution against this asset.
    // `getRasterMaskInfo` covers callers that only need metadata.
    getRasterMask: id => {
      const asset = maskAssets.get(id)
      return asset ? { ...asset, data: new Uint8Array(asset.data) } : null
    },
    getRasterMaskInfo: id => maskAssets.getInfo(id),

    beginStroke: (invocation, e) => beginStrokeOp(strokeCtx, invocation, e),
    appendInput: (id, e) => appendInputOp(strokeCtx, id, e),
    flushStroke: id => flushStrokeOp(strokeCtx, id),
    finalizeStroke: (id, e) => finalizeStrokeOp(strokeCtx, id, e),
    cancelStroke: id => cancelStrokeOp(strokeCtx, id),

    undo: () => undoOp(historyCtx),
    redo: () => redoOp(historyCtx),
    beginTransaction: label => beginTransactionOp(historyCtx, label),
    commitTransaction: id => commitTransactionOp(historyCtx, id),
    rollbackTransaction: id => rollbackTransactionOp(historyCtx, id),

    configureViewport: c => configureViewportOp(vpCtx, c),
    applyCameraIntent: i => applyCameraIntentOp(vpCtx, i),
    setViewportSize: (size, dpr) => setViewportSizeOp(vpCtx, size, dpr),
    getViewport: () => controller.getState(),

    requestRender: () => scheduler.request(),

    getPerformanceTier: () => performance.getTier(),
    getPerformanceManager: () => performance,

    getFxManager: () => fx,

    getDiagnostics: () => diagnostics,

    exportFlat: opts => exportFlatOp(exportCtx, opts),

    exportRich: opts => exportRichOp(exportCtx, opts),
    planImportRich: (manifest, importCtx) => planImportRichOp(manifest, importCtx ?? {
      supportedCapabilities: [
        'layer:paint_raster',
        'layer:material_raster',
        'layer:live_fx',
        'layer:group',
        'feature:group_layers',
        ...modules.capabilities(),
      ],
    }),
    importRich: (manifest, opts) => importRichOp(docCtx, manifest, opts ?? {}),

    on: (event: EngineEventName, handler) => bus.on(event, handler),

    getEngineState: () => stateMachine.getState(),
    getModuleRegistry: () => modules,
    getAssetRegistry: () => assets,
    registerModule: (module: OfficialEngineModule) => {
      const guard = stateMachine.assertOpAllowed('registerModule')
      if (!guard.ok) return guard
      const r = modules.register(module)
      if (!r.ok) return r
      bus.emit('module_registered', { moduleId: module.id, kind: module.kind })
      // Give the module a chance to observe an already-open document.
      if (store && module.onDocumentOpen) {
        try {
          module.onDocumentOpen(store.getSnapshot(), buildModuleContext())
        } catch (e) {
          // Isolated — module errors never abort registration.
          bus.emit('error', { moduleId: module.id, error: e })
        }
      }
      return r
    },
    getOperationDescriptor: (name: string) => getOperationDescriptor(name) ?? null,

    dispose: () => {
      // Plan section 2.L + 12 — teardown safety: cancel every live stroke
      // before tearing down GPU/host resources so renderers never receive
      // composite calls into freed surfaces.
      const liveSessions = sessions.list?.() ?? []
      for (const s of liveSessions) {
        try { renderer.discardActiveStroke(s.session.id) } catch { /* contained */ }
      }
      sessions.clear()
      history.clear()
      scheduler.dispose()
      bus.clear()
      performance.dispose()
      fx.dispose()
      diagnostics.dispose()
      modules.clear()
      assets.dispose()
      maskAssets.clear()
      regionMaps.clear()
      paintImages.clear()
      surfaces.clear()
      if (store) {
        renderer.detachDocument()
        store = null
      }
      renderer.dispose()
      stateMachine.transition('dispose')
    },
  }

  // Plumb renderer context loss/restore into the error event surface.
  renderer.onContextLost(() => bus.emit('error', err('renderer_failure', 'webgl context lost')))
  renderer.onContextRestored(() => bus.emit('document_changed', store?.getSnapshot() ?? null))

  // Plan section 2.A.3 — register pre-supplied official modules at boot so
  // their hooks fire from the very first document open onward.
  // Also register default substrate presets so they're available immediately.
  substrateManager.registerDefaultPresets()
  if (options.modules) {
    for (const m of options.modules) {
      const r = modules.register(m)
      if (r.ok) bus.emit('module_registered', { moduleId: m.id, kind: m.kind })
    }
  }
  if (!modules.get('official.materials')) {
    const r = modules.register(createMaterialsModule())
    if (r.ok) bus.emit('module_registered', { moduleId: 'official.materials', kind: 'material' })
  }

  return engine
}
