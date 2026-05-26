import type { DocumentSnapshot } from './document.js'
import type { Layer, MaterialFamily } from './layer.js'
import type { LayerId, StrokeId } from './ids.js'
import type { LockedStrokeConfig } from './stroke.js'
import type { ViewportTransform, ViewportState } from './viewport.js'
import type { Size, ColorRGBA, DocumentPoint } from './primitives.js'
import type { FlatExportOptions, FlatExportResult } from './export.js'
import type { ResolvedWatercolorParams, WetDebugViewChannel, WetSplatCommand } from './wet-sim.js'
import type { MaterialCapabilityKey } from './material-capabilities.js'
import type { MaterialRendererExtension } from './material-extension.js'
import type { PerformanceTier } from '../performance/tier.js'
import type { SurfaceSource } from './surface.js'

export type StampCommand = {
  readonly position: DocumentPoint
  readonly size: number
  readonly opacity: number
  readonly rotation: number
  /** Width:height ratio. 1 = circle; <1 squishes the y axis before rotation. */
  readonly aspect: number
  /**
   * Per-stroke random seed, the same value for every stamp emitted during a
   * single stroke. Consumed by the texture-mapping shader: `per-stroke` mode
   * uses it as a UV offset so all stamps in one stroke share a pattern
   * alignment and different strokes look varied; `per-stamp` and `rolling`
   * ignore it.
   */
  readonly texStrokeSeed: number
  readonly color: ColorRGBA
}

