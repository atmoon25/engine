import type {
  AffineMatrix, BlendMode, BrushTextureSource, DocumentSnapshot, DrawingRenderer,
  FlatExportOptions, FlatExportResult, GroupLayer, Layer, LayerId, LockedStrokeConfig,
  MaterialCapabilityKey, MaterialFamily, MaterialRendererExtension,
  RendererCapabilities, RendererMemoryStats, ResolvedWatercolorParams, Size,
  StampCommand, StrokeId, ViewportState, ViewportTransform, WetDebugViewChannel,
  WetSplatCommand,
  SurfaceSource,
} from '@drawtopia/engine-core'
import { WATERCOLOR_CAPABILITIES } from '@drawtopia/engine-core'
import { acquireContext, attachLossHandlers, type ContextLossHandlers } from './gl/context.js'
import {
  createMaskTexture2DFromBinary, createTexture2D, disposeTexture, type Texture2D,
} from './gl/texture.js'
import { GLState } from './gl/state.js'
import { LayerTextureStore } from './surfaces/layer-textures.js'
import { ActiveStrokeSurface } from './surfaces/active-stroke-surface.js'
import { ScratchPool } from './surfaces/scratch-pool.js'
import { BrushTextureStore } from './surfaces/brush-textures.js'
import { SurfaceTextureStoreV2 } from './surfaces/surface-textures-v2.js'
import { createSubstrateProgram, type SubstrateProgram } from './programs/substrate-program.js'
import { PaperTextureStore } from './surfaces/paper-textures.js'
import { WetSimStore } from './surfaces/wet-sim-textures.js'
import { createStampProgram, type StampProgram } from './programs/stamp-program.js'
import { createCompositeProgram, type CompositeProgram } from './programs/composite-program.js'
import { createPresentProgram, type PresentProgram } from './programs/present-program.js'
import { createWetDepositProgram, type WetDepositProgram } from './programs/wet-deposit-program.js'
import { createKmCompositeProgram, type KmCompositeProgram } from './programs/km-composite-program.js'
import { createWetSeedProgram, type WetSeedProgram } from './programs/wet-seed-program.js'
import { createWetDiffuseProgram, type WetDiffuseProgram } from './programs/wet-diffuse-program.js'
import { createWetEvaporateProgram, type WetEvaporateProgram } from './programs/wet-evaporate-program.js'
import { createWetCapillaryProgram, type WetCapillaryProgram } from './programs/wet-capillary-program.js'
import { createWetAdvectProgram, type WetAdvectProgram } from './programs/wet-advect-program.js'
import { createWetDebugViewProgram, type WetDebugViewProgram } from './programs/wet-debug-view-program.js'
import { createWetEdgeDepositProgram, type WetEdgeDepositProgram } from './programs/wet-edge-deposit-program.js'
import { exportFlat } from './export/flat-export.js'

const texturesEnabledForTier = (tier: 'low' | 'medium' | 'high'): boolean => tier !== 'low'

export type CreateWebGLRendererOptions = {
  /**
   * When true, the underlying WebGL2 context is created with
   * `preserveDrawingBuffer: true`, so a host can read the canvas
   * (`drawImage`, `readPixels`, `toDataURL`) at any time without
   * the browser's compositor having cleared the buffer first.
   *
   * Defaults to false. The demo's tuning lab opts in so it can
   * blit the off-screen WebGL canvas into per-strip preview
   * canvases on demand, even outside the active animation frame.
   */
  readonly preserveDrawingBuffer?: boolean
  /**
   * When true, render the active substrate surface texture as a
   * document underlay instead of a solid background color.
   * Defaults to false. Must be paired with a call to
   * registerSurfaceTexture and setActiveSubstrate.
   */
  readonly substrateVisuals?: boolean
}

const PIXEL_TILE = 128

export const WET_PARAM_SWITCH_KEYS: readonly (keyof ResolvedWatercolorParams)[] = [
  'paperId', 'paperScale', 'paperGrainStrength', 'paperTooth', 'granulation',
  'pigmentDensity', 'bleed', 'capillaryRadius', 'backrunStrength',
  'surfaceTension', 'cellMode', 'cellThreshold', 'cellSoftness', 'cellScale',
  'cellDepth', 'edgeDarkening', 'rimIntensity', 'rimWidth', 'dryingRate',
  'dilution',
]

export const wetParamsNeedFreshSurface = (
  previous: ResolvedWatercolorParams | null,
  next: ResolvedWatercolorParams,
): boolean => {
  if (!previous) return false
  return WET_PARAM_SWITCH_KEYS.some(k => previous[k] !== next[k])
}

/**
 * Convert a doc-space tile (y-down) into the FBO-space rectangle (y-up) that
 * intersects the layer texture. Returns the in-bounds rectangle plus the
 * offset within the original tile-sized buffer where the in-bounds region
 * lives, so callers can splat partial data into a tile-shaped Uint8Array
 * without overrunning the FBO. Returns null when the tile is fully outside.
 */
const clampTileRegion = (
  tileX: number, tileY: number, tileSize: number,
  texWidth: number, texHeight: number,
): { x: number; y: number; w: number; h: number; xOff: number; yOff: number } | null => {
  const xFbo = tileX * tileSize
  const yFbo = texHeight - (tileY + 1) * tileSize
  const x = Math.max(0, xFbo)
  const y = Math.max(0, yFbo)
  const w = Math.min(tileSize - (x - xFbo), texWidth - x)
  const h = Math.min(tileSize - (y - yFbo), texHeight - y)
  if (w <= 0 || h <= 0) return null
  return { x, y, w, h, xOff: x - xFbo, yOff: y - yFbo }
}

/**
 * Walk a group's subtree to see if it (or any nested group) contains the
 * target layer id. Used to decide whether the top-level pass should emit the
 * active-stroke preview itself or defer to a group's internal composition.
 */
const groupContains = (group: GroupLayer, targetId: LayerId, snapshot: DocumentSnapshot): boolean => {
  for (const childId of group.children) {
    if (childId === targetId) return true
    const child = snapshot.layers.find(l => l.id === childId)
    if (child?.kind === 'group' && groupContains(child, targetId, snapshot)) return true
  }
  return false
}

const introspectCapabilities = (gl: WebGL2RenderingContext): RendererCapabilities => {
  const caps: {
    gpuVendor?: string;
    gpuRenderer?: string;
    maxTextureSize?: number;
    supportsConstrainedWetStrokes?: boolean;
    supportsTexturedWetSplatDeposit?: boolean;
    supportsPerPixelWetPaintSourceDeposit?: boolean;
    supportsWatercolorPaperTexture?: boolean;
  } = {}
  try {
    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE)
    if (typeof maxTex === 'number') caps.maxTextureSize = maxTex
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    if (ext) {
      const vendor = gl.getParameter((ext as unknown as { UNMASKED_VENDOR_WEBGL: number }).UNMASKED_VENDOR_WEBGL)
      const renderer = gl.getParameter((ext as unknown as { UNMASKED_RENDERER_WEBGL: number }).UNMASKED_RENDERER_WEBGL)
      if (typeof vendor === 'string') caps.gpuVendor = vendor
      if (typeof renderer === 'string') caps.gpuRenderer = renderer
    }
  } catch {
    // getParameter can throw in locked-down contexts — fall through with partial data.
  }
  // The wet-deposit fragment shader multiplies pigment mass by the
  // mask sample, so disallowed pixels accumulate zero mass. wetMap
  // therefore stays zero outside the mask and diffusion / capillary
  // have no source to spread across the boundary. The engine is safe
  // to begin a constrained watercolor stroke against this renderer.
  caps.supportsConstrainedWetStrokes = true
  // Phase 2: the wet-deposit fragment shader honours brush coverage
  // alpha (custom tip silhouette + procedural / custom RGBA texture)
  // as a per-pixel mass modulation across the splat footprint, with
  // the same mapping math the masked-source CPU rasterizer uses.
  // The engine is safe to begin a textured / custom-tip watercolor
  // stroke against this renderer.
  caps.supportsTexturedWetSplatDeposit = true
  // Phase 2B: the wet-deposit fragment shader can sample a per-stamp
  // pigment atlas to derive a per-pixel K from the resolved
  // PaintSource — unlocking `paintSamplingSpace: 'stamp'` for
  // non-solid watercolor (two-tone / tri-color / rainbow inside one
  // footprint). The engine is safe to begin a stamp-local pigment
  // sampling watercolor stroke against this renderer.
  caps.supportsPerPixelWetPaintSourceDeposit = true
  // Phase 3: the wet-sim pipeline samples a host-registered paper
  // height-map in document coordinates (REPEAT wrap) to drive paper-
  // grain deposit modulation in the deposit shader, capillary
  // channelisation in the capillary shader, and granulation in the
  // km-composite / km-bake passes. Paper textures live in the
  // dedicated `PaperTextureStore` populated by
  // `registerPaperTexture` — separate from the brush texture store
  // because paper is a property of the surface / document, not of
  // the brush.
  caps.supportsWatercolorPaperTexture = true
  return caps
}

