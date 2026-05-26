import type { DocumentDefinition, DocumentSnapshot } from './document.js'
import type { Layer, LayerKind, MaterialFamily } from './layer.js'
import type { LayerId, StrokeId, TransactionId } from './ids.js'
import type { BrushDefinition } from './brush.js'
import type { StrokeInvocation } from './stroke.js'
import type { NormalizedInputEvent } from './input.js'
import type { CameraIntent, ViewportConstraints, ViewportState } from './viewport.js'
import type { FlatExportOptions, FlatExportResult } from './export.js'
import type { FillAtPointInput, FillOperationResult } from './fill.js'
import type { MaskAssetId } from './constraint.js'
import type {
  RegisterRasterMaskInput, RasterMaskAsset, RasterMaskInfo,
} from '../constraints/mask-asset-registry.js'
import type {
  RegisterPaintImageInput,
} from '../paint/paint-image-registry.js'
import type { PaintImageAssetId } from './fill.js'
import type {
  PaintImageAsset, PaintImageInfo,
} from './paint-image.js'
import type { DocumentPoint } from './primitives.js'
import type {
  RegionId, RegionMapId, RegionMapInfo,
} from './region-map.js'
import type { RegisterRegionMapInput } from '../regions/region-map-registry.js'
import type { PaintSource } from './fill.js'
import type { EngineResult } from './result.js'
import type { DrawingRenderer, BrushTextureSource } from './renderer.js'
import type { HistoryBudget } from './history.js'
import type { PerformanceManager, PerformanceManagerOptions, PerformanceTier } from '../performance/index.js'
import type { FxManager, FxManagerOptions } from '../fx/index.js'
import type { DiagnosticsManager } from '../diagnostics/index.js'
import type { EngineState } from '../engine/state-machine.js'
import type { ModuleRegistry } from '../registry/module-registry.js'
import type { AssetRegistry } from '../registry/asset-registry.js'
import type { OfficialEngineModule } from './module.js'
import type { OperationDescriptor } from './operation-catalog.js'
import type {
  DocumentMetadata, DocumentPackageManifest, DrawingDocument,
} from './document-package.js'

export type CreateEngineOptions = {
  readonly renderer: DrawingRenderer
  readonly history?: HistoryBudget
  readonly performance?: PerformanceManagerOptions | PerformanceManager
  readonly fx?: FxManager | FxManagerOptions
  /**
   * Pre-registered official modules (plan section 2.A — boot order step 3).
   * Hosts that want the materials/effects modules can pass them here so
   * `onDocumentOpen` fires before the host has a chance to call
   * `registerModule` between document creation and the first stroke.
   */
  readonly modules?: readonly OfficialEngineModule[]
  /**
   * Deterministic tick mode. When true, the render scheduler's per-frame
   * module onTick dispatch uses a fixed 16 ms delta instead of the
   * wall-clock gap since the previous frame. Use this to make wet-sim
   * diffusion/drying/advection byte-identical across capture runs so
   * screenshot diffs catch real regressions without tripping on
   * wall-clock noise. The performance manager still sees real wall-clock
   * deltas — only module ticks become frame-indexed.
   */
  readonly deterministicTick?: boolean
}

export type CreateDocumentResult = { readonly snapshot: DocumentSnapshot }

export type RichExportOptions = {
  readonly metadata?: DocumentMetadata
  readonly viewportState?: ViewportState
  readonly extraCapabilities?: readonly string[]
  readonly packageMetadata?: Readonly<Record<string, unknown>>
}

export type RichImportPlanContext = {
  readonly supportedCapabilities: readonly string[]
}

export type ImportPlanResult = {
  readonly status: 'success' | 'degraded' | 'failed' | 'blocked'
  readonly document?: DrawingDocument
  readonly missingCapabilities: readonly string[]
  readonly warnings: readonly string[]
  readonly reason?: string
}

