export { createDrawingEngine } from './engine/create.js'
export { validateBrushDefinition } from './brush/validate.js'
export {
  builtInBrushPresets,
  pencilPreset, markerPreset, crayonPreset, crayonSubstrateReviewPreset, watercolorPreset, eraserPreset,
} from './brush/presets.js'

export {
  documentId, layerId, strokeId, historyEntryId, transactionId,
} from './types/ids.js'

export type {
  Vec2, Rect, Size, AffineMatrix, ColorRGBA, DocumentPoint, ScreenPoint, ViewportPoint,
} from './types/primitives.js'
export type {
  EngineWarning, EngineError, EngineErrorCode, EngineResult,
} from './types/result.js'
export type {
  LayerId, StrokeId, HistoryEntryId, DocumentId, TransactionId,
} from './types/ids.js'
export type {
  PointerType, InputPhase, NormalizedInputSample, NormalizedInputEvent,
} from './types/input.js'
export type {
  BrushDefinition, BrushSmoothingMode, BrushShapeKind, BrushTextureKind,
  BrushTextureMapping, BrushDynamicsSpeed, BrushDynamicsAxis, BrushDynamicsJitter,
  BrushDynamicsCurve, BrushDynamicsCurvePoint, BrushDynamicsSource, BrushDynamicsTarget,
  BrushPathSpacing, BrushPathSmoothing,
} from './types/brush.js'
export type {
  StrokeInvocation, LockedStrokeConfig, EngineDerivedStrokeState,
  StrokeSession, StrokePhase, ToolMode,
  PaintSourceStrokeSamplingSpace,
} from './types/stroke.js'
export {
  StrokeCoverageCache, COVERAGE_TILE_SIZE,
  PROCEDURAL_TEXTURE_NATURAL_PERIOD,
  createStrokeCoverageCacheFromConfig,
} from './engine/operations/stroke-coverage.js'
export type {
  StrokeCoverageTile, StrokeStampMetadata,
} from './engine/operations/stroke-coverage.js'
export {
  evalContactAlpha,
  evalTextureAlphaAndUv,
  evalPaintSourceUv,
  evalHardnessFalloff,
  hardnessFalloff,
  createContactAccumulator,
} from './stroke/index.js'
export type {
  CoverageSample,
  ContactAccumulator,
  ContactTile,
  ContactStampMeta,
} from './stroke/index.js'
export {
  colorCoverageWithPaintSource, commitPaintSourceStrokeTiles,
} from './engine/operations/paint-source-stroke.js'
export type {
  ColoredStrokeTile, ColorCoverageWithPaintSourceInput,
} from './engine/operations/paint-source-stroke.js'
export {
  decodeBrushTextureSource, resolveBrushCoverage,
  emptyBrushCoverage, sampleAlphaSourceClamped, sampleAlphaSourceWrapped,
  sampleProceduralTextureAlpha, isSupportedTextureMapping,
} from './engine/operations/brush-coverage-assets.js'
export type {
  BrushCoverageAlphaSource, ResolvedBrushCoverage, ResolvedBrushTextureCoverage,
} from './engine/operations/brush-coverage-assets.js'
export type {
  Layer, LayerKind, PaintRasterLayer, MaterialRasterLayer, GroupLayer,
  LiveFxLayer, BlendMode, LayerCommonProps, MaterialFamily,
} from './types/layer.js'
export type { DocumentDefinition, DocumentSnapshot, DocumentBackground } from './types/document.js'
export type {
  HistoryEntry, HistoryPayload, HistoryPayloadKind,
  PaintRasterTileDelta, StructuralDelta, HistoryBudget,
} from './types/history.js'
export type {
  MaterialStateDelta, WatercolorMaterialDelta, AcrylicOilMaterialDelta,
} from './types/material-state-delta.js'
export {
  applyMaterialStateDelta, buildMaterialStateDeltaPayload, materialStateDeltaBytes,
} from './modules/material-state-dispatch.js'
export type {
  ViewportState, ViewportTransform, ViewportConstraints, CameraIntent, BoundsMode,
} from './types/viewport.js'
export { ViewportController } from './viewport/controller.js'
export {
  buildViewportTransform, composeViewportMatrix,
  documentToViewport, viewportToDocument,
  documentToScreen, screenToDocument,
  visibleDocumentRect,
} from './viewport/transform.js'
export { defaultViewportConstraints, clampScale, applyPanBounds } from './viewport/constraints.js'
export { buildDocumentPresentation } from './viewport/presentation.js'
export type { DocumentPresentation } from './viewport/presentation.js'
export type {
  FlatExportOptions, FlatExportResult, ExportFormat, ExportBackground, ExportRegion,
} from './types/export.js'
export type {
  FillAtPointInput, FillOperationResult, FillSkippedReason,
  PaintSource, SolidPaintSource,
  LinearGradientPaintSource, RadialGradientPaintSource, RainbowGradientPaintSource,
  GradientStop, GradientColorSpace, GradientRepeatMode,
  FillConstraint, FillConnectivity,
  FillTuning, FillGapClosing, FillEdgeExpansion, FillSpeckleCleanup,
  LegacyAlphaMaskFillConstraint, LegacyBinaryMaskFillConstraint,
  ProceduralPatternPaintSource, ImagePatternPaintSource,
  ProceduralPatternKind, PatternRepeatMode, PatternColorMode,
  PaintTransform, PaintImageAssetId,
} from './types/fill.js'
export {
  DEFAULT_GRADIENT_COLOR_SPACE, DEFAULT_GRADIENT_REPEAT_MODE,
  DEFAULT_RAINBOW_ALPHA,
  DEFAULT_PATTERN_REPEAT_MODE, DEFAULT_PATTERN_COLOR_MODE,
  DEFAULT_PATTERN_OPACITY,
} from './types/fill.js'
export type {
  PaintImageAsset, PaintImageInfo, PaintImageSource,
} from './types/paint-image.js'
export {
  PaintImageRegistry,
} from './paint/paint-image-registry.js'
export type {
  RegisterPaintImageInput,
} from './paint/paint-image-registry.js'
export {
  builtInDynamicPaintSourcePresets,
  getDynamicPaintSourcePreset,
  createRainbowTrailPaint,
  createFireTrailPaint,
  createOceanTrailPaint,
  createSunsetTrailPaint,
  createTwoToneMarkerPaint,
  createDirectionalTwoTonePaint,
  createTriColorCrayonPaint,
  createCandyStripePaint,
  createEdgeHighlightPaint,
  createTwoColorStripeProceduralPaint,
  DEFAULT_TWO_TONE_TRANSITION_FRACTION,
  DEFAULT_TRI_COLOR_TRANSITION_FRACTION,
} from './paint/dynamic-paint-source-presets.js'
export type {
  DynamicPaintSourcePreset, DynamicPaintSourcePresetId,
  DynamicPaintSourcePresetTag,
  RainbowTrailPaintOptions, LinearTrailPaintOptions,
  TwoToneMarkerOptions, DirectionalTwoToneOptions,
  TriColorCrayonOptions,
  CandyStripeOptions, EdgeHighlightOptions,
  ProceduralStripeAlternative,
} from './paint/dynamic-paint-source-presets.js'
export {
  resolvePaintSource, samplePaintSourceAtPoint,
  sampleResolvedPaintSourceAtPoint, sampleGradientStops,
  normalizeGradientStops,
} from './engine/operations/paint-source.js'
export type {
  ResolvedPaintSource, ResolvedSolidPaintSource,
  ResolvedLinearGradientPaintSource, ResolvedRadialGradientPaintSource,
  ResolvedRainbowGradientPaintSource,
  ResolvedProceduralPatternPaintSource, ResolvedImagePatternPaintSource,
  ResolvedPaintTransform, ResolvePaintSourceContext,
} from './engine/operations/paint-source.js'
export type {
  RasterConstraint, ResolvedRasterConstraint, RegionConstraint,
  RasterMaskSource, BinaryMaskSource, AlphaMaskSource, RgbaMaskSource,
  ConstraintMode, MaskChannel, MaskAssetId,
} from './types/constraint.js'
export type {
  RegionMapId, RegionId, RegionMapFormat,
  RegionMapSource, Uint8RegionMapSource, Uint16RegionMapSource,
  RegionMapAsset, RegionMapInfo,
} from './types/region-map.js'
export {
  REGION_NONE, MAX_REGION_ID_U8, MAX_REGION_ID_U16,
} from './types/region-map.js'
export {
  RegionMapRegistry,
  buildRegionBinaryMask, getRegionIdAtPointInMap, regionContainsId,
  resolveRegionMapSource,
  analyzeRegionMap,
  REGION_MAP_CLEANUP_DEFAULTS,
  COLORING_PAGE_REGION_CLEANUP_DEFAULTS,
  cleanupRegionMap,
  closeTinyLineGaps,
  mergeTinyRegions,
  removeIsolatedLineNoise,
  renumberRegions,
} from './regions/index.js'
export type {
  RegisterRegionMapInput, ResolvedRegionMapSource,
  RegionStats, RegionMapStats,
  RegionCleanupOptions, RegionCleanupResult,
} from './regions/index.js'
export {
  DEFAULT_CONSTRAINT_MODE, DEFAULT_MASK_CHANNEL,
  DEFAULT_ALPHA_MASK_THRESHOLD as DEFAULT_RASTER_MASK_THRESHOLD,
  DEFAULT_COLORING_PAGE_ALPHA_MASK_THRESHOLD,
  DEFAULT_ALPHA_LOCK_THRESHOLD,
} from './types/constraint.js'
export {
  MaskAssetRegistry, resolveRasterConstraint,
  isPixelAllowedByConstraint, isPointAllowedByConstraint,
  resolveMaskSourceToBinaryData,
} from './constraints/index.js'
export type {
  RegisterRasterMaskInput, RasterMaskAsset, RasterMaskInfo,
  ResolveRasterConstraintInput,
} from './constraints/index.js'
export {
  DEFAULT_FILL_TOLERANCE, DEFAULT_FILL_CONNECTIVITY,
  DEFAULT_ALPHA_MASK_THRESHOLD, DEFAULT_MAX_FILL_PIXELS,
  DEFAULT_FILL_LABEL, DEFAULT_EDGE_EXPAND_TOLERANCE,
  DEFAULT_LINE_GAP_DARK_THRESHOLD, DEFAULT_LINE_GAP_DARK_NEIGHBORS,
  DEFAULT_SPECKLE_FILL_TOLERANCE, DEFAULT_SPECKLE_FILL_NEIGHBORS,
  MAX_EDGE_EXPAND_PASSES, MAX_LINE_GAP_CLOSE_PASSES, MAX_SPECKLE_FILL_PASSES,
  FILL_PRESET_STRICT, FILL_PRESET_GENERAL, FILL_PRESET_SKETCHY_LINE,
  FILL_PRESET_AGGRESSIVE_GAP_CLOSE, FILL_PRESET_COLORING_PAGE,
  COLORING_PAGE_ALPHA_MASK_THRESHOLD,
} from './types/fill.js'
export type {
  DrawingRenderer, StampCommand, RendererCapabilities, RendererMemoryStats, BrushTextureSource,
} from './types/renderer.js'
export type {
  MaterialCapabilityKey,
} from './types/material-capabilities.js'
export {
  WATERCOLOR_CAPABILITIES, ACRYLIC_CAPABILITIES,
} from './types/material-capabilities.js'
export type {
  MaterialRendererExtension,
} from './types/material-extension.js'
export type {
  PigmentPresetId, WatercolorParams, WatercolorLayerParams, ResolvedWatercolorParams,
  WetSplatCommand, WetKeyframe, WetDebugViewChannel,
} from './types/wet-sim.js'
export { WATERCOLOR_PAPER_NONE } from './types/wet-sim.js'
export type {
  SurfaceId, SurfaceSource, SurfaceChannel, SurfaceChannelEncoding,
  SurfaceProceduralGenerator, SurfaceLayerParams,
} from './types/surface.js'
export { SURFACE_ID_NONE } from './types/surface.js'
export {
  SurfaceRegistry, detectSurfaceEncoding,
} from './surfaces/surface-registry.js'
export { createSurfaceSampler } from './surfaces/surface-sampler.js'
export { resolveSurfaceLayerParams } from './materials/surface-params.js'
export type { SurfaceRegistration } from './surfaces/surface-registry.js'
export type { SurfaceSample, SurfaceSamplingParams, SurfaceSampler } from './types/surface-sampling.js'