export type RendererCapabilities = {
  readonly gpuVendor?: string
  readonly gpuRenderer?: string
  readonly maxTextureSize?: number
  /**
   * Whether the renderer applies an engine-native raster constraint to
   * wet/watercolor strokes. The engine refuses to begin a constrained
   * watercolor stroke when this is not advertised, because the wet
   * pipeline writes pigment outside the regular tile-delta path the
   * engine's post-finalize mask backstop covers — silently accepting
   * the stroke would let pigment escape the mask. Set true only when
   * the renderer's wet-deposit / wet-display path multiplies the mask
   * into pigment mass (or otherwise guarantees no pigment lands
   * outside the mask).
   */
    /** @deprecated Use materialCapabilities with WATERCOLOR_CAPABILITIES.CONSTRAINED_STROKES instead. */
  readonly supportsConstrainedWetStrokes?: boolean
  /**
   * Whether the renderer's wet-deposit pass honours brush
   * texture / custom-tip alpha as a per-pixel mass modulation across
   * each splat footprint. Phase 2 watercolor: when true, a watercolor
   * stroke that carries `brush.texture.kind !== 'none'` or
   * `brush.shape.kind === 'custom'` lands with the brush's coverage
   * shape baked into the deposit mass — dry-grain breakup, custom
   * tip silhouettes, paper / canvas tooth — instead of a flat
   * soft-circle. The engine refuses to begin a watercolor stroke
   * with brush texture / custom-tip features when this flag is not
   * advertised, because silently dropping the texture would
   * downgrade the visible result without the host being able to
   * see or veto it.
   *
   * Coverage-only contract: this flag governs deposit MASS
   * modulation, not pigment color. PaintSource still owns RGB; the
   * brush texture / custom tip just decides how much of that pigment
   * lands at each pixel inside the footprint. Per-pixel PaintSource
   * sampling across the footprint is Phase 2B and is gated on a
   * separate capability ({@link supportsPerPixelWetPaintSourceDeposit}),
   * not implied by this flag.
   */
    /** @deprecated Use materialCapabilities with WATERCOLOR_CAPABILITIES.TEXTURED_SPLAT_DEPOSIT instead. */
  readonly supportsTexturedWetSplatDeposit?: boolean
  /**
   * Whether the renderer's wet-deposit pass evaluates PaintSource
   * pigment **per pixel** across each splat footprint, instead of
   * per stamp. Phase 2B watercolor: when true, a watercolor stroke
   * with non-solid PaintSource and `paintSamplingSpace: 'stamp'`
   * deposits pigment whose K varies inside one footprint — two-tone
   * dabs, tri-color dabs, stamp-local rainbows, edge-highlight
   * pigment. The engine pre-rasterizes a per-stamp footprint
   * pigment buffer (`WetSplatCommand.pigmentFootprint`) and the
   * renderer uploads it as an atlas / texture array the deposit
   * shader samples per fragment.
   *
   * The engine refuses to begin a watercolor stroke that requires
   * per-pixel pigment K when this flag is not advertised. Without
   * this flag, `paintSamplingSpace: 'stamp'` continues to reject
   * for non-solid PaintSource (per-stamp K would collapse to a
   * constant pigment across the footprint, exactly the silent
   * fallback the spec forbids).
   *
   * Coverage-only contract is unchanged: brush texture / custom
   * tip still affects deposit mass, never RGB. This flag governs
   * only the source pigment evaluation cadence.
   */
    /** @deprecated Use materialCapabilities with WATERCOLOR_CAPABILITIES.PER_PIXEL_PAINT_SOURCE instead. */
  readonly supportsPerPixelWetPaintSourceDeposit?: boolean
  /**
   * Whether the renderer honours layer-scope paper / surface
   * texture in the watercolor wet-sim path. Phase 3 watercolor:
   * when true, the renderer's wet-deposit (and capillary / km-
   * composite / km-bake) shaders sample a host-registered paper
   * height-map keyed by `WatercolorLayerParams.paperId` in
   * document coordinates and use it to modulate deposit mass,
   * spread, and granulation according to the brush's
   * `paperGrainStrength`, `paperTooth`, and `granulation` knobs.
   *
   * The engine refuses to begin a watercolor stroke that requests
   * a real paper (resolved `paperId` is registered AND
   * `paperGrainStrength > 0`) when this flag is not advertised —
   * silently dropping paper influence would be the kind of hidden
   * downgrade the spec forbids. Paper-disabled watercolor (the
   * sentinel `paperId: 'none'` OR `paperGrainStrength === 0`)
   * never requires the capability and behaves exactly like the
   * Phase 1/2/2B baseline regardless of renderer support.
   *
   * Surface contract: paper texture is document-fixed, not brush-
   * fixed. PaintSource still owns pigment color; brush texture /
   * custom tip still owns deposit coverage / mass through the
   * brush; paper texture decides how the surface receives and
   * moves that pigment after deposit. See
   * `docs/paint-application-pipeline.md` for the full separation.
   */
    /** @deprecated Use materialCapabilities with WATERCOLOR_CAPABILITIES.PAPER_TEXTURE instead. */
  readonly supportsWatercolorPaperTexture?: boolean
}

export type RendererMemoryStats = {
  readonly layerTextureBytes: number
  readonly layerCount: number
  readonly activeStrokeBytes: number
  readonly scratchPoolBytes: number
  readonly scratchSlotCount: number
  readonly brushTextureBytes: number
  readonly brushTextureCount: number
  /**
   * Phase 3 — paper / surface texture GPU bytes, accounted separately
   * from brush textures because paper texture is a property of the
   * surface / document, not of the brush. Zero on hosts that have not
   * called `engine.registerPaperTexture` and on renderers that do not
   * implement it.
   */
  readonly paperTextureBytes?: number
  readonly paperTextureCount?: number
  /**
   * Wet-paint simulation float textures. Each active watercolor layer
   * holds pigmentA/B (RGBA16F), wetMap (RGBA16F), velocityA/B (RGBA16F),
   * and displayRGBA (RGBA8) — roughly 40 bytes per texel per layer.
   * Zero when no watercolor stroke has been drawn yet or when the
   * renderer is running in a tier that disables wet-sim.
   */
  readonly wetSimBytes: number
  readonly wetSimLayerCount: number
}

/**
 * Raw RGBA data for a brush texture to upload to GPU. Hosts pass either a
 * pre-decoded ImageBitmap/ImageData or raw Uint8Array pixels.
 */