export type RichImportOptions = {
  readonly name?: string
  readonly allowDegradedImport?: boolean
  readonly seedAssets?: boolean
}

export type RichImportResult = {
  readonly snapshot: DocumentSnapshot
  readonly plan: ImportPlanResult
}

export type AddLayerOptions = {
  readonly kind: LayerKind
  readonly name: string
  /**
   * Insertion index within the target parent. When `parentGroupId` is null/
   * omitted the layer is placed at the top level; otherwise it becomes a
   * child of that group at the given index.
   */
  readonly index?: number
  readonly parentGroupId?: LayerId | null
  readonly opacity?: number
  readonly visible?: boolean
  readonly blendMode?: Layer['blendMode']
  /** Material-only: which paint medium policy this material_raster represents. */
  readonly materialFamily?: MaterialFamily
  /** Material-only: persistent params handed to the materials module. */
  readonly materialParams?: Readonly<Record<string, unknown>>
  /** live_fx-only: effect type id for the effects module. */
  readonly effectType?: string
  /** live_fx-only: persistent effect parameters. */
  readonly effectParams?: Readonly<Record<string, unknown>>
}

export type EngineEventName =
  | 'document_changed'
  | 'history_changed'
  | 'viewport_changed'
  | 'stroke_finalized'
  | 'stroke_debug'
  | 'state_changed'
  | 'module_registered'
  | 'error'

export type StrokeDebugEvent = {
  readonly strokeId: StrokeId
  readonly processedPoints: ReadonlyArray<{ readonly x: number; readonly y: number; readonly pressure: number }>
  readonly stamps: ReadonlyArray<{ readonly x: number; readonly y: number; readonly size: number }>
}

export interface DrawingEngine {
  createDocument(def: DocumentDefinition): EngineResult<CreateDocumentResult>
  closeDocument(): EngineResult<void>
  getSnapshot(): DocumentSnapshot | null

  addLayer(options: AddLayerOptions): EngineResult<{ readonly layerId: LayerId }>
  removeLayer(id: LayerId): EngineResult<void>
  reorderLayer(id: LayerId, toIndex: number): EngineResult<void>
  /**
   * Relocate a layer within the document tree. Pass `parentGroupId = null` to
   * move it back to the top level. Moving a group into its own subtree is
   * rejected. History records a single `move_layer` delta per call.
   */
  moveLayer(id: LayerId, parentGroupId: LayerId | null, index: number): EngineResult<void>
  setLayerVisible(id: LayerId, visible: boolean): EngineResult<void>
  setLayerLocked(id: LayerId, locked: boolean): EngineResult<void>
  setLayerOpacity(id: LayerId, opacity: number): EngineResult<void>
  setLayerBlendMode(id: LayerId, blendMode: Layer['blendMode']): EngineResult<void>
  setLayerName(id: LayerId, name: string): EngineResult<void>
  setLayerMaterialParams(id: LayerId, params: Readonly<Record<string, unknown>>): EngineResult<void>
  setActiveLayer(id: LayerId): EngineResult<void>

  registerBrush(def: BrushDefinition): EngineResult<void>
  getBrush(id: string): BrushDefinition | null

  /**
   * Uploads a brush-alpha texture keyed by assetRef. Brushes reference these
   * via `texture.assetRef` on their BrushDefinition. Tier gating may skip
   * texture usage at stroke start — registration still succeeds.
   *
   * Thin alias for `registerBrushAsset({ ref, kind: 'texture', source })`.
   */
  registerBrushTexture(assetRef: string, source: BrushTextureSource): EngineResult<void>
  releaseBrushTexture(assetRef: string): EngineResult<void>