export const createWebGLRenderer = (options: CreateWebGLRendererOptions = {}): DrawingRenderer => {
  const contextOptions = {
    preserveDrawingBuffer: options.preserveDrawingBuffer ?? false,
  }
  let gl: WebGL2RenderingContext | null = null
  let canvas: HTMLCanvasElement | null = null
  let state: GLState | null = null
  let layers: LayerTextureStore | null = null
  let active: ActiveStrokeSurface | null = null
  let scratch: ScratchPool | null = null
  let pasteboardClear = false
  let brushTextures: BrushTextureStore | null = null
  // Phase 3 — host-registered paper / surface height-maps. Keyed by
  // the `paperId` watercolor layers reference via `materialParams.paperId`.
  // Sampled in document coordinates by the wet-sim shaders to drive
  // paper-grain deposit modulation, capillary channelisation, and
  // granulation. Separate from `brushTextures` because paper texture
  // is a property of the surface / document, not of the brush.
  let paperTextures: PaperTextureStore | null = null
  // Phase 4 — dedicated substrate surface texture store. Separate from
  // PaperTextureStore. Stores CPU-generated RGBA physical surface textures.
  let substrateStore: SurfaceTextureStoreV2 | null = null
  let substrateProgram: SubstrateProgram | null = null
  let activeSubstrateId: string | null = null
  let activeSubstrateTint = { r: 1, g: 1, b: 1, a: 1 }
  let stamp: StampProgram | null = null
  let composite: CompositeProgram | null = null
  let present: PresentProgram | null = null
  let wetSim: WetSimStore | null = null
  let wetDeposit: WetDepositProgram | null = null
  let kmComposite: KmCompositeProgram | null = null
  let wetSeed: WetSeedProgram | null = null
  let wetDiffuse: WetDiffuseProgram | null = null
  let wetEvaporate: WetEvaporateProgram | null = null
  let wetCapillary: WetCapillaryProgram | null = null
  let wetAdvect: WetAdvectProgram | null = null
  let wetDebugView: WetDebugViewProgram | null = null
  let wetEdgeDeposit: WetEdgeDepositProgram | null = null
  let loss: ContextLossHandlers | null = null
  let snapshot: DocumentSnapshot | null = null
  let activeConfig: LockedStrokeConfig | null = null
  let activeTextureRef: string | null = null
  // GPU mask uploaded for the live raster constraint, if any. The
  // composite program multiplies it into the active stroke during both
  // preview and finalize so disallowed pixels never appear on screen.
  // Owned by the active stroke — created at beginActiveStroke, freed at
  // discardActiveStroke / compositeActiveStrokeIntoLayer.
  let activeMaskTexture: Texture2D | null = null
  // Phase 2 / 2B wet-pipeline brush assets, snapshotted at
  // beginActiveStroke so a host re-register or release mid-stroke
  // can't change what later splat batches sample. Mirrors the
  // engine-side AssetRegistry.fulfill swap-in-place semantics that
  // already keep the masked-source CPU path's bytes stable for the
  // duration of an in-flight stroke. Cleared at
  // discardActiveStroke / compositeActiveStrokeIntoLayer.
  let activeWetBrushTexture: Texture2D | null = null
  let activeWetBrushShapeAsset: Texture2D | null = null
  let capabilities: RendererCapabilities = {}
const materialExtensions = new Map<MaterialFamily, MaterialRendererExtension<any>>()

  const requireGL = (): WebGL2RenderingContext => {
    if (!gl) throw new Error('WebGL renderer not initialized')
    return gl
  }
  const requireLayers = (): LayerTextureStore => {
    if (!layers) throw new Error('WebGL renderer not initialized')
    return layers
  }

  // Tracks the last-seen layer list so context-loss restore can rebuild
  // persistent textures without requiring the engine to re-send attachDocument.
  const trackedLayers: Layer[] = []
  let contextLost = false

  // Cache of per-layer wet params — the K-M compositor runs on every frame
  // a wet layer is visible, but the engine only hands params in during
  // depositWetSplat/beginWetLayer. Stashing them here avoids a round-trip.
  const wetLayerParams = new Map<LayerId, ResolvedWatercolorParams>()
  const bakeWetLayerIfParamSwitch = (
    layerId: LayerId,
    nextParams: ResolvedWatercolorParams,
  ): void => {
    if (!gl || !wetSim || !kmComposite || !layers) return
    const previous = wetLayerParams.get(layerId) ?? null
    if (!wetParamsNeedFreshSurface(previous, nextParams)) return
    const wetEntry = wetSim.get(layerId)
    const layerEntry = layers.get(layerId)
    if (!wetEntry || !layerEntry || !previous) return
    const paperTex = previous.paperId && paperTextures
      ? paperTextures.get(previous.paperId)
      : null
    const paperRgba = { r: 1, g: 1, b: 1, a: 0 }
    wetEntry.displayFbo.bind()
    gl.viewport(0, 0, wetEntry.size.width, wetEntry.size.height)
    kmComposite.draw({
      pigmentA: wetEntry.pigmentA,
      substrate: layerEntry.texture,
      bakeOverSubstrate: true,
      paperRgba,
      paperTexture: paperTex,
      documentSize: wetEntry.size,
      paperScale: previous.paperScale,
      paperGrainStrength: previous.paperGrainStrength,
      pigmentDensity: previous.pigmentDensity,
    })
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, wetEntry.displayFbo.handle)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, layerEntry.framebuffer.handle)
    gl.blitFramebuffer(
      0, 0, wetEntry.size.width, wetEntry.size.height,
      0, 0, layerEntry.texture.width, layerEntry.texture.height,
      gl.COLOR_BUFFER_BIT, gl.NEAREST,
    )
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
    wetSim.clearEntry(layerId)
  }

  const rememberLayer = (layer: Layer): void => {
    const idx = trackedLayers.findIndex(l => l.id === layer.id)
    if (idx >= 0) trackedLayers[idx] = layer
    else trackedLayers.push(layer)
  }
  const forgetLayer = (id: LayerId): void => {
    const idx = trackedLayers.findIndex(l => l.id === id)
    if (idx >= 0) trackedLayers.splice(idx, 1)
  }

  const rebuildGpuResources = (): void => {
    if (!canvas) return
    // Context was lost and may now be restored by the browser. Re-acquire the
    // WebGL2 context from the same canvas and rebuild every GPU-owned surface.
    gl = acquireContext(canvas, contextOptions)
    state = new GLState(gl)
    layers = new LayerTextureStore(gl)
    active = new ActiveStrokeSurface(gl)
    scratch = new ScratchPool(gl)
    brushTextures = new BrushTextureStore(gl)
    paperTextures = new PaperTextureStore(gl)
    substrateStore = new SurfaceTextureStoreV2(gl)
    substrateProgram = createSubstrateProgram(gl)
    wetSim = new WetSimStore(gl)
    stamp = createStampProgram(gl)
    composite = createCompositeProgram(gl)
    present = createPresentProgram(gl)
    wetDeposit = createWetDepositProgram(gl)
    kmComposite = createKmCompositeProgram(gl)
    wetSeed = createWetSeedProgram(gl)
    wetDiffuse = createWetDiffuseProgram(gl)
    wetEvaporate = createWetEvaporateProgram(gl)
    wetCapillary = createWetCapillaryProgram(gl)
    wetAdvect = createWetAdvectProgram(gl)
    wetDebugView = createWetDebugViewProgram(gl)
    wetEdgeDeposit = createWetEdgeDepositProgram(gl)
    capabilities = introspectCapabilities(gl)
    if (snapshot) {
      active.ensure(snapshot.size)
      for (const layer of trackedLayers) layers.ensure(layer, snapshot.size)
    }
  }

  const renderer: DrawingRenderer = {
    initialize(c: HTMLCanvasElement) {
      if (gl) throw new Error('renderer already initialized')
      canvas = c
      gl = acquireContext(c, contextOptions)
      loss = attachLossHandlers(c)
      state = new GLState(gl)
      layers = new LayerTextureStore(gl)
      active = new ActiveStrokeSurface(gl)
      scratch = new ScratchPool(gl)
      brushTextures = new BrushTextureStore(gl)
      paperTextures = new PaperTextureStore(gl)
      substrateStore = new SurfaceTextureStoreV2(gl)
      substrateProgram = createSubstrateProgram(gl)
      wetSim = new WetSimStore(gl)
      stamp = createStampProgram(gl)
      composite = createCompositeProgram(gl)
      present = createPresentProgram(gl)
      wetDeposit = createWetDepositProgram(gl)
      kmComposite = createKmCompositeProgram(gl)
      wetSeed = createWetSeedProgram(gl)
      wetDiffuse = createWetDiffuseProgram(gl)
      wetEvaporate = createWetEvaporateProgram(gl)
      wetCapillary = createWetCapillaryProgram(gl)
      wetAdvect = createWetAdvectProgram(gl)
      wetDebugView = createWetDebugViewProgram(gl)
      wetEdgeDeposit = createWetEdgeDepositProgram(gl)
      capabilities = introspectCapabilities(gl)
      // Internal self-healing: mark all GPU-backed fields invalid on context
      // loss and rebuild them on restore. Runs BEFORE subscriber handlers so
      // subscribers observe a recovered renderer.
      loss.onLost(() => {
        contextLost = true
        // GL resources are now invalid. Drop references — we'll allocate new
        // ones after restore. We intentionally do NOT call GL deletes because
        // the lost context silently ignores them and could surface errors on
        // some drivers.
        stamp = null; composite = null; present = null
        wetDeposit = null; kmComposite = null
        wetSeed = null; wetDiffuse = null; wetEvaporate = null
        wetCapillary = null; wetAdvect = null; wetDebugView = null
        wetEdgeDeposit = null
        layers = null; active = null; scratch = null; brushTextures = null
        paperTextures = null; substrateStore = null; substrateProgram = null
        wetSim = null
        // Active-stroke asset snapshots reference textures that just
        // got invalidated; null them out so the next deposit batch
        // doesn't try to bind a dangling handle if a stroke was in
        // flight when the context was lost.
        activeWetBrushTexture = null
        activeWetBrushShapeAsset = null
        state = null; gl = null
      })
      loss.onRestored(() => {
        if (!contextLost) return
        rebuildGpuResources()
        contextLost = false
      })
    },
    dispose() {
      stamp?.dispose(); stamp = null
      composite?.dispose(); composite = null
      present?.dispose(); present = null
      wetDeposit?.dispose(); wetDeposit = null
      kmComposite?.dispose(); kmComposite = null
      wetSeed?.dispose(); wetSeed = null
      wetDiffuse?.dispose(); wetDiffuse = null
      wetEvaporate?.dispose(); wetEvaporate = null
      wetCapillary?.dispose(); wetCapillary = null
      wetAdvect?.dispose(); wetAdvect = null
      wetDebugView?.dispose(); wetDebugView = null
      wetEdgeDeposit?.dispose(); wetEdgeDeposit = null
      layers?.disposeAll(); layers = null
      active?.dispose(); active = null
      if (activeMaskTexture && gl) disposeTexture(gl, activeMaskTexture)
      activeMaskTexture = null
      scratch?.dispose(); scratch = null
      brushTextures?.disposeAll(); brushTextures = null
      paperTextures?.disposeAll(); paperTextures = null
      substrateStore?.disposeAll(); substrateStore = null
      substrateProgram?.dispose(); substrateProgram = null
      wetSim?.disposeAll(); wetSim = null
      loss?.dispose(); loss = null
      state?.reset(); state = null
      gl = null
      canvas = null
      snapshot = null
      capabilities = {}
      trackedLayers.length = 0
      contextLost = false
    },

    getCapabilities(): RendererCapabilities {
      return capabilities
    },

    get materialCapabilities(): ReadonlyMap<MaterialCapabilityKey, boolean> {
      const map = new Map<MaterialCapabilityKey, boolean>()
      map.set(WATERCOLOR_CAPABILITIES.CONSTRAINED_STROKES, true)
      map.set(WATERCOLOR_CAPABILITIES.TEXTURED_SPLAT_DEPOSIT, true)
      map.set(WATERCOLOR_CAPABILITIES.PER_PIXEL_PAINT_SOURCE, true)
      map.set(WATERCOLOR_CAPABILITIES.PAPER_TEXTURE, true)
      return map
    },

    registerMaterialExtension(ext: MaterialRendererExtension<any>): void {
      materialExtensions.set(ext.family, ext)
    },

    getMaterialExtension<F extends MaterialFamily>(family: F): MaterialRendererExtension<F> | null {
      return (materialExtensions.get(family) as MaterialRendererExtension<F> | undefined) ?? null
    },

    getMemoryStats(): RendererMemoryStats {
      const layerStats = layers?.stats() ?? { count: 0, totalBytes: 0 }
      const activeStats = active?.stats() ?? { hasTexture: false, bytes: 0 }
      const scratchStats = scratch?.stats() ?? { slotCount: 0, totalBytes: 0 }
      const brushStats = brushTextures?.stats() ?? { count: 0, totalBytes: 0 }
      const paperStats = paperTextures?.stats() ?? { count: 0, totalBytes: 0 }
      const wetStats = wetSim?.stats() ?? { count: 0, totalBytes: 0 }
      return {
        layerTextureBytes: layerStats.totalBytes,
        layerCount: layerStats.count,
        activeStrokeBytes: activeStats.bytes,
        scratchPoolBytes: scratchStats.totalBytes,
        scratchSlotCount: scratchStats.slotCount,
        brushTextureBytes: brushStats.totalBytes,
        brushTextureCount: brushStats.count,
        paperTextureBytes: paperStats.totalBytes,
        paperTextureCount: paperStats.count,
        wetSimBytes: wetStats.totalBytes,
        wetSimLayerCount: wetStats.count,
      }
    },

    attachDocument(s) {
      // Guard against use before initialize(), but tolerate the context-lost
      // window where gl is temporarily null. Non-rendering document ops
      // (setLayerVisible, reorderLayer, undo/redo paths that end in
      // emitChanged → attachDocument) must not throw between a
      // webglcontextlost event and its restore. The snapshot we store here
      // is picked up by rebuildGpuResources on restore to re-ensure the
      // active surface.
      if (!canvas) throw new Error('WebGL renderer not initialized')
      snapshot = s
      active?.ensure(s.size)
    },
    detachDocument() {
      layers?.disposeAll()
      active?.dispose()
      if (activeMaskTexture && gl) disposeTexture(gl, activeMaskTexture)
      activeMaskTexture = null
      wetSim?.disposeAll()
      trackedLayers.length = 0
      snapshot = null
    },

    resizeDocument(size: Size) {
      if (!gl || !layers || !active) return
      if (snapshot) snapshot = { ...snapshot, size }
      // Layer textures resize via ensure(layer, size) on the next ensure call
      // issued by the engine; here we take the direct path so any existing
      // entries are reallocated eagerly and in one pass.
      layers.resizeAll(size)
      active.ensure(size)
    },

    ensureLayerTexture(layer: Layer, size: Size) {
      requireLayers().ensure(layer, size)
      rememberLayer(layer)
    },
    releaseLayerTexture(id: LayerId) {
      layers?.release(id)
      wetSim?.release(id)
      wetLayerParams.delete(id)
      forgetLayer(id)
    },

    registerBrushTexture(assetRef: string, source: BrushTextureSource) {
      if (!brushTextures) throw new Error('WebGL renderer not initialized')
      brushTextures.register(assetRef, source)
    },
    releaseBrushTexture(assetRef: string) {
      brushTextures?.release(assetRef)
    },

    registerPaperTexture(paperId: string, source: BrushTextureSource) {
      if (!paperTextures) throw new Error('WebGL renderer not initialized')
      paperTextures.register(paperId, source)
    },
    releasePaperTexture(paperId: string) {
      paperTextures?.release(paperId)
    },

    registerSurfaceTexture(surfaceId: string, source: SurfaceSource) {
      if (!substrateStore) throw new Error('WebGL renderer not initialized')
      if (source.kind === 'procedural') {
        const seed = (() => {
          let hash = 0
          for (let i = 0; i < surfaceId.length; i++) {
            const char = surfaceId.charCodeAt(i)
            hash = ((hash << 5) - hash + char) | 0
          }
          return hash >>> 0
        })()
        const pixels = source.generator(source.width, source.height, seed)
        const rgba = new Uint8Array(pixels.length)
        for (let i = 0; i < pixels.length; i++) {
          rgba[i] = Math.max(0, Math.min(255, Math.round(pixels[i]! * 255)))
        }
        substrateStore.register(surfaceId, { kind: 'rgba', width: source.width, height: source.height, pixels: rgba })
      } else {
        substrateStore.register(surfaceId, source as BrushTextureSource)
      }
    },
    releaseSurfaceTexture(surfaceId: string) {
      // v2 store tracks textures only; no separate release method needed
    },

    setActiveSubstrate(surfaceId: string | null, tint: { readonly r: number; readonly g: number; readonly b: number; readonly a: number }) {
      activeSubstrateId = surfaceId
      activeSubstrateTint = tint
    },

    beginActiveStroke(_strokeId: StrokeId, config: LockedStrokeConfig) {
      activeConfig = config
      // Tier gating in lock-config already strips `texture` on low tiers —
      // but we still defensively verify the feature flag before binding.
      activeTextureRef = texturesEnabledForTier(config.performanceTier)
        ? (config.brush.texture?.assetRef ?? null)
        : null
      // Drop any leftover mask from a previous stroke. Multi-touch hosts
      // currently get one mask slot — this matches `activeConfig` already
      // being a single field, not a map.
      if (activeMaskTexture && gl) {
        disposeTexture(gl, activeMaskTexture)
        activeMaskTexture = null
      }
      // Snapshot the wet-pipeline brush assets (Phase 2 texture +
      // custom-tip shape) at stroke start so a host re-register or
      // release mid-stroke can't change what later splat batches
      // sample. The `BrushTextureStore.register` path disposes the
      // old GPU texture before uploading the new bytes; without this
      // snapshot, a non-trivial re-register mid-stroke would have
      // earlier and later splats sampling different alpha. Mirrors
      // the engine-side AssetRegistry.fulfill swap-in-place
      // semantics that already keep the masked-source CPU path's
      // bytes stable for the duration of an in-flight stroke.
      const wetBrushTextureRef = config.brush.material?.family === 'watercolor'
        ? (config.brush.texture?.assetRef ?? null)
        : null
      activeWetBrushTexture = wetBrushTextureRef && brushTextures
        ? brushTextures.get(wetBrushTextureRef)
        : null
      const wetShapeRef = config.brush.material?.family === 'watercolor'
        && config.brush.shape.kind === 'custom'
        ? (config.brush.shape.assetRef ?? null)
        : null
      activeWetBrushShapeAsset = wetShapeRef && brushTextures
        ? brushTextures.get(wetShapeRef)
        : null
      if (!snapshot || !active) return
      active.ensure(snapshot.size)
      active.clear()
      // Upload the resolved mask once so the composite pass can multiply
      // it into both preview and finalize blits with no per-frame
      // CPU work.
      const rc = config.resolvedConstraint
      if (rc.kind === 'mask' && gl &&
          rc.width === snapshot.size.width &&
          rc.height === snapshot.size.height) {
        // `mode` decides which side of the mask is paintable. The
        // shader expects a 1-byte-per-pixel "1 = paint allowed" buffer,
        // so flip the source for outside-mode constraints here once
        // and the GPU treats every constraint identically.
        const allow = new Uint8Array(rc.data.length)
        if (rc.mode === 'outside') {
          for (let i = 0; i < rc.data.length; i++) allow[i] = rc.data[i] ? 0 : 1
        } else {
          allow.set(rc.data)
        }
        activeMaskTexture = createMaskTexture2DFromBinary(
          gl, rc.width, rc.height, allow,
        )
      }
    },
    drawStamps(_strokeId: StrokeId, stamps: readonly StampCommand[]) {
      if (!gl || !active || !stamp) return
      if (!snapshot) return
      active.bind()
      gl.viewport(0, 0, snapshot.size.width, snapshot.size.height)
      const texture = activeTextureRef && brushTextures ? brushTextures.get(activeTextureRef) : null
      const textureScale = activeConfig?.brush.texture?.scale ?? 1
      const textureKind = activeConfig?.brush.texture?.kind
      const textureMapping = activeConfig?.brush.texture?.mapping
      const shapeKind = activeConfig?.brush.shape.kind
      // Asset-backed shape ('custom' kind). Same store as pattern textures —
      // the brush definition decides whether an assetRef is a shape mask or
      // a pattern source.
      const shapeAssetRef = activeConfig?.brush.shape.assetRef
      const shapeAsset =
        shapeKind === 'custom' && shapeAssetRef && brushTextures
          ? brushTextures.get(shapeAssetRef)
          : null
      stamp.draw(stamps, {
        documentSize: snapshot.size,
        hardness: activeConfig?.brush.shape.hardness ?? 0.4,
        texture,
        shapeAsset,
        textureScale,
        ...(shapeKind !== undefined ? { shapeKind } : {}),
        ...(textureKind !== undefined ? { textureKind } : {}),
        ...(textureMapping !== undefined ? { textureMapping } : {}),
      })
    },
    compositeActiveStrokeIntoLayer(_strokeId: StrokeId, layerId: LayerId) {
      if (!gl || !active || !composite) return
      if (!snapshot) return
      const layers2 = requireLayers()
      if (!layers2.bindFramebufferFor(layerId)) return
      gl.viewport(0, 0, snapshot.size.width, snapshot.size.height)
      // Resolved blend mode wins when the stroke explicitly carries one
      // (erase always; brushes that declare composite.blendMode). For plain
      // paint strokes the layer's own blend mode still drives composition so
      // a multiply layer keeps stacking via multiply.
      const resolved = activeConfig?.resolvedBlendMode ?? 'normal'
      const blendMode: BlendMode = resolved !== 'normal'
        ? resolved
        : (layers2.get(layerId)?.layer.blendMode ?? 'normal')
      const strokeOpacity = activeConfig?.brush.composite?.strokeOpacity ?? 1
      composite.blit(active.getTexture(), strokeOpacity, blendMode, activeMaskTexture)
      activeConfig = null
      activeTextureRef = null
      activeWetBrushTexture = null
      activeWetBrushShapeAsset = null
      if (activeMaskTexture && gl) {
        disposeTexture(gl, activeMaskTexture)
        activeMaskTexture = null
      }
    },
    discardActiveStroke(_strokeId: StrokeId) {
      active?.clear()
      activeConfig = null
      activeTextureRef = null
      activeWetBrushTexture = null
      activeWetBrushShapeAsset = null
      if (activeMaskTexture && gl) {
        disposeTexture(gl, activeMaskTexture)
        activeMaskTexture = null
      }
    },
    previewPaintSourceStrokeTiles(
      _strokeId: StrokeId,
      tiles: readonly { tileX: number; tileY: number; tileSize: number; pixels: Uint8Array }[],
    ) {
      if (!gl || !active || !snapshot) return
      // Upload tile pixels directly into the active stroke surface so
      // presentScene's existing active-preview composite path picks
      // them up — no separate preview texture, no extra blit. The
      // engine guarantees tiles are tile-grid aligned, carry the
      // same colored bytes the finalize step will commit, and follow
      // the engine's y-up tile byte convention so we can hand them
      // straight to texSubImage2D without flipping.
      active.ensure(snapshot.size)
      const tex = active.getTexture()
      const gl2 = gl
      gl2.bindTexture(gl2.TEXTURE_2D, tex.handle)
      gl2.pixelStorei(gl2.UNPACK_FLIP_Y_WEBGL, false)
      for (const t of tiles) {
        const region = clampTileRegion(t.tileX, t.tileY, t.tileSize, tex.width, tex.height)
        if (!region) continue
        if (region.w === t.tileSize && region.h === t.tileSize && region.xOff === 0 && region.yOff === 0) {
          gl2.texSubImage2D(
            gl2.TEXTURE_2D, 0, region.x, region.y, region.w, region.h,
            gl2.RGBA, gl2.UNSIGNED_BYTE, t.pixels,
          )
          continue
        }
        // Partial tile at the document edge — copy only the in-bounds
        // rows (yOff is the FBO-bottom offset, matching writeLayerTile).
        const stride = region.w * 4
        const sub = new Uint8Array(region.w * region.h * 4)
        for (let row = 0; row < region.h; row++) {
          const srcStart = ((region.yOff + row) * t.tileSize + region.xOff) * 4
          const dstStart = row * stride
          sub.set(t.pixels.subarray(srcStart, srcStart + stride), dstStart)
        }
        gl2.texSubImage2D(
          gl2.TEXTURE_2D, 0, region.x, region.y, region.w, region.h,
          gl2.RGBA, gl2.UNSIGNED_BYTE, sub,
        )
      }
    },

    beginWetLayer(layerId: LayerId, params: ResolvedWatercolorParams) {
      if (!gl || !wetSim || !snapshot) return
      if (!wetSim.isSupported()) return
      bakeWetLayerIfParamSwitch(layerId, params)
      wetSim.ensure(layerId, snapshot.size)
      wetLayerParams.set(layerId, params)
    },

    endWetLayer(_layerId: LayerId) {
      // Phase 1: nothing to do. Phase 3 will flush any pending sim tick state.
    },

    depositWetSplat(layerId: LayerId, splats: readonly WetSplatCommand[], params: ResolvedWatercolorParams) {
      if (splats.length === 0) return
      if (!gl || !wetSim || !wetDeposit || !snapshot) return
      bakeWetLayerIfParamSwitch(layerId, params)
      const entry = wetSim.ensure(layerId, snapshot.size)
      if (!entry) return
      wetLayerParams.set(layerId, params)
      // Phase 3 — paper texture is sampled from the dedicated paper
      // registry (`registerPaperTexture`), not the brush registry.
      // The wet-deposit shader gates on `u_paperReady`, so an
      // unregistered or sentinel `'none'` id binds null and the
      // shader's paper modulation block stays a no-op.
      const paperTexture = params.paperId && paperTextures
        ? paperTextures.get(params.paperId)
        : null
      // Read the real stamp hardness from the active stroke's locked config.
      // Previous versions hardcoded 0.55 here, which made every watercolor
      // stroke land with a soft edge no matter what the brush declared —
      // and because soft stamps at tight spacing overlap with partial-
      // coverage transition zones, the K-M compositor's alpha curve
      // amplified the per-stamp pattern into visible interior mottling.
      const hardness = activeConfig?.brush.shape.hardness ?? 0.55

      // Snapshot pigmentA → pigmentB before the deposit batch. Two
      // consumers need this:
      //   1. Deposit shader's pickup path (when params.pickup > 0) reads
      //      prior-batch K/mass without feedback from binding pigmentA
      //      as both sampler and render target.
      //   2. Seed shader reads (pigmentA, pigmentB) and ramps wetness on
      //      the MASS DELTA. Without the snapshot the seed was a
      //      fullscreen pass over accumulated mass, which rewetted every
      //      earlier stroke on the layer whenever a new batch landed —
      //      the exact "I drew stroke 2 on the other side and stroke 1
      //      changed" bug.
      // So snapshot unconditionally. Same-format float copy via
      // blitFramebuffer, same cost as the previous conditional path.
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, entry.pigmentAFbo.handle)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, entry.pigmentBFbo.handle)
      gl.blitFramebuffer(
        0, 0, entry.size.width, entry.size.height,
        0, 0, entry.size.width, entry.size.height,
        gl.COLOR_BUFFER_BIT, gl.NEAREST,
      )
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)

      // Rewetting reads the layer's existing RGBA8 — dry pigment the brush
      // can lift back into the wet simulation. Null when rewetting is off
      // so the shader's substrate branch short-circuits.
      const layerEntry = layers?.get(layerId)
      const substrate = params.rewetting > 0.001 && layerEntry ? layerEntry.texture : null

      // Phase 2 brush coverage. Procedural texture kinds need no
      // asset; custom shape / texture kinds require a registered
      // asset and the engine resolves both at lock time, so anything
      // that reaches here has either been validated or fall-through
      // analytic (built-in shape + 'none' texture).
      //
      // Asset handles come from the per-stroke snapshots taken at
      // beginActiveStroke, NOT from a fresh per-batch lookup against
      // the BrushTextureStore. The per-stroke snapshot freezes
      // whichever GPU texture the store held at stroke start so a
      // host re-register / release mid-stroke cannot change what
      // later splat batches sample (see
      // `wet-deposit-asset-snapshot.test.ts`).
      const brushTex = activeConfig?.brush.texture
      const brushTextureAsset = activeWetBrushTexture
      const shapeKind = activeConfig?.brush.shape.kind
      const shapeAsset = shapeKind === 'custom' ? activeWetBrushShapeAsset : null
      const brushCoverage = (brushTex && brushTex.kind !== 'none') || shapeKind === 'custom'
        ? {
            ...(shapeKind !== undefined ? {
              shape: { kind: shapeKind, asset: shapeAsset ?? null },
            } : {}),
            ...(brushTex && brushTex.kind !== 'none' ? {
              texture: {
                kind: brushTex.kind,
                mapping: brushTex.mapping,
                scale: brushTex.scale ?? 1,
                rotation: brushTex.rotation ?? 0,
                opacity: 1,
                asset: brushTextureAsset ?? null,
              },
            } : {}),
          }
        : null

      // Phase 2B — per-pixel pigment atlas. When every splat in the
      // batch carries a `pigmentFootprint` (the engine emits them
      // uniformly per stroke, gated on
      // `supportsPerPixelWetPaintSourceDeposit`), pack them into one
      // tall RGBA8 atlas and hand it to the deposit program. The
      // shader samples by (localUv.x, (splatIdx + localUv.y) /
      // batchCount) to look up each fragment's pigment color.
      const firstFootprint = splats[0]?.pigmentFootprint
      let pigmentAtlas: import('./gl/texture.js').Texture2D | null = null
      let pigmentAtlasTileSize = 0
      if (firstFootprint) {
        pigmentAtlasTileSize = firstFootprint.width
        const tile = pigmentAtlasTileSize
        const atlasW = tile
        const atlasH = tile * splats.length
        const atlasBuf = new Uint8Array(atlasW * atlasH * 4)
        let writeOk = true
        for (let i = 0; i < splats.length; i++) {
          const fp = splats[i]!.pigmentFootprint
          if (!fp || fp.width !== tile || fp.height !== tile) {
            writeOk = false
            break
          }
          atlasBuf.set(fp.pixels, i * tile * tile * 4)
        }
        if (writeOk) {
          pigmentAtlas = createTexture2D(gl, atlasW, atlasH, atlasBuf)
        }
      }

      entry.pigmentAFbo.bind()
      gl.viewport(0, 0, entry.size.width, entry.size.height)
      wetDeposit.draw(splats, {
        documentSize: snapshot.size,
        hardness,
        paperTexture: paperTexture ?? null,
        paperScale: params.paperScale,
        paperGrainStrength: params.paperGrainStrength,
        // Always hand the snapshot; the deposit shader's pickup branch
        // short-circuits internally when u_pickup < 0.001.
        previousPigment: entry.pigmentB,
        substrate,
        pickup: params.pickup,
        rewetting: params.rewetting,
        pigmentStaining: params.pigmentStaining,
        // Raster constraint, if the active stroke locked one. The
        // shader multiplies deposit mass by the mask sample so
        // pigment never lands outside the mask. wetMap then stays
        // zero outside, which keeps diffusion + capillary from
        // spreading across the boundary in subsequent ticks.
        mask: activeMaskTexture,
        brushCoverage,
        pigmentAtlas,
        pigmentAtlasBatchCount: splats.length,
        pigmentAtlasTileSize,
      })
      // Atlas textures are single-use per batch — dispose immediately
      // so we don't accumulate GPU memory across many deposit calls.
      if (pigmentAtlas) {
        disposeTexture(gl, pigmentAtlas)
      }
      // Seed wetMap from the mass DELTA (pigmentA - pigmentB snapshot)
      // so only texels this batch actually painted receive the current
      // brush's wetness / flow. MAX blend still lets overlapping
      // wet-on-wet strokes accumulate, but earlier strokes on a
      // different part of the layer stay at their existing wetness.
      if (wetSeed) {
        entry.wetMapFbo.bind()
        gl.viewport(0, 0, entry.size.width, entry.size.height)
        wetSeed.draw({
          pigmentA: entry.pigmentA,
          previousPigment: entry.pigmentB,
          wetness: params.wetness,
          flow: params.flow,
          // Phase 4 polish — sheet-scope absorbency drives the R vs G
          // balance of the wetness seed. 0.5 (the resolver default)
          // reproduces the prior baseline byte-for-byte.
          absorbency: params.absorbency,
        })
      }
    },

    tickWetSimulation(layerId: LayerId, dtMs: number, params: ResolvedWatercolorParams) {
      if (!gl || !wetSim || !wetDiffuse || !wetEvaporate) return
      const entry = wetSim.get(layerId)
      if (!entry) return

      const texelSize = { x: 1 / entry.size.width, y: 1 / entry.size.height }
      const paperTex = params.paperId && paperTextures
        ? paperTextures.get(params.paperId)
        : null
      const cellMode = params.cellMode === 'geometric' ? 1 : 0

      // 1. Capillary: update the velocity field from paper-height gradient,
      //    wetness gradient, and damping. Reads velocityA + wetMap + paper,
      //    writes velocityB, swaps so velocityA holds the new state.
      //    capillaryGain scales with bleed (higher bleed → more flow into
      //    paper valleys); backrunStrength is the dedicated param that
      //    produces Curtis's "cauliflower" at drying-edge boundaries.
      if (wetCapillary && (params.bleed > 0.001 || params.backrunStrength > 0.001)) {
        entry.velocityBFbo.bind()
        gl.viewport(0, 0, entry.size.width, entry.size.height)
        wetCapillary.draw({
          velocity: entry.velocityA,
          wetMap: entry.wetMap,
          paperTexture: paperTex,
          texelSize,
          documentSize: entry.size,
          paperScale: params.paperScale,
          damping: 0.92,
          // Smaller capillary gain so the fluid-dynamics pass stays
          // subordinate to the diffusion one — advect displaces along
          // a few texels per tick, diffusion handles the rest.
          capillaryGain: params.bleed * 0.7,
          // Slightly lower backrun scale (was 0.6) to prevent the
          // center-pooling bias common presets were developing — the
          // outward water-spread term now shares the load so the
          // perceived bloom strength at u_backrunStrength = 1.0 is
          // unchanged while quiescent presets spend less pigment time
          // migrating inward.
          backrunStrength: params.backrunStrength * 0.45,
          cellMode,
          cellThreshold: params.cellThreshold,
          cellSoftness: params.cellSoftness,
          cellScale: params.cellScale,
          cellDepth: params.cellDepth,
          paperTooth: params.paperTooth,
          surfaceTension: params.surfaceTension,
          dtMs,
        })
        wetSim.swapVelocity(layerId)

        // 2. Advect: semi-Lagrangian back-trace pigmentA along velocityA,
        //    write to pigmentB, swap. Without a live velocity field this
        //    pass is a no-op, so it's inside the same guard.
        if (wetAdvect) {
          entry.pigmentBFbo.bind()
          gl.viewport(0, 0, entry.size.width, entry.size.height)
          wetAdvect.draw({
            pigmentA: entry.pigmentA,
            velocity: entry.velocityA,
            wetMap: entry.wetMap,
            texelSize,
            cellMode,
            cellThreshold: params.cellThreshold,
            cellSoftness: params.cellSoftness,
            cellDepth: params.cellDepth,
            dtMs,
          })
          wetSim.swapPigment(layerId)
        }
      }

      // 3. Diffusion: N Jacobi iterations per tick, ping-ponging pigmentA
      //    <-> B. Two iterations per frame keeps the spread visible without
      //    drowning the silhouette inside one frame.
      const iterations = 2
      const diffuseRate = params.bleed
      for (let i = 0; i < iterations; i++) {
        entry.pigmentBFbo.bind()
        gl.viewport(0, 0, entry.size.width, entry.size.height)
        wetDiffuse.draw({
          pigmentA: entry.pigmentA,
          wetMap: entry.wetMap,
          texelSize,
          diffuseRate,
          capillaryRadius: params.capillaryRadius,
          cellMode,
          cellThreshold: params.cellThreshold,
          cellSoftness: params.cellSoftness,
          cellScale: params.cellScale,
          cellDepth: params.cellDepth,
        })
        wetSim.swapPigment(layerId)
      }

      // 3b. Front-coupled pigment deposition. The receding wet front
      //     physically drags suspended pigment to the silhouette; this
      //     pass reads pigmentA + wetMap and writes a slightly higher
      //     mass into pigmentB at texels where the wetness gradient
      //     peaks. Unlike the old edge-darkening path (a drying-rate
      //     bias in the evaporate shader), this bumps the actual pigment
      //     silhouette so the rim tracks visible mass, not the wetMap.
      if (wetEdgeDeposit && (params.edgeDarkening > 0.001 || params.granulation > 0.001)) {
        entry.pigmentBFbo.bind()
        gl.viewport(0, 0, entry.size.width, entry.size.height)
        wetEdgeDeposit.draw({
          pigmentA: entry.pigmentA,
          wetMap: entry.wetMap,
          paperTexture: paperTex,
          texelSize,
          documentSize: entry.size,
          paperScale: params.paperScale,
          edgeDarkening: params.edgeDarkening,
          // rimIntensity scales the per-pass mass-boost cap directly;
          // rimWidth is the smoothstep upper bound on the wetness-
          // gradient magnitude. Both promoted to the brush schema in
          // place of the previous hardcoded 1.0 / 0.18 so presets and
          // power users can tune rim ceiling vs band width.
          rimIntensity: params.rimIntensity,
          rimWidth: params.rimWidth,
          granulation: params.granulation,
          dtMs,
        })
        wetSim.swapPigment(layerId)
      }

      // 4. Evaporate: render into pigmentB (stale after diffusion) as a
      //    same-format scratch, then blit → wetMap.
      entry.pigmentBFbo.bind()
      gl.viewport(0, 0, entry.size.width, entry.size.height)
      wetEvaporate.draw({
        wetMap: entry.wetMap,
        dryingRate: params.dryingRate,
        edgeDarkening: params.edgeDarkening,
        // Phase 4 polish — a wetter wash takes longer to settle. At
        // dilution = 0 the evaporate pass matches the legacy decay
        // curve byte-for-byte; at dilution = 1 the decay halves so a
        // soft wash settles over ~10s instead of ~5s.
        dilution: params.dilution,
        texelSize,
        dtMs,
      })
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, entry.pigmentBFbo.handle)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, entry.wetMapFbo.handle)
      gl.blitFramebuffer(
        0, 0, entry.size.width, entry.size.height,
        0, 0, entry.size.width, entry.size.height,
        gl.COLOR_BUFFER_BIT, gl.NEAREST,
      )
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
    },

    bakeDryWetLayer(layerId: LayerId) {
      if (!gl || !wetSim || !kmComposite || !layers || !composite) return
      const wetEntry = wetSim.get(layerId)
      if (!wetEntry) return
      const layerEntry = layers.get(layerId)
      if (!layerEntry) return
      // Bake the K-M output into the layer's RGBA8 so the standard
      // tile-delta history, export, and compositor paths treat it like a
      // normal stroke. Critically, the K-M call here MUST use the same
      // resolved per-layer wet params that the per-frame compositor uses
      // — passing nothing here meant density / paper grain / paper scale
      // all silently fell back to defaults at bake time, so visual-test
      // sweeps for those settings looked identical no matter what the
      // tile selected. Pull from the per-layer cache populated by
      // depositWetSplat / beginWetLayer.
      const wetParams = wetLayerParams.get(layerId) ?? null
      const paperTex = wetParams?.paperId && paperTextures
        ? paperTextures.get(wetParams.paperId)
        : null
      const paperRgba = { r: 1, g: 1, b: 1, a: 0 }
      wetEntry.displayFbo.bind()
      gl.viewport(0, 0, wetEntry.size.width, wetEntry.size.height)
      kmComposite.draw({
        pigmentA: wetEntry.pigmentA,
        substrate: layerEntry.texture,
        bakeOverSubstrate: true,
        paperRgba,
        paperTexture: paperTex,
        documentSize: wetEntry.size,
        ...(wetParams?.paperScale !== undefined ? { paperScale: wetParams.paperScale } : {}),
        ...(wetParams?.paperGrainStrength !== undefined ? { paperGrainStrength: wetParams.paperGrainStrength } : {}),
        ...(wetParams?.pigmentDensity !== undefined ? { pigmentDensity: wetParams.pigmentDensity } : {}),
      })
      // Same-format pure copy of displayRGBA → layer texture via
      // blitFramebuffer. composite.blit re-enables premul 'over' blending
      // in setBlendForMode, which over-brightens already-present layer
      // pixels (a passthrough K-M output of (col, 0.5) blitted over
      // (col, 0.5) gave col·1.5 instead of col, so paper-grain valleys
      // got lifted back to opaque). blitFramebuffer skips the shader
      // entirely and copies bytes 1:1.
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, wetEntry.displayFbo.handle)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, layerEntry.framebuffer.handle)
      gl.blitFramebuffer(
        0, 0, wetEntry.size.width, wetEntry.size.height,
        0, 0, layerEntry.texture.width, layerEntry.texture.height,
        gl.COLOR_BUFFER_BIT, gl.NEAREST,
      )
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
      wetSim.clearEntry(layerId)
    },

    bakeWetDebugView(layerId: LayerId, channel: WetDebugViewChannel) {
      if (!gl || !wetSim || !wetDebugView || !layers) return
      const wetEntry = wetSim.get(layerId)
      if (!wetEntry) return
      const layerEntry = layers.get(layerId)
      if (!layerEntry) return
      const wetParams = wetLayerParams.get(layerId) ?? null
      wetEntry.displayFbo.bind()
      gl.viewport(0, 0, wetEntry.size.width, wetEntry.size.height)
      wetDebugView.draw({
        wetMap: wetEntry.wetMap,
        velocity: wetEntry.velocityA,
        pigmentA: wetEntry.pigmentA,
        texelSize: { x: 1 / wetEntry.size.width, y: 1 / wetEntry.size.height },
        channel,
        edgeDarkening: wetParams?.edgeDarkening ?? 0,
      })
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, wetEntry.displayFbo.handle)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, layerEntry.framebuffer.handle)
      gl.blitFramebuffer(
        0, 0, wetEntry.size.width, wetEntry.size.height,
        0, 0, layerEntry.texture.width, layerEntry.texture.height,
        gl.COLOR_BUFFER_BIT, gl.NEAREST,
      )
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
      wetSim.clearEntry(layerId)
    },

    isWetLayer(layerId: LayerId): boolean {
      return wetSim?.has(layerId) ?? false
    },

    discardWetLayer(layerId: LayerId) {
      wetSim?.clearEntry(layerId)
    },

    readLayerTile(layerId: LayerId, tileX: number, tileY: number, tileSize: number) {
      const out = new Uint8Array(tileSize * tileSize * 4)
      const layers2 = requireLayers()
      const entry = layers2.get(layerId)
      if (!entry) return out
      if (!layers2.bindFramebufferFor(layerId)) return out
      // Tile coords are doc-y (y-down) but the FBO is y-up. Convert and clamp
      // to FBO bounds — partial tiles at the doc edges produce negative or
      // out-of-bounds rectangles otherwise. Out-of-bounds pixels in the buffer
      // stay zero, which matches the cleared-layer baseline.
      const region = clampTileRegion(tileX, tileY, tileSize, entry.texture.width, entry.texture.height)
      if (!region) return out
      const gl2 = requireGL()
      if (region.w === tileSize && region.h === tileSize && region.xOff === 0 && region.yOff === 0) {
        gl2.readPixels(region.x, region.y, region.w, region.h, gl2.RGBA, gl2.UNSIGNED_BYTE, out)
        return out
      }
      const tmp = new Uint8Array(region.w * region.h * 4)
      gl2.readPixels(region.x, region.y, region.w, region.h, gl2.RGBA, gl2.UNSIGNED_BYTE, tmp)
      const stride = region.w * 4
      for (let row = 0; row < region.h; row++) {
        const srcStart = row * stride
        const dstStart = ((region.yOff + row) * tileSize + region.xOff) * 4
        out.set(tmp.subarray(srcStart, srcStart + stride), dstStart)
      }
      return out
    },
    writeLayerTile(layerId: LayerId, tileX: number, tileY: number, tileSize: number, pixels: Uint8Array) {
      const layers2 = requireLayers()
      const entry = layers2.get(layerId)
      if (!entry) return
      const region = clampTileRegion(tileX, tileY, tileSize, entry.texture.width, entry.texture.height)
      if (!region) return
      const gl2 = requireGL()
      gl2.bindTexture(gl2.TEXTURE_2D, entry.texture.handle)
      if (region.w === tileSize && region.h === tileSize && region.xOff === 0 && region.yOff === 0) {
        gl2.texSubImage2D(gl2.TEXTURE_2D, 0, region.x, region.y, region.w, region.h, gl2.RGBA, gl2.UNSIGNED_BYTE, pixels)
        return
      }
      const stride = region.w * 4
      const sub = new Uint8Array(region.w * region.h * 4)
      for (let row = 0; row < region.h; row++) {
        const srcStart = ((region.yOff + row) * tileSize + region.xOff) * 4
        const dstStart = row * stride
        sub.set(pixels.subarray(srcStart, srcStart + stride), dstStart)
      }
      gl2.texSubImage2D(gl2.TEXTURE_2D, 0, region.x, region.y, region.w, region.h, gl2.RGBA, gl2.UNSIGNED_BYTE, sub)
    },

    presentScene(viewport: ViewportTransform, vpState: ViewportState) {
      if (!gl || !canvas || !snapshot || !present || !active || !composite || !scratch) return
      const dpr = vpState.devicePixelRatio
      const w = Math.round(vpState.viewportSize.width * dpr)
      const h = Math.round(vpState.viewportSize.height * dpr)
      if (canvas.width !== w) canvas.width = w
      if (canvas.height !== h) canvas.height = h
      const bg = snapshot.background
      const dprScaled: AffineMatrix = {
        a: viewport.matrix.a * dpr, b: viewport.matrix.b * dpr,
        c: viewport.matrix.c * dpr, d: viewport.matrix.d * dpr,
        tx: viewport.matrix.tx * dpr, ty: viewport.matrix.ty * dpr,
      }
      const presentationViewportSize = { width: w, height: h }
      const layers2 = requireLayers()
      const presentRef = present
      const activeRef = active
      const compositeRef = composite
      const scratchRef = scratch
      const snapshotRef = snapshot
      const glRef = gl
      // Two-phase preview/commit: the active stroke overlays the target layer
      // at its finalized stroke opacity so the preview looks identical to the
      // committed result. Without this, any strokeOpacity < 1 pops on release.
      //
      // PaintSource strokes already bake strokeOpacity into the colored tiles
      // they upload (the same bytes finalize commits), so the preview blit
      // uses opacity 1 to avoid the double-apply that would dim the preview
      // relative to the final commit.
      const isPaintSourceStroke = activeConfig?.resolvedPaint != null
      const activeStrokeOpacity = isPaintSourceStroke
        ? 1
        : (activeConfig?.brush.composite?.strokeOpacity ?? 1)
      const activeLayerId = activeConfig?.targetLayerId ?? null
      // Plan section 4 — subtree composition. For each child in a group's
      // children list, composite into the bound framebuffer. If we encounter a
      // nested group, recurse into its own scratch target first, then
      // composite the result at the group boundary using the group's opacity
      // and blend mode.
      const renderSubtreeIntoBound = (childIds: readonly LayerId[]): void => {
        for (const childId of childIds) {
          const child = snapshotRef.layers.find(l => l.id === childId)
          if (!child) continue
          const isActiveTarget = child.id === activeLayerId
          if (!child.visible) {
            // Hidden target still emits a preview at its slot — consistent
            // with existing top-level behavior.
            if (isActiveTarget) drawActivePreviewComposite(child.opacity)
            continue
          }
          if (child.kind === 'group') {
            const slot = scratchRef.acquire(snapshotRef.size)
            // Update currentBoundFramebuffer before recursion so any wet
            // layer encountered inside this nested group's children
            // restores to THIS scratch slot, not the parent. Without this
            // swap, renderWetLayerIfAny captures the outer FBO via
            // currentBoundFramebuffer and returns to it after its K-M
            // pass, draining all subsequent nested-group children into
            // the wrong buffer.
            const prevBound: WebGLFramebuffer | null = currentBoundFramebuffer
            slot.framebuffer.bind()
            currentBoundFramebuffer = slot.framebuffer.handle
            glRef.viewport(0, 0, snapshotRef.size.width, snapshotRef.size.height)
            glRef.disable(glRef.BLEND)
            glRef.clearColor(0, 0, 0, 0)
            glRef.clear(glRef.COLOR_BUFFER_BIT)
            renderSubtreeIntoBound(child.children)
            // Return to the outer framebuffer that called us. Since we were
            // bound to a parent scratch (or the top-level scratch), rebind it
            // after the recursive pass.
            glRef.bindFramebuffer(glRef.FRAMEBUFFER, prevBound)
            currentBoundFramebuffer = prevBound
            glRef.viewport(0, 0, snapshotRef.size.width, snapshotRef.size.height)
            compositeRef.blit(slot.texture, child.opacity, child.blendMode)
            slot.release()
            continue
          }
          if (child.kind !== 'paint_raster' && child.kind !== 'material_raster') continue
          const entry = layers2.get(child.id)
          if (!entry) continue
          const wetTex = renderWetLayerIfAny(child.id, entry.texture)
          compositeRef.blit(wetTex ?? entry.texture, child.opacity, child.blendMode)
          if (isActiveTarget) drawActivePreviewComposite(child.opacity)
        }
      }
      let currentBoundFramebuffer: WebGLFramebuffer | null = null as WebGLFramebuffer | null
      const wetSimRef = wetSim
      const kmRef = kmComposite
      const paperTexturesRef = paperTextures
      // Paper alpha = 0 so the wet layer's display texture is transparent
      // where no pigment has been deposited — the document background (or
      // lower layers) shows through. Stacking respects the declared layer
      // order; the wet-sim layer doesn't get to override that.
      const paperRgba = { r: 1, g: 1, b: 1, a: 0 }
      const renderWetLayerIfAny = (
        layerId: LayerId,
        substrate: import('./gl/texture.js').Texture2D,
      ): import('./gl/texture.js').Texture2D | null => {
        if (!wetSimRef || !kmRef) return null
        const wetEntry = wetSimRef.get(layerId)
        if (!wetEntry) return null
        // Look up layer-scope wet params — we persist them on the wet-sim
        // entry so presentScene can paper-mask without a round-trip through
        // the engine. Phase 2 stores them on the entry via depositWetSplat.
        const wetParams = wetLayerParams.get(layerId) ?? null
        const paperTex = wetParams && wetParams.paperId && paperTexturesRef
          ? paperTexturesRef.get(wetParams.paperId)
          : null
        // Render K-M compositor output into the layer's display texture.
        const prev: WebGLFramebuffer | null = currentBoundFramebuffer
        wetEntry.displayFbo.bind()
        glRef.viewport(0, 0, wetEntry.size.width, wetEntry.size.height)
        kmRef.draw({
          pigmentA: wetEntry.pigmentA,
          substrate,
          bakeOverSubstrate: true,
          paperRgba,
          paperTexture: paperTex,
          documentSize: snapshotRef.size,
          ...(wetParams?.paperScale !== undefined ? { paperScale: wetParams.paperScale } : {}),
          ...(wetParams?.paperGrainStrength !== undefined ? { paperGrainStrength: wetParams.paperGrainStrength } : {}),
          ...(wetParams?.pigmentDensity !== undefined ? { pigmentDensity: wetParams.pigmentDensity } : {}),
        })
        // Restore caller's framebuffer before blit.
        glRef.bindFramebuffer(glRef.FRAMEBUFFER, prev)
        glRef.viewport(0, 0, snapshotRef.size.width, snapshotRef.size.height)
        return wetEntry.displayRGBA
      }
      const drawActivePreviewComposite = (layerOpacity: number): void => {
        try {
          // Pass the active stroke's resolved-constraint mask so the
          // preview composite zeroes pixels outside the mask before
          // they reach the screen. Unconstrained strokes get null and
          // hit the existing fast path.
          compositeRef.blit(
            activeRef.getTexture(),
            activeStrokeOpacity * layerOpacity, 'normal',
            activeMaskTexture,
          )
        } catch {
          // active surface may not be initialized yet
        }
      }
      // Track whether the active stroke target is nested inside any group.
      // If so, the group subtree render emits its preview; the top-level
      // fallback should not.
      const activeTargetIsInAnyGroup = activeLayerId !== null
        && snapshotRef.layers.some(l => l.kind === 'group' && groupContains(l, activeLayerId, snapshotRef))
      // Document-sized scratch that collects the final composited document.
      const docSlot = scratchRef.acquire(snapshotRef.size)
      currentBoundFramebuffer = docSlot.framebuffer.handle
      docSlot.framebuffer.bind()
      glRef.viewport(0, 0, snapshotRef.size.width, snapshotRef.size.height)
      glRef.disable(glRef.BLEND)
      if (bg === 'transparent') glRef.clearColor(0, 0, 0, 0)
      else glRef.clearColor(bg.r, bg.g, bg.b, bg.a)
      glRef.clear(glRef.COLOR_BUFFER_BIT)

      // Phase 4 — substrate visual underlay. When enabled and a surface is
      // active, render the substrate texture into docSlot before compositing
      // any layers. This replaces the solid background with a rendered surface.
      if (options.substrateVisuals && activeSubstrateId && substrateStore && substrateProgram) {
        const tex = substrateStore.get(activeSubstrateId)
        if (tex) {
          glRef.disable(glRef.BLEND)
          substrateProgram.draw(tex, snapshotRef.size, 1.0, activeSubstrateTint, true)
        }
      }
      // Walk top-level layerOrder with the same recursive semantics as a
      // group's subtree. A hidden target at top level still emits its preview
      // so the user keeps live feedback.
      let emittedTopLevelPreview = activeLayerId === null || activeTargetIsInAnyGroup
      for (const childId of snapshotRef.layerOrder) {
        const child = snapshotRef.layers.find(l => l.id === childId)
        if (!child) continue
        const isActiveTarget = child.id === activeLayerId
        if (!child.visible) {
          if (isActiveTarget) {
            drawActivePreviewComposite(child.opacity)
            emittedTopLevelPreview = true
          }
          continue
        }
        if (child.kind === 'group') {
          const slot = scratchRef.acquire(snapshotRef.size)
          const prev: WebGLFramebuffer | null = currentBoundFramebuffer
          slot.framebuffer.bind()
          currentBoundFramebuffer = slot.framebuffer.handle
          glRef.viewport(0, 0, snapshotRef.size.width, snapshotRef.size.height)
          glRef.disable(glRef.BLEND)
          glRef.clearColor(0, 0, 0, 0)
          glRef.clear(glRef.COLOR_BUFFER_BIT)
          renderSubtreeIntoBound(child.children)
          glRef.bindFramebuffer(glRef.FRAMEBUFFER, prev)
          currentBoundFramebuffer = prev
          glRef.viewport(0, 0, snapshotRef.size.width, snapshotRef.size.height)
          compositeRef.blit(slot.texture, child.opacity, child.blendMode)
          slot.release()
          continue
        }
        if (child.kind !== 'paint_raster' && child.kind !== 'material_raster') continue
        const entry = layers2.get(child.id)
        if (!entry) continue
        const wetTex = renderWetLayerIfAny(child.id, entry.texture)
        compositeRef.blit(wetTex ?? entry.texture, child.opacity, child.blendMode)
        if (isActiveTarget) {
          drawActivePreviewComposite(child.opacity)
          emittedTopLevelPreview = true
        }
      }
      if (!emittedTopLevelPreview && activeLayerId !== null) {
        // Target isn't visible anywhere in the tree. Still render the preview
        // so the user sees live feedback rather than a stalled scene.
        drawActivePreviewComposite(1)
      }
      // Present the composed document to the viewport with DPR-scaled transform.
      glRef.bindFramebuffer(glRef.FRAMEBUFFER, null)
      glRef.viewport(0, 0, w, h)
      glRef.disable(glRef.BLEND)
      if (pasteboardClear) {
        glRef.clearColor(0, 0, 0, 0)
      } else if (bg === 'transparent') {
        glRef.clearColor(0, 0, 0, 0)
      } else {
        glRef.clearColor(bg.r, bg.g, bg.b, bg.a)
      }
      glRef.clear(glRef.COLOR_BUFFER_BIT)
      presentRef.draw(docSlot.texture, 1, snapshotRef.size, presentationViewportSize, dprScaled)
      docSlot.release()
    },

    async exportFlat(options: FlatExportOptions): Promise<FlatExportResult> {
      if (!gl || !layers || !present || !scratch) throw new Error('renderer not initialized')
      return await exportFlat({ gl, layers, present, scratch, snapshot }, options)
    },

    setPasteboardClear(enabled: boolean): void {
      pasteboardClear = enabled
    },

    onContextLost(handler) {
      if (!loss) return () => {}
      return loss.onLost(handler)
    },
    onContextRestored(handler) {
      if (!loss) return () => {}
      return loss.onRestored(handler)
    },
  }

  // Suppress unused warning for PIXEL_TILE — exposed for documentation/tests later.
  void PIXEL_TILE

  return renderer
}