export type BrushTextureSource =
  | { readonly kind: 'rgba'; readonly width: number; readonly height: number; readonly pixels: Uint8Array }
  | { readonly kind: 'image-bitmap'; readonly bitmap: ImageBitmap }
  | { readonly kind: 'image-data'; readonly data: ImageData }

export interface DrawingRenderer {
  initialize(canvas: HTMLCanvasElement): void
  dispose(): void

  /** Best-effort introspection about the GPU. Populated after initialize(). */
  getCapabilities?(): RendererCapabilities

  /** Optional per-surface memory accounting for diagnostics. */
  getMemoryStats?(): RendererMemoryStats

  attachDocument(snapshot: DocumentSnapshot): void
  detachDocument(): void

  /**
   * Resize the persistent document resources (layer textures + active stroke
   * surface) when the document size changes. Phase 2 contract: renderer-side
   * hook only — engine-level resizeDocument operations (anchor, fill/crop
   * policy) land in a later phase. Implementations should preserve texture
   * contents where possible and fall back to clear-on-grow.
   */
  resizeDocument(size: Size): void

  ensureLayerTexture(layer: Layer, size: Size): void
  releaseLayerTexture(layerId: LayerId): void

  /**
   * Uploads an alpha-modulating brush texture addressable by assetRef.
   * The shader multiplies sampled alpha with the stamp's per-vertex alpha.
   */
  registerBrushTexture(assetRef: string, source: BrushTextureSource): void
  releaseBrushTexture(assetRef: string): void

  /**
   * Phase 3 — uploads a document-fixed paper / surface height-map
   * addressable by paperId. The wet-sim pipeline samples it in
   * document coordinates with REPEAT wrap to drive paper-grain
   * deposit modulation, capillary flow channelisation, and
   * granulation sedimentation according to the watercolor
   * material's `paperGrainStrength`, `paperTooth`, and `granulation`
   * knobs.
   *
   * Paper textures live in a separate registry from brush textures
   * because they are a different architectural concept: paper
   * texture is a property of the surface / document, not of the
   * brush. Mixing them lets a host accidentally bind a brush
   * grain pattern as the canvas paper or vice versa. The R channel
   * carries the paper height field (0 = valley, 1 = peak); other
   * channels are ignored. RGBA8 sources tile seamlessly when the
   * source bytes themselves do.
   *
   * Implementations that don't support paper texture should noop
   * both methods AND not advertise
   * `RendererCapabilities.supportsWatercolorPaperTexture`. The
   * engine refuses to begin a watercolor stroke that requests a
   * real paper texture against an unsupported renderer.
   */
  registerPaperTexture?(paperId: string, source: BrushTextureSource): void
  releasePaperTexture?(paperId: string): void

  /**
   * Plan 2 — register a document-fixed surface/substrate texture.
   * Mirrors {@link registerPaperTexture} but uses the unified surface
   * registry. Renderers that support surface textures should implement
   * this; legacy renderers can continue to implement
   * {@link registerPaperTexture}.
   */
  registerSurfaceTexture?(surfaceId: string, source: SurfaceSource): void
  releaseSurfaceTexture?(surfaceId: string): void

  /**
   * Set the current document substrate for visual background rendering.
   * When called with a surfaceId, the renderer should draw the substrate
   * as the document background before layer compositing.
   * When called with null, no substrate is rendered.
   * @param surfaceId - The registered surface ID, or null to clear
   * @param baseColor - Optional RGB tint from the substrate preset's
   *   visual params, used by the substrate rendering shader
   * @param heightStrength - Optional height bump strength from the preset
   */
  setDocumentSubstrate?(surfaceId: string | null, baseColor?: readonly [number, number, number], heightStrength?: number): void

  beginActiveStroke(strokeId: StrokeId, config: LockedStrokeConfig): void
  drawStamps(strokeId: StrokeId, stamps: readonly StampCommand[]): void
  compositeActiveStrokeIntoLayer(strokeId: StrokeId, layerId: LayerId): void
  discardActiveStroke(strokeId: StrokeId): void