  /**
   * Phase 3 — uploads a document-fixed paper / surface texture keyed
   * by paperId. Watercolor `material_raster` layers reference the
   * paper via `materialParams.paperId`; the renderer samples it in
   * document coordinates to modulate watercolor deposit / spread /
   * granulation under the layer's surface. Paper textures are a
   * **document / surface** concept — they are not brush textures,
   * not PaintSource, and never carry pigment color. See
   * `docs/paint-application-pipeline.md` for the full separation.
   *
   * The engine takes a defensive copy of any RGBA pixel buffer at
   * register time; host mutation of the original `Uint8Array`
   * after the call does not change what later strokes sample.
   *
   * Re-registering the same `paperId` upserts both the engine-side
   * tracking and the GPU upload, mirroring `registerBrushTexture`'s
   * upsert semantics.
   */
  registerPaperTexture(paperId: string, source: BrushTextureSource): EngineResult<void>
  releasePaperTexture(paperId: string): EngineResult<void>

  // Surface registry (Plan 2) -------------------------------------------------

  /**
   * Register a surface/substrate texture. The renderer receives the
   * source for GPU upload; the engine stores metadata and procedural
   * pixel data for context-loss recovery.
   */
  registerSurface(surfaceId: string, source: import('./surface.js').SurfaceSource): EngineResult<void>
  releaseSurface(surfaceId: string): EngineResult<void>
  /** Look up engine-side surface registration metadata. */
  getSurfaceInfo(surfaceId: string): import('../surfaces/surface-registry.js').SurfaceRegistration | null

  /**
   * Substrate management API. The substrate is the document's material
   * surface — what the blank document looks like and what brushes react to.
   * Set via `setDocumentSubstrate()` with a registered surfaceId.
   *
   * When a substrate is set, the renderer draws it as the document
   * background before layer compositing, giving the blank document
   * a beautiful material appearance without requiring any strokes.
   *
   * The substrate's RGBA texture provides both visual rendering data
   * (height channel + base color) and brush interaction data
   * (height/absorbency/tooth/weave channels for future dry-media,
   * watercolor, oil, acrylic brush behavior).
   *
   * Backward compatibility: the legacy `paperId` / `registerPaperTexture`
   * API continues to work alongside the substrate system. When a layer
   * references a paperId that matches a registered substrate preset,
   * the surface data is used for watercolor paper interaction.
   */
  setDocumentSubstrate(surfaceId: string | null): EngineResult<void>
  /** Returns the current document substrate surfaceId, or null if none. */
  getDocumentSubstrate(): string | null

  /**
   * Registers a user-supplied RGBA asset for use as a brush shape mask
   * (referenced via `shape.assetRef` with `shape.kind: 'custom'`) or as a
   * tiling texture (referenced via `texture.assetRef` with `texture.kind:
   * 'custom'`). The same asset can be referenced by either role — the brush
   * definition decides how it's used.
   *
   * The asset is uploaded to the GPU for immediate rendering AND recorded
   * in the AssetRegistry so document export/import can round-trip it.
   */
  registerBrushAsset(input: {
    readonly ref: string
    readonly kind: 'shape' | 'texture'
    readonly source: BrushTextureSource
  }): EngineResult<void>

  /**
   * First-class bucket-fill primitive. Distinct from a stroke: produces
   * exactly one undoable history entry and never goes through the brush
   * pipeline. Optional `constraint` lets hosts (coloring-book mode,
   * masked region paint) clip the fill without leaking the host concept
   * into the engine. See `docs/fill-operations.md` for defaults and
   * tuning guidance.
   */
  fillAtPoint(input: FillAtPointInput): EngineResult<FillOperationResult>

  /**
   * Register an engine-owned raster mask asset. The host's source data is
   * validated against current document dimensions, converted into a
   * binary buffer, and copied — the registry never holds a reference to
   * caller-owned memory. The returned id is referenced from
   * {@link RasterConstraint} (`kind: 'mask-ref'`) without re-uploading
   * per stroke/fill. v1 mask assets are runtime-only — see
   * `docs/constraints.md`.
   */
  registerRasterMask(input: RegisterRasterMaskInput): EngineResult<{ readonly maskId: MaskAssetId }>
  releaseRasterMask(maskId: MaskAssetId): EngineResult<void>
  /** Read-only access to a registered mask. Returns `null` if not present. */
  getRasterMask(maskId: MaskAssetId): RasterMaskAsset | null
  /** Lighter-weight metadata accessor for hosts that don't need pixels. */
  getRasterMaskInfo(maskId: MaskAssetId): RasterMaskInfo | null