export { crayonDeposit } from './materials/crayon-deposit.js'
export type { CrayonDepositParams, CrayonDepositResult } from './materials/crayon-deposit.js'

export type { SurfaceProfileId, SurfaceProfileMeta } from './types/surface.js'
export { BUILT_IN_SURFACE_PROFILES } from './types/surface.js'
export {
  generateSmoothPaperSurface,
  generateColdPressSurface,
  generateFineCanvasSurface,
  createBuiltInSurfaceSource,
  getSurfaceProfileMeta,
  createSeededRng,
  valueNoise2D,
  fbm2D,
  domainWarped2D,
} from './surfaces/surface-generators.js'
export {
  srgbToLinear, linearToSrgb, srgbToLinearTriplet, linearToSrgbTriplet,
  reflectanceInfinite, reflectanceOverSubstrate, ksFromReflectance, mixKS,
} from './materials/kubelka-munk.js'
export type { Triplet, KSPair } from './materials/kubelka-munk.js'
export {
  listPigmentPresets, getPigmentPreset, resolveCustomRgb,
} from './materials/pigment-presets.js'
export type { PigmentPreset } from './materials/pigment-presets.js'
export {
  resolveWatercolorParams, WATERCOLOR_DEFAULTS,
} from './materials/watercolor-params.js'
export type {
  DrawingEngine, CreateEngineOptions, CreateDocumentResult, AddLayerOptions, EngineEventName,
  StrokeDebugEvent,
  RichExportOptions, RichImportPlanContext, ImportPlanResult, RichImportOptions,
  RichImportResult,
} from './types/engine.js'