  /**
   * PaintSource stroke preview — temporary RGBA tiles displayed above
   * the document while a PaintSource stroke (BrushCoverageMask ×
   * PaintSource) is active. The supplied tiles already carry the
   * masked-source pixels the engine plans to commit at finalize, so
   * preview and final cannot diverge.
   *
   * Tiles are tile-grid aligned (`tileX * tileSize, tileY * tileSize`,
   * 128×128 by default) and arrive incrementally as new stamps land.
   * Renderers should overlay them above all layer content. They MUST
   * NOT be written into the target layer texture by this call — the
   * engine commits the same pixels itself, tile-locally, at finalize.
   *
   * Cleared by {@link DrawingRenderer.discardActiveStroke}. A renderer
   * that does not implement this method effectively renders no
   * preview; the engine still commits correct pixels at finalize.
   */
  previewPaintSourceStrokeTiles?(
    strokeId: StrokeId,
    tiles: readonly {
      readonly tileX: number
      readonly tileY: number
      readonly tileSize: number
      readonly pixels: Uint8Array
    }[],
  ): void

  /**
   * Wet-paint pipeline — parallel to `drawStamps`/`composite...` for watercolor
   * material layers. Deposits go straight into per-layer pigment textures; the
   * K-M compositor produces the visible display RGBA that `presentScene` blits.
   * Implementations unable to support wet simulation (low tier, missing GL
   * extensions) should noop these methods so stroke dispatch degrades gracefully.
   */
  beginWetLayer?(layerId: LayerId, params: ResolvedWatercolorParams): void
  endWetLayer?(layerId: LayerId): void
  depositWetSplat?(layerId: LayerId, splats: readonly WetSplatCommand[], params: ResolvedWatercolorParams): void
  /** Advance the simulation state by `dtMs` for `layerId`. Phase 1 noop. */
  tickWetSimulation?(layerId: LayerId, dtMs: number, params: ResolvedWatercolorParams): void
  /** Bake the K-M display output back into the layer's RGBA8 texture on full dry. */
  bakeDryWetLayer?(layerId: LayerId): void
  /**
   * Diagnostic: replace the layer's visible RGBA8 with a false-color view of
   * the wet simulation's internal state — wetness / water / velocity /
   * accumulated pigment mass / evaporate-edge factor / wet-vs-mass mismatch.
   * Used by the visual-tests harness to capture the specific regressions the
   * watercolor polish pass is chasing; production code should never call this.
   */
  bakeWetDebugView?(layerId: LayerId, channel: WetDebugViewChannel): void
  /** Discard the wet-sim state for a layer without baking (stroke cancel). */
  discardWetLayer?(layerId: LayerId): void
  /** Introspection: is the layer currently participating in wet simulation? */
  isWetLayer?(layerId: LayerId): boolean

  /** Read RGBA from a layer texture at a tile location (used by history). */
  readLayerTile(layerId: LayerId, tileX: number, tileY: number, tileSize: number): Uint8Array
  /** Write RGBA into a layer texture at a tile location (used by undo/redo). */
  writeLayerTile(layerId: LayerId, tileX: number, tileY: number, tileSize: number, pixels: Uint8Array): void

  presentScene(viewport: ViewportTransform, state: ViewportState): void

  /**
   * When enabled, the screen framebuffer is cleared to transparent instead of
   * the document background colour. This lets a CSS pasteboard colour show
   * through behind the document area. The document scratch FBO still clears to
   * the document background, so the document itself renders correctly on top.
   */
  setPasteboardClear?(enabled: boolean): void

  /**
   * Namespaced material capabilities keyed by .
   * Each family module checks its own keys at stroke begin time.
   */
  readonly materialCapabilities?: ReadonlyMap<MaterialCapabilityKey, boolean>
  /** Register a family-specific renderer extension. */
  registerMaterialExtension?(ext: MaterialRendererExtension<any>): void
  /** Look up a registered family extension, or null if none. */
  getMaterialExtension?(family: string): MaterialRendererExtension<any> | null

  exportFlat(options: FlatExportOptions): Promise<FlatExportResult>

  onContextLost(handler: () => void): () => void
  onContextRestored(handler: () => void): () => void
}