  /**
   * Register an engine-owned region map. The host's source data is
   * validated against current document dimensions, copied into engine
   * memory, and indexed by the positive region ids it contains. The
   * returned id is referenced from {@link RasterConstraint}
   * (`kind: 'region-ref'`) and {@link DrawingEngine.fillRegion} without
   * re-uploading per operation. v1 region maps are runtime-only — see
   * `docs/region-maps.md`.
   */
  registerRegionMap(input: RegisterRegionMapInput): EngineResult<{ readonly regionMapId: RegionMapId }>
  releaseRegionMap(regionMapId: RegionMapId): EngineResult<void>
  /** Lighter-weight metadata accessor; pixel buffer is not exposed. */
  getRegionMapInfo(regionMapId: RegionMapId): RegionMapInfo | null
  /**
   * Read the region id at a document-space point. Coordinates are floored
   * to pixel indices. Out-of-bounds points return `regionId: 0` (success).
   * NaN / infinite components return `invalid_argument`.
   */
  getRegionIdAtPoint(input: {
    readonly regionMapId: RegionMapId
    readonly point: DocumentPoint
  }): EngineResult<{ readonly regionId: RegionId }>

  /**
   * Deterministic region fill — rewrites every pixel where
   * `regionMap.data[i] === regionId` to `paint`. Distinct from a flood
   * fill: no traversal, no tolerance, no seed point. Produces exactly
   * one undoable history entry. Returns a no-op (no history) when the
   * region id is absent from the map.
   */
  fillRegion(input: {
    readonly layerId?: LayerId
    readonly regionMapId: RegionMapId
    readonly regionId: RegionId
    readonly paint: PaintSource
    readonly label?: string
    /**
     * Hard upper bound on changed pixel count. Defaults to
     * `DEFAULT_MAX_FILL_PIXELS`. Exceeding the budget returns
     * `budget_exceeded` with no partial commit. NaN / negative is
     * `invalid_argument`.
     */
    readonly maxPixels?: number
  }): EngineResult<FillOperationResult>

  /**
   * Register an engine-owned paint image asset. The host's RGBA8
   * source is validated, copied, and indexed by id. The returned id
   * is referenced from {@link ImagePatternPaintSource} so repeated
   * fills against the same texture do not re-upload pixel data.
   * v1 paint images are runtime-only — see `docs/fill-operations.md`.
   */
  registerPaintImage(input: RegisterPaintImageInput): EngineResult<{ readonly imageId: PaintImageAssetId }>
  releasePaintImage(imageId: PaintImageAssetId): EngineResult<void>
  /** Lighter-weight metadata accessor; pixel buffer is not exposed. */
  getPaintImageInfo(imageId: PaintImageAssetId): PaintImageInfo | null
  /** List metadata for every registered paint image. */
  listPaintImages(): readonly PaintImageInfo[]
  /**
   * Read a paint image's pixels. Returns a defensive copy of the data
   * buffer so callers cannot mutate the registry-owned bytes.
   * Returns `null` when the id is unregistered.
   */
  getPaintImage(imageId: PaintImageAssetId): PaintImageAsset | null

  /**
   * Convenience: hit-test the region under `point`, then call
   * {@link DrawingEngine.fillRegion} for that region id. Returns a no-op
   * (no history) when the point hits region 0 or lands outside the
   * document bounds.
   */
  fillRegionAtPoint(input: {
    readonly layerId?: LayerId
    readonly regionMapId: RegionMapId
    readonly point: DocumentPoint
    readonly paint: PaintSource
    readonly label?: string
    /** See {@link DrawingEngine.fillRegion}'s `maxPixels`. */
    readonly maxPixels?: number
  }): EngineResult<FillOperationResult>