export { buildDocumentPackageManifest, planRichImport, flattenDocumentForRuntime } from './document/rich-package.js'
export type { SerializeRichOptions, RichImportContext, RichImportPlan } from './document/rich-package.js'
export { bridgeManifestToCurrent } from './document/format-bridge.js'
export type { FormatBridgeResult } from './document/format-bridge.js'

export {
  createMaterialsModule, createEffectsModule, createWetSimulationModule,
} from './modules/index.js'
export {
  decideMaterialStrokeRoute, isLiveMaterialRoute,
} from './engine/operations/live-material-router.js'

export type {
  MaterialPipeline,
  MaterialStrokeRouteKind,
  PipelineStrokeState,
  PipelineContext,
} from './engine/pipelines/pipeline-types.js'

export {
  PipelineRegistry,
  createClassicRasterPipeline,
  createPaintSourceRasterPipeline,
  createWatercolorWetPipeline,
  createLiveMaterialPipeline,
} from './engine/pipelines/index.js'
export {
  MATERIAL_TILE_SIZE, MaterialLayerState,
  createMaterialTile, materialTileSnapshot, materialTileFromSnapshot,
} from './materials/material-tile-state.js'
export {
  resolveLiveMaterialParams, isLiveMaterialFamily,
} from './materials/live-material-params.js'
export type {
  MaterialsModule, MaterialsModuleOptions, MaterialState,
  EffectsModule, EffectsModuleOptions, EffectInstance, EffectSample,
  WetSimulationModule, WetLayerState, WetStrokeState,
} from './modules/index.js'

export type { PerformanceTier } from './performance/index.js'

export type {
  FxHook,
  FxStrokeEvent, FxStrokeEventKind, FxStrokePoint,
  Bubble, BubbleSpawnerHook, BubbleSpawnerOptions,
} from './fx/index.js'
export { createBubbleSpawnerHook } from './fx/index.js'

export type {
  DrawingDocument, DocumentMetadata, DocumentPackageManifest,
  AssetManifestEntry, PayloadManifestEntry,
  LayerNode, LayerBaseNode, PaintRasterLayerNode, MaterialRasterLayerNode,
  LiveFxLayerNode, GroupLayerNode, StandardCapability,
} from './types/document-package.js'
export { STANDARD_CAPABILITIES, DRAWING_DOCUMENT_VERSION } from './types/document-package.js'