  beginStroke(invocation: StrokeInvocation, beginEvent: NormalizedInputEvent): EngineResult<{ readonly strokeId: StrokeId }>
  appendInput(strokeId: StrokeId, event: NormalizedInputEvent): EngineResult<void>
  flushStroke(strokeId: StrokeId): EngineResult<void>
  finalizeStroke(strokeId: StrokeId, endEvent: NormalizedInputEvent): EngineResult<void>
  cancelStroke(strokeId: StrokeId): EngineResult<void>

  undo(): EngineResult<void>
  redo(): EngineResult<void>
  beginTransaction(label: string): EngineResult<{ readonly transactionId: TransactionId }>
  commitTransaction(id: TransactionId): EngineResult<void>
  rollbackTransaction(id: TransactionId): EngineResult<void>

  configureViewport(constraints: Partial<ViewportConstraints>): EngineResult<void>
  applyCameraIntent(intent: CameraIntent): EngineResult<void>
  setViewportSize(size: { readonly width: number; readonly height: number }, dpr: number): EngineResult<void>
  getViewport(): ViewportState

  /** Forces a presentation render. The engine also schedules its own. */
  requestRender(): void

  /** Device tier (high / medium / low) used for feature gating at stroke start. */
  getPerformanceTier(): PerformanceTier
  /** Direct access to the performance manager for advanced hosts. */
  getPerformanceManager(): PerformanceManager

  /**
   * Direct access to the FX manager. FX hooks observe stroke events
   * asynchronously and never block the paint pipeline.
   */
  getFxManager(): FxManager

  /**
   * Opt-in diagnostics hub — frame timing, stroke latency, memory usage.
   * Disabled by default; call `getDiagnostics().setEnabled(true)` to begin
   * collecting stats. No overhead when disabled.
   */
  getDiagnostics(): DiagnosticsManager

  exportFlat(options: FlatExportOptions): Promise<EngineResult<FlatExportResult>>

  /**
   * Plan section 9 — assemble a {@link DocumentPackageManifest} for the open
   * document. Pure: state is unchanged. Module-owned payloads ride in the
   * manifest's `metadata.modulePayloads` so the result is a single
   * JSON-serializable object.
   */
  exportRich(options?: RichExportOptions): EngineResult<DocumentPackageManifest>

  /**
   * Inspect a manifest without applying it. Returns a plan describing which
   * capabilities the runtime cannot satisfy. Useful for UI prompts before
   * accepting a degraded import.
   */
  planImportRich(manifest: DocumentPackageManifest, ctx?: RichImportPlanContext): EngineResult<ImportPlanResult>

  /**
   * Open a document from a {@link DocumentPackageManifest}. Replaces any open
   * document. Honors `allowDegradedImport` to permit unsupported-capability
   * documents to load in view-only/baked form.
   */
  importRich(manifest: DocumentPackageManifest, options?: RichImportOptions): EngineResult<RichImportResult>

  on(event: EngineEventName, handler: (payload: unknown) => void): () => void

  // Phase 1 contract surface --------------------------------------------------

  /** Current canonical engine lifecycle state (plan section 2). */
  getEngineState(): EngineState

  /** Module registry for official material / effect modules (plan section 3). */
  getModuleRegistry(): ModuleRegistry

  /** Asset registry for portable shape / texture / effect assets (section 6). */
  getAssetRegistry(): AssetRegistry

  /**
   * Register an official engine module. Returns `blocked` if a stroke is
   * active or `invalid_argument` if the module shape is malformed.
   */
  registerModule(module: OfficialEngineModule): EngineResult<void>

  /** Look up the operation descriptor for a first-class op (section 7). */
  getOperationDescriptor(name: string): OperationDescriptor | null

  dispose(): void
}
