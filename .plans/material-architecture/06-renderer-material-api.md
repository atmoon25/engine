# 06 — Renderer Material Capability & API Surface Pattern

**Status:** Opinionated proposal  
**Date:** 2026-05-25  
**Context:** Watercolor's 4 flat capability flags and family-specific wet-sim APIs have grown organically. Acrylic/oil already use the renderer differently (live material tile path). New families (gouache, ink, pastel, marker) will arrive. The pattern must scale without turning `DrawingRenderer` into a monolithic switch board.

---

## 1. The Problem

### 1.1 Flat Flags Don't Scale

```typescript
// Current — packages/core/src/types/renderer.ts
export type RendererCapabilities = {
  readonly gpuVendor?: string
  readonly gpuRenderer?: string
  readonly maxTextureSize?: number
  readonly supportsConstrainedWetStrokes?: boolean    // watercolor-only
  readonly supportsTexturedWetSplatDeposit?: boolean  // watercolor-only
  readonly supportsPerPixelWetPaintSourceDeposit?: boolean // watercolor-only
  readonly supportsWatercolorPaperTexture?: boolean   // watercolor-only
}
```

Every new material family adds more flat booleans. Acrylic would add `supportsAcrylicHeightMap`, `supportsAcrylicWetEdge`, `supportsAcrylicImpasto` — and the namespace is global. Two families can't both use `supportsConstrainedWetStrokes` without collision.

### 1.2 Family-Specific API Methods Are Optional But Coupled

```typescript
// Current — DrawingRenderer interface
export interface DrawingRenderer {
  // General API
  beginActiveStroke(strokeId, config): void
  drawStamps(strokeId, stamps): void
  compositeActiveStrokeIntoLayer(strokeId, layerId): void
  previewPaintSourceStrokeTiles?(strokeId, tiles): void
  
  // Watercolor-specific (mixed into the interface)
  beginWetLayer?(layerId, params): void
  endWetLayer?(layerId): void
  depositWetSplat?(layerId, splats, params): void
  tickWetSimulation?(layerId, dt, params): void
  bakeDryWetLayer?(layerId): void
  bakeWetDebugView?(layerId, channel): void
  discardWetLayer?(layerId): void
  isWetLayer?(layerId): boolean
}
```

Each optional method is prefixed with `?` and checked with `?.` at every call site. Acrylic/oil would add `commitLiveMaterialStroke?`, `previewLiveMaterialTiles?` — the interface grows unboundedly and every caller type-narrows with `?.`.

### 1.3 Capability Checking Is Scattered

In `stroke-ops.ts`, watercolor capability checks happen at `beginStrokeOp` as inline conditional blocks:

```typescript
// stroke-ops.ts lines ~374-522
const caps = ctx.renderer.getCapabilities?.() ?? {}
if (!caps.supportsConstrainedWetStrokes) { /* reject */ }
if (!caps.supportsTexturedWetSplatDeposit) { /* reject */ }
if (!caps.supportsPerPixelWetPaintSourceDeposit) { /* reject */ }
if (!caps.supportsWatercolorPaperTexture) { /* reject */ }
```

Each new family repeats this pattern. There's no dispatch table, no registration point, no way for a family to say "here are my preconditions, check them."

### 1.4 The introspectCapabilities Function Is Monolithic

In `packages/renderer-webgl/src/renderer.ts`, the `introspectCapabilities` function unconditionally sets all watercolor flags to `true`:

```typescript
const introspectCapabilities = (gl: WebGL2RenderingContext): RendererCapabilities => {
  const caps = {}
  // ... gpu info ...
  caps.supportsConstrainedWetStrokes = true
  caps.supportsTexturedWetSplatDeposit = true
  caps.supportsPerPixelWetPaintSourceDeposit = true
  caps.supportsWatercolorPaperTexture = true
  return caps
}
```

A WebGPU renderer would copy-paste this whole block and only vary what it actually supports.

---

## 2. Design Goals

1. **Namespaced capabilities** — each material family owns its capability namespace. No flag collisions.
2. **Pluggable API surface** — families register their renderer API methods via a registry, not by adding optional methods to `DrawingRenderer`.
3. **One switch, one place** — the engine maps material family → capability check + API dispatch in a single routing function, not scattered conditionals.
4. **Tier-aware** — capabilities declare which performance tier(s) they require. A low-tier device sees a different capability set.
5. **Renderer-agnostic** — the pattern works for WebGL, WebGPU, Canvas2D, and headless renderers.
6. **Backward-compatible** — existing watercolor code path works unchanged after migration. The new pattern coexists until all families migrate.

---

## 3. The Pattern

### 3.1 Namespaced Capabilities

Replace flat booleans with a namespace-keyed map:

```typescript
// packages/core/src/types/renderer.ts

/** 
 * Renderer capabilities, namespaced by material family.
 * 
 * The engine queries these via `renderer.getCapabilities()?.get('family:capability')`.
 * Each family module knows its own capability keys and checks them at stroke begin.
 * 
 * Convention:
 *   - `base:*` — capabilities shared across all renderers (maxTextureSize, gpu info)
 *   - `watercolor:*` — watercolor-specific  
 *   - `acrylic:*` — acrylic-specific
 *   - `oil:*` — oil-specific
 */
export type CapabilityKey = `base:${string}` | `${MaterialFamily}:${string}`

/**
 * A Map-like container for capabilities. Using a Map instead of a plain object
 * so families can iterate, merge, and test without `hasOwnProperty` checks.
 * Serializes to Record<string, boolean | number | string> for diagnostics/export.
 */
export type RendererCapabilities = ReadonlyMap<CapabilityKey, boolean | number | string>

/** Well-known base capability keys. */
export const BASE_CAPABILITIES = {
  GPU_VENDOR:        'base:gpuVendor',
  GPU_RENDERER:      'base:gpuRenderer',
  MAX_TEXTURE_SIZE:  'base:maxTextureSize',
} as const
```

Watercolor capability keys (migrated from flat booleans):

```typescript
// packages/core/src/types/wet-sim.ts  (or a new watercolor-capabilities.ts)

export const WATERCOLOR_CAPABILITIES = {
  CONSTRAINED_WET_STROKES:       'watercolor:constrainedWetStrokes',
  TEXTURED_WET_SPLAT_DEPOSIT:    'watercolor:texturedWetSplatDeposit',
  PER_PIXEL_WET_PAINT_DEPOSIT:   'watercolor:perPixelWetPaintSourceDeposit',
  PAPER_TEXTURE:                 'watercolor:paperTexture',
  // Future:
  // WET_KEYFRAME_UNDO:          'watercolor:wetKeyframeUndo',
  // MULTI_LAYER_WET_COMPOSITE:  'watercolor:multiLayerWetComposite',
} as const
```

Acrylic capability keys (new):

```typescript
// packages/core/src/materials/acrylic-capabilities.ts

export const ACRYLIC_CAPABILITIES = {
  LIVE_MATERIAL_TILES:         'acryclic:liveMaterialTiles',
  HEIGHT_MAP_SURFACE:          'acryclic:heightMapSurface',
  DRYING_VELOCITY:             'acryclic:dryingVelocity',
  IMPASTO_RENDER:              'acryclic:impastoRender',
  // Future:
  // WET_ON_WET_BLEND:         'acryclic:wetOnWetBlend',
} as const
```

**Why Map over flat object:**
- Namespaced keys prevent collisions (`watercolor:paperTexture` vs `acrylic:paperTexture`)
- Families can iterate only their own keys without checking prefixes
- Can be made reactive — a `Proxy`-backed map could log missing-capability queries
- Serializes cleanly for diagnostics/export (`Map → Record<string, unknown>`)

### 3.2 Renderer Material Extension Registry

Instead of adding optional methods to `DrawingRenderer`, families register API surfaces through a renderer extension registry:

```typescript
// packages/core/src/types/renderer.ts

/**
 * A capability-gated API surface. Each material family registers one
 * (or more) extensions on the renderer at initialization time.
 * 
 * The extension pattern uses an abstract method dispatch instead of
 * optional interface methods:
 *   - `renderer.extensions.get('watercolor')` returns the watercolor
 *     extension (or null if the renderer doesn't support it).
 *   - The family module calls `ext.depositWetSplat(...)` directly
 *     — no `?.` checks, no type narrowing.
 *   - If the extension is null, the family falls back to its
 *     software path or rejects the stroke.
 */
export interface MaterialRendererExtension {
  /** The material family this extension serves. */
  readonly family: MaterialFamily
  
  /** 
   * Capability keys this extension requires the renderer to advertise.
   * The engine checks these at stroke begin. If the renderer doesn't
   * have them, the stroke is rejected or degraded.
   */
  readonly requiredCapabilities: readonly CapabilityKey[]
  
  /**
   * Called once after the renderer initializes. The extension can
   * allocate GPU resources, compile shader programs, etc.
   * Returns the capability keys it actually supports (may be a subset
   * of requiredCapabilities if the GPU is limited).
   */
  initialize?(): CapabilityKey[] | Promise<CapabilityKey[]>
  
  /** Called when the renderer is disposed. */
  dispose?(): void
  
  /** Called after a context loss to let the extension rebuild GPU resources. */
  rebuild?(): void
}
```

The `DrawingRenderer` interface gains an extension registry but loses all optional family-specific methods:

```typescript
// packages/core/src/types/renderer.ts — revised DrawingRenderer

export interface DrawingRenderer {
  // Core lifecycle (unchanged)
  initialize(canvas: HTMLCanvasElement): void
  dispose(): void
  
  // Capabilities — now a Map
  getCapabilities(): RendererCapabilities
  
  // Memory stats (unchanged)
  getMemoryStats?(): RendererMemoryStats

  // Document lifecycle (unchanged)  
  attachDocument(snapshot: DocumentSnapshot): void
  detachDocument(): void
  resizeDocument(size: Size): void
  ensureLayerTexture(layer: Layer, size: Size): void
  releaseLayerTexture(layerId: LayerId): void
  
  // General asset registries (unchanged — shared by all families)
  registerBrushTexture(assetRef: string, source: BrushTextureSource): void
  releaseBrushTexture(assetRef: string): void
  registerPaperTexture?(paperId: string, source: BrushTextureSource): void
  releasePaperTexture?(paperId: string): void
  
  // Active stroke (unchanged)
  beginActiveStroke(strokeId: StrokeId, config: LockedStrokeConfig): void
  drawStamps(strokeId: StrokeId, stamps: readonly StampCommand[]): void
  compositeActiveStrokeIntoLayer(strokeId: StrokeId, layerId: LayerId): void
  discardActiveStroke(strokeId: StrokeId): void
  
  // PaintSource preview (unchanged)
  previewPaintSourceStrokeTiles?(strokeId: StrokeId, tiles: readonly PaintSourceTile[]): void
  
  // --- NEW: Extension registry ---
  /**
   * Register a material extension. Called by the renderer constructor
   * or by the engine during module boot. Returns the capability keys
   * this extension actually supports (may differ from
   * `extension.requiredCapabilities` after GPU probing).
   */
  registerMaterialExtension(extension: MaterialRendererExtension): CapabilityKey[]
  
  /**
   * Look up a registered extension. Returns null if the renderer
   * does not support this material family.
   */
  getMaterialExtension(family: MaterialFamily): MaterialRendererExtension | null
  
  // --- REMOVED: all optional wet-sim methods ---
  // These move into the watercolor extension:
  //   beginWetLayer?
  //   endWetLayer?
  //   depositWetSplat?
  //   tickWetSimulation?
  //   bakeDryWetLayer?
  //   bakeWetDebugView?
  //   discardWetLayer?
  //   isWetLayer?
  
  // Remaining general-purpose methods (unchanged)
  readLayerTile(layerId: LayerId, tileX: number, tileY: number, tileSize: number): Uint8Array
  writeLayerTile(layerId: LayerId, tileX: number, tileY: number, tileSize: number, pixels: Uint8Array): void
  presentScene(viewport: ViewportTransform, state: ViewportState): void
  setPasteboardClear?(enabled: boolean): void
  exportFlat(options: FlatExportOptions): Promise<FlatExportResult>
  onContextLost(handler: () => void): () => void
  onContextRestored(handler: () => void): () => void
}
```

### 3.3 Watercolor Extension — Concrete Shape

The existing wet-sim API methods become a `MaterialRendererExtension`:

```typescript
// packages/renderer-webgl/src/extensions/watercolor-extension.ts

import type { MaterialRendererExtension, CapabilityKey } from '@drawtopia/engine-core'
import type { WetSplatCommand, ResolvedWatercolorParams, WetDebugViewChannel } from '@drawtopia/engine-core'

/** 
 * Watercolor-specific renderer API. Formerly optional methods on
 * DrawingRenderer, now a first-class extension.
 */
export interface WatercolorRendererExtension extends MaterialRendererExtension {
  readonly family: 'watercolor'
  readonly requiredCapabilities: readonly CapabilityKey[]
  
  // Wet layer lifecycle
  beginWetLayer(layerId: LayerId, params: ResolvedWatercolorParams): void
  endWetLayer(layerId: LayerId): void
  discardWetLayer(layerId: LayerId): void
  
  // Wet deposit
  depositWetSplat(layerId: LayerId, splats: readonly WetSplatCommand[], params: ResolvedWatercolorParams): void
  
  // Simulation
  tickWetSimulation(layerId: LayerId, dtMs: number, params: ResolvedWatercolorParams): void
  bakeDryWetLayer(layerId: LayerId): void
  
  // Diagnostics
  bakeWetDebugView(layerId: LayerId, channel: WetDebugViewChannel): void
  
  // Query
  isWetLayer(layerId: LayerId): boolean
}
```

The WebGL renderer creates and registers the extension during `initialize`:

```typescript
// packages/renderer-webgl/src/renderer.ts — initialize, revised

import { createWatercolorExtension } from './extensions/watercolor-extension.js'

// Inside initialize():
const watercolorExt = createWatercolorExtension({ gl, state, wetSim, /* ... all deps */ })
const wcCaps = renderer.registerMaterialExtension(watercolorExt)
capabilities = new Map([
  ['base:gpuVendor', caps.gpuVendor],
  ['base:gpuRenderer', caps.gpuRenderer],
  ['base:maxTextureSize', caps.maxTextureSize],
  ...wcCaps.map(k => [k, true] as const),
])
```

The extension constructor replaces the old monolithic `introspectCapabilities`:

```typescript
// packages/renderer-webgl/src/extensions/watercolor-extension.ts — construction

export const createWatercolorExtension = (deps: WatercolorExtensionDeps): WatercolorRendererExtension => {
  // Probe GL extensions needed for float textures, etc.
  const supportsFloat = deps.gl.getExtension('EXT_color_buffer_float') != null
  
  const supportedCaps: CapabilityKey[] = []
  
  // Constrained wet strokes: always supported if we have float textures
  if (supportsFloat) {
    supportedCaps.push(WATERCOLOR_CAPABILITIES.CONSTRAINED_WET_STROKES)
  }
  
  // Textured deposit: depends on the wet-deposit shader being compiled
  // (always true for WebGL renderer)
  supportedCaps.push(WATERCOLOR_CAPABILITIES.TEXTURED_WET_SPLAT_DEPOSIT)
  
  // Per-pixel PaintSource: needs float + instanced drawing
  if (supportsFloat) {
    supportedCaps.push(WATERCOLOR_CAPABILITIES.PER_PIXEL_WET_PAINT_DEPOSIT)
  }
  
  // Paper texture: always supported (shader gates on null)
  supportedCaps.push(WATERCOLOR_CAPABILITIES.PAPER_TEXTURE)
  
  return {
    family: 'watercolor',
    requiredCapabilities: Object.values(WATERCOLOR_CAPABILITIES),
    initialize() { return supportedCaps },
    // ... all the method implementations moved from renderer.ts
  }
}
```

### 3.4 Acrylic Extension Example

```typescript
// packages/renderer-webgl/src/extensions/acrylic-extension.ts

export interface AcrylicRendererExtension extends MaterialRendererExtension {
  readonly family: 'acrylic'
  readonly requiredCapabilities: readonly CapabilityKey[]
  
  commitLiveMaterialStroke(
    runtime: LiveMaterialStrokeRuntime,
    tiles: readonly MaterialTileSnapshot[],
  ): LiveMaterialCommitResult
  
  previewLiveMaterialTiles?(
    strokeId: StrokeId,
    tiles: readonly { tileX: number; tileY: number; tileSize: number; pixels: Uint8Array }[],
  ): void
  
  readMaterialTile(
    layerId: LayerId,
    tileX: number,
    tileY: number,
  ): MaterialTileSnapshot | null
  
  writeMaterialTiles(
    layerId: LayerId,
    tiles: readonly MaterialTileSnapshot[],
  ): void
}
```

### 3.5 Stroke Begin — Unified Capability Check

Instead of scattered `if (!caps.supportsX)` checks, a single routing function in `stroke-ops.ts` queries extensions:

```typescript
// packages/core/src/engine/operations/stroke-ops.ts — revised capability gate

const checkMaterialCapabilities = (
  ctx: StrokeOpsContext,
  route: MaterialStrokeRoute,
  caps: RendererCapabilities,
): EngineResult<void> => {
  if (route.kind === 'classic-raster' || route.kind === 'paint-source-raster') {
    return ok(undefined) // no capability requirements
  }
  
  if (route.kind === 'watercolor-wet') {
    const ext = ctx.renderer.getMaterialExtension('watercolor')
    if (!ext) {
      return err('unsupported_feature',
        'this renderer does not have a watercolor extension')
    }
    // Check each required capability
    for (const key of ext.requiredCapabilities) {
      if (!caps.has(key)) {
        return err('unsupported_feature',
          `renderer missing watercolor capability: ${key}`)
      }
    }
    return ok(undefined)
  }
  
  if (route.kind === 'live-material-acrylic' || route.kind === 'live-material-oil') {
    const family = route.kind === 'live-material-acrylic' ? 'acrylic' : 'oil'
    const ext = ctx.renderer.getMaterialExtension(family)
    if (!ext) {
      return err('unsupported_feature',
        `this renderer does not have a ${family} extension`)
    }
    // Check each required capability
    for (const key of ext.requiredCapabilities) {
      if (!caps.has(key)) {
        return err('unsupported_feature',
          `renderer missing ${family} capability: ${key}`)
      }
    }
    return ok(undefined)
  }
  
  if (route.kind === 'unsupported-material') {
    return err('unsupported_feature', route.reason)
  }
  
  return ok(undefined)
}
```

The old inline checks for `supportsConstrainedWetStrokes`, `supportsTexturedWetSplatDeposit`, etc. are replaced by iterating `ext.requiredCapabilities`. The error messages are generated from the capability key itself, so families don't need to hand-author error messages for every flag.

### 3.6 Stroke Dispatch — Extension-Based Routing

The `drawStampsOrSplats` function uses extensions instead of `?.` checks:

```typescript
// Revised drawStampsOrSplats

const drawStampsOrSplats = (
  ctx: StrokeOpsContext,
  managed: ManagedSession,
  stamps: readonly StampCommand[],
): void => {
  if (stamps.length === 0) return
  const id = managed.session.id
  
  if (liveMaterialStrokes.has(managed)) {
    dispatchLiveMaterialStamps(ctx, managed, stamps)
    return
  }
  
  if (paintSourceStrokes.has(managed)) {
    dispatchPaintSourceStamps(ctx, managed, stamps)
    return
  }
  
  if (wetStrokes.has(managed)) {
    const ext = ctx.renderer.getMaterialExtension('watercolor')
    if (!ext) {
      // Fallback — should not happen because beginStroke checked capabilities
      ctx.renderer.drawStamps(id, stamps)
      return
    }
    const wcExt = ext as WatercolorRendererExtension
    const layerId = managed.session.config.targetLayerId
    const wet = getWetSimModule(ctx)
    const state = wet?.getStrokeState(id)
    if (!wet || !state) {
      ctx.renderer.drawStamps(id, stamps)
      return
    }
    const paintSourceState = wetPaintSourceState.get(managed)
    const stampPathState = wetStampPathState.get(managed)
    const splats = stampsToWetSplats({
      stamps,
      resolvedParams: state.resolvedParams,
      strokeKS: state.ks,
      ...(paintSourceState ? { paintSourceState } : {}),
      ...(stampPathState ? { stampPathState } : {}),
    })
    wcExt.depositWetSplat(layerId, splats, state.resolvedParams)
    return
  }
  
  ctx.renderer.drawStamps(id, stamps)
}
```

### 3.7 Capability → Performance Tier Mapping

Not all capabilities are available on every tier. The `MaterialRendererExtension` declares a `getTierCapabilities(tier)` method:

```typescript
// Extension interface — revised with tier awareness

export interface MaterialRendererExtension {
  readonly family: MaterialFamily
  readonly requiredCapabilities: readonly CapabilityKey[]
  initialize?(): CapabilityKey[] | Promise<CapabilityKey[]>
  dispose?(): void
  rebuild?(): void
  
  /**
   * Return the subset of capabilities available at a given performance tier.
   * Defaults to returning all initialized capabilities for all tiers.
   * Low-tier renderers may strip float-texture-dependent capabilities.
   */
  getTierCapabilities?(tier: PerformanceTier): readonly CapabilityKey[]
}
```

Watercolor's tier-capability mapping:

```typescript
// In createWatercolorExtension

getTierCapabilities(tier: PerformanceTier): readonly CapabilityKey[] {
  switch (tier) {
    case 'low':
      // Low tier: no wet simulation at all. Watercolor falls back
      // to classic stamps. Only basic constrained-stroke support.
      return [WATERCOLOR_CAPABILITIES.CONSTRAINED_WET_STROKES]
    case 'medium':
      // Medium tier: deposit + basic tick, no paper texture
      return [
        WATERCOLOR_CAPABILITIES.CONSTRAINED_WET_STROKES,
        WATERCOLOR_CAPABILITIES.TEXTURED_WET_SPLAT_DEPOSIT,
      ]
    case 'high':
      // High tier: everything
      return Object.values(WATERCOLOR_CAPABILITIES)
  }
}
```

Acrylic's tier-capability mapping:

```typescript
// In createAcrylicExtension

getTierCapabilities(tier: PerformanceTier): readonly CapabilityKey[] {
  switch (tier) {
    case 'low':
      // Live material tiles are CPU-only; fallback to classic stamps
      return []
    case 'medium':
      return [ACRYLIC_CAPABILITIES.LIVE_MATERIAL_TILES]
    case 'high':
      return Object.values(ACRYLIC_CAPABILITIES)
  }
}
```

The engine merges tier + extension capabilities at `beginStroke` time:

```typescript
// In beginStrokeOp

const tier = ctx.performance.getTier()
const ext = ctx.renderer.getMaterialExtension(family)
const tierCaps = ext?.getTierCapabilities?.(tier) ?? []
const caps = ctx.renderer.getCapabilities()

for (const key of tierCaps) {
  if (!caps.has(key)) {
    return err('unsupported_feature',
      `${family} capability '${key}' required at '${tier}' tier but not available`)
  }
}
```

This creates a **triple gating** pattern:
1. **Extension exists** → renderer has the family at all
2. **Tier says it's allowed** → performance manager permits it
3. **Capability is set in the Map** → GPU/extensions actually support it

### 3.8 Engine Discovery of Renderer Capabilities

The engine discovers what a renderer supports through two channels:

```typescript
// packages/core/src/engine/engine.ts — discovery

export const probeRendererFamilies = (renderer: DrawingRenderer): MaterialFamily[] => {
  const caps = renderer.getCapabilities()
  const families: MaterialFamily[] = []
  
  // Check which material-family extensions are registered
  for (const family of ['watercolor', 'acrylic', 'oil', 'gouache'] as MaterialFamily[]) {
    const ext = renderer.getMaterialExtension(family)
    if (ext) {
      // Double-check: is at least one capability advertised?
      const hasAnyCap = ext.requiredCapabilities.some(key => caps.has(key))
      if (hasAnyCap) families.push(family)
    }
  }
  
  return families
}
```

The modules layer already uses `OfficialEngineModule.getCapabilities(): string[]` to declare module capabilities. The renderer extension registry integrates with this:

```typescript
// In MaterialsModule or WetSimulationModule

getCapabilities(): string[] {
  // The module's capabilities += what the renderer actually supports
  const rendererFamilies = probeRendererFamilies(this.renderer)
  const caps: string[] = [STANDARD_CAPABILITIES.LAYER_MATERIAL_RASTER]
  if (rendererFamilies.includes('watercolor')) caps.push('module:wet-simulation')
  if (rendererFamilies.includes('acrylic')) caps.push('module:acrylic')
  if (rendererFamilies.includes('oil')) caps.push('module:oil')
  return caps
}
```

This means **module capabilities and renderer capabilities are always in sync** — a module can never claim support for a family the renderer doesn't back.

### 3.9 What Goes in the Shared Base vs Family-Specific

**Shared base capability set** (always present, never optional):

| Key | Type | Description |
|-----|------|-------------|
| `base:maxTextureSize` | `number` | Max texture dimension in pixels |
| `base:gpuVendor` | `string` | GPU vendor string |
| `base:gpuRenderer` | `string` | GPU renderer string |
| `base:supportsInstancedDraw` | `boolean` | Instanced rendering available |
| `base:supportsFloatTextures` | `boolean` | Float color buffers available |
| `base:supportsStorageTextures` | `boolean` | Compute-shader storage textures |

**Family-specific capability sets** (namespaced by family):

| Key | Type | Description | Tier Gate |
|-----|------|-------------|-----------|
| `watercolor:constrainedWetStrokes` | `boolean` | Mask-safe wet deposit | medium+ |
| `watercolor:texturedWetSplatDeposit` | `boolean` | Brush texture affects deposit mass | medium+ |
| `watercolor:perPixelWetPaintSourceDeposit` | `boolean` | Per-fragment pigment atlas | high |
| `watercolor:paperTexture` | `boolean` | Paper height-map sampling | high |
| `acrylic:liveMaterialTiles` | `boolean` | CPU material tile state | medium+ |
| `acrylic:heightMapSurface` | `boolean` | GPU impasto height map | high |
| `acrylic:dryingVelocity` | `boolean` | GPU drying simulation | high |
| `oil:liveMaterialTiles` | `boolean` | CPU material tile state (oil) | medium+ |
| `oil:heightMapSurface` | `boolean` | GPU impasto height map (oil) | high |
| `oil:dryingVelocity` | `boolean` | GPU drying simulation | high |

The shared base is populated by the renderer constructor, not by extensions. Extensions only add family-specific keys.

---

## 4. Code Sketches — Key Integration Points

### 4.1 WebGL Renderer — Extension Registration

```typescript
// packages/renderer-webgl/src/renderer.ts — revised

import { createWatercolorExtension } from './extensions/watercolor-extension.js'
import { createAcrylicExtension } from './extensions/acrylic-extension.js'

// New: extension registry
const extensions = new Map<MaterialFamily, MaterialRendererExtension>()

const renderer: DrawingRenderer = {
  // ... existing methods unchanged ...
  
  registerMaterialExtension(extension: MaterialRendererExtension): CapabilityKey[] {
    const ext = extensions.get(extension.family)
    if (ext) throw new Error(`extension for ${extension.family} already registered`)
    extensions.set(extension.family, extension)
    
    // Let the extension initialize and return supported capabilities
    if (extension.initialize) {
      return extension.initialize()
    }
    return [...extension.requiredCapabilities]
  },
  
  getMaterialExtension(family: MaterialFamily): MaterialRendererExtension | null {
    return extensions.get(family) ?? null
  },
  
  // Context loss recovery: rebuild all extensions
  onRestored(() => {
    rebuildGpuResources()
    for (const ext of extensions.values()) {
      ext.rebuild?.()
    }
    contextLost = false
  }),
  
  // Dispose: dispose all extensions
  dispose() {
    // ... existing cleanup ...
    for (const ext of extensions.values()) {
      ext.dispose?.()
    }
    extensions.clear()
  },
}
```

### 4.2 WebGL Renderer — Initialization with Extensions

```typescript
// Inside initialize()
initialize(c: HTMLCanvasElement) {
  // ... context acquisition, store creation, program compilation ...
  
  // Register watercolor extension
  const wcExt = createWatercolorExtension({
    gl: gl!, state: state!, wetSim: wetSim!,
    wetDeposit: wetDeposit!, kmComposite: kmComposite!,
    wetSeed: wetSeed!, wetDiffuse: wetDiffuse!,
    wetEvaporate: wetEvaporate!, wetCapillary: wetCapillary!,
    wetAdvect: wetAdvect!, wetDebugView: wetDebugView!,
    wetEdgeDeposit: wetEdgeDeposit!,
    layers: layers!, paperTextures: paperTextures!,
    activeMaskTextureRef: () => activeMaskTexture,
    activeConfigRef: () => activeConfig,
    activeWetBrushTextureRef: () => activeWetBrushTexture,
    activeWetBrushShapeAssetRef: () => activeWetBrushShapeAsset,
  })
  const wcCaps = renderer.registerMaterialExtension(wcExt)
  
  // Register acrylic extension (if GPU supports it)
  let allCaps: [CapabilityKey, boolean | number | string][] = [
    ['base:gpuVendor', glInfo.vendor],
    ['base:gpuRenderer', glInfo.renderer],
    ['base:maxTextureSize', glInfo.maxTextureSize],
  ]
  
  // Merge extension capabilities
  for (const key of wcCaps) allCaps.push([key, true])
  
  capabilities = new Map(allCaps)
}
```

### 4.3 Stroke-Ops — Revised Capability Gate

```typescript
// packages/core/src/engine/operations/stroke-ops.ts — revised gate

/**
 * Single capability-gate function that replaces the 4 inline blocks.
 * Called once per stroke at begin time, after route selection.
 */
const checkMaterialCapabilities = (
  ctx: StrokeOpsContext,
  route: MaterialStrokeRoute,
  tier: PerformanceTier,
): EngineResult<void> => {
  // Only live-material and watercolor routes need capability checks
  if (!isLiveMaterialRoute(route) && route.kind !== 'watercolor-wet') {
    return ok(undefined)
  }
  
  const family = route.kind === 'watercolor-wet'
    ? 'watercolor'
    : route.kind === 'live-material-acrylic'
      ? 'acrylic'
      : 'oil'
  
  const ext = ctx.renderer.getMaterialExtension(family)
  if (!ext) {
    return err('unsupported_feature',
      `renderer does not support family '${family}' — no extension registered`)
  }
  
  const caps = ctx.renderer.getCapabilities()
  const tierCaps = ext.getTierCapabilities?.(tier) ?? ext.requiredCapabilities
  
  const missing = tierCaps.filter(key => !caps.has(key))
  if (missing.length > 0) {
    return err('unsupported_feature',
      `renderer missing capabilities for ${family} at tier ${tier}: ` +
      missing.join(', '))
  }
  
  return ok(undefined)
}
```

This **replaces** the current `beginStrokeOp` section (~lines 369-522) that does 4 separate inline checks.

### 4.4 Watercolor Capability Check — Before vs After

**Before (current, stroke-ops.ts ~line 369-522):**
```
if (wouldBeWet) {
  if (!caps.supportsConstrainedWetStrokes) { reject }
}
if (hasTextureCoverage) {
  if (!caps.supportsTexturedWetSplatDeposit) { reject }
}
if (perPixel) {
  if (!caps.supportsPerPixelWetPaintSourceDeposit) { reject }
}
if (wantsPaper) {
  if (!caps.supportsWatercolorPaperTexture) { reject }
}
```

**After (proposed):**
```typescript
const capCheck = checkMaterialCapabilities(ctx, route, ctx.performance.getTier())
if (!capCheck.ok) return capCheck
```

The `WatercolorRendererExtension.getTierCapabilities` returns `[constrainedWetStrokes, texturedWetSplatDeposit, perPixelDeposit, paperTexture]` for high tier, and the loop checks all four in one pass.

---

## 5. Migration Path

### Phase 1 — Compatibility Layer (no breakage)
- Add `getMaterialExtension()` and `registerMaterialExtension()` to `DrawingRenderer` interface with defaults
- Keep the old flat `RendererCapabilities` booleans AND add the Map
- The `introspectCapabilities` function populates both the Map AND the flat booleans
- Move the wet-sim methods off the interface into a temporary compat wrapper
- All existing callers still work via `?.`

### Phase 2 — Extensions Introduced
- Create `createWatercolorExtension()` that wraps all wet-sim APIs
- Register it during WebGL renderer initialization
- Mark the flat booleans as `@deprecated`
- The compat wrapper reads from the extension and delegates

### Phase 3 — Engine Migrates
- `stroke-ops.ts` uses `checkMaterialCapabilities()` instead of inline checks
- The wet-sim module retrieves the renderer extension instead of calling `?.` methods
- Live material module does the same for acrylic/oil

### Phase 4 — Legacy Removal
- Remove flat booleans from `RendererCapabilities`
- Remove optional wet-sim methods from `DrawingRenderer` interface
- The Map-based capabilities + extension registry are the only path

---

## 6. Design Rationale

### 6.1 Why Map Instead of Nested Object

```typescript
// Object approach (rejected):
type RendererCapabilities = {
  base: { gpuVendor: string; maxTextureSize: number }
  watercolor?: { constrainedWetStrokes: boolean; paperTexture: boolean }
  acrylic?: { liveMaterialTiles: boolean }
}

// Map approach (selected):
type RendererCapabilities = ReadonlyMap<`${string}:${string}`, boolean | number | string>
```

**Object rejected because:**
- TypeScript structural typing means optional nested objects widen to `undefined` everywhere
- Iterating all capabilities requires recursive traversal
- Merging two capability sets is non-trivial
- Each family needs a new type definition for its nested block

**Map selected because:**
- One flat type covers all families
- Iteration is idiomatic (`for...of` entries)
- Merging is `new Map([...a, ...b])`
- Key namespacing prevents collisions without nested types
- `caps.has('watercolor:paperTexture')` is a single expression

### 6.2 Why Extension Registry Instead of Plugin System

A full plugin system (dynamic `renderer.use(plugin)` with lifecycle hooks) would be more flexible but adds complexity that isn't needed yet. The extension registry is simpler:

- One registration call per family at init time
- Extensions are singletons, not hot-pluggable
- The engine doesn't need to manage extension ordering or dependencies
- Each extension owns exactly its family's API surface

If future requirements demand hot-plugging (e.g., lazy-load a material family only when the user first picks it), the registry can be promoted to a full plugin system without changing the extension interface.

### 6.3 Why Tier Gating Lives on the Extension

Tier gating is currently split between:
- `TierFeatureSet` in `features.ts` (controls textures, jitter, spacing)
- `isWetStroke()` in `stroke-ops.ts` (hardcodes `'low'` → skip wet sim)
- `getDegradationMode()` in wet-simulation module (returns `'degraded'` for low)

Moving it to `MaterialRendererExtension.getTierCapabilities()` unifies the logic:

```
Stroke begin → ask extension "what can you do at tier X?" →
  check against renderer capabilities →
  reject if anything missing
```

The module's `getDegradationMode()` becomes a pass-through that checks the extension's tier capability count:

```typescript
// In WetSimulationModule

getDegradationMode(ctx: ModuleContext): ModuleDegradationMode {
  const ext = renderer.getMaterialExtension('watercolor')
  if (!ext) return 'unsupported'
  const tierCaps = ext.getTierCapabilities?.(ctx.performanceTier) ?? []
  if (tierCaps.length === 0) return 'unsupported'
  if (tierCaps.length < ext.requiredCapabilities.length) return 'degraded'
  return 'full'
}
```

### 6.4 Why Capability Keys Are `${family}:${name}` Strings

String keys are more flexible than enum variants:

- **Serializable** — can be written to JSON for diagnostics, export, and multi-process debugging
- **Extensible** — third-party renderers can define their own without modifying core types
- **Queryable** — `caps.has('watercolor:paperTexture')` works with any map implementation
- **Composable** — `['watercolor:paperTexture', 'acrylic:heightMap'].every(k => caps.has(k))` checks cross-family requirements

The downside (no compile-time checking) is mitigated by const-object constants:

```typescript
caps.has(WATERCOLOR_CAPABILITIES.PAPER_TEXTURE)  // compile-time checked
```

---

## 7. Open Questions

1. **Extension lifecycle and context loss** — Should `rebuild()` be called for all extensions, or only those whose capabilities changed? Current proposal: call on all, let each decide internally.

2. **Extension-to-extension dependencies** — Could an acrylic extension depend on the watercolor extension's wet-sim textures? Not in v1. If needed, add `dependsOn: MaterialFamily[]` to the extension interface.

3. **Canvas2D renderer** — A Canvas2D renderer would register no extensions (or a minimal set of CPU-only capabilities). The extension registry makes this explicit: `getMaterialExtension('watercolor')` returns null → engine knows watercolor won't work.

4. **Tier re-evaluation** — `getTierCapabilities` is called once at stroke begin. If the tier changes mid-stroke (thermal throttling), the stroke continues with its initial capabilities. Mid-stroke tier degradation is a future concern.

---

## 8. Summary

| Concern | Current (Watercolor-Only) | Proposed (Multi-Family) |
|---------|--------------------------|------------------------|
| Capability storage | Flat boolean fields on `RendererCapabilities` | Namespaced `Map<CapabilityKey, ...>` |
| API method surface | Optional `?` methods on `DrawingRenderer` | `MaterialRendererExtension` per family |
| Capability checking | 4 separate inline blocks in `stroke-ops.ts` | Single `checkMaterialCapabilities()` loop |
| Tier gating | Hardcoded in `isWetStroke()`, `features.ts`, module `getDegradationMode()` | `Extension.getTierCapabilities(tier)` |
| New family addition | Add flat field + optional method + inline checks | Create extension class + register it |
| Renderer discovery | Hardcoded `introspectCapabilities()` | Extension `initialize()` returns supported keys |
| Cross-family collision | Direct field name collision | Namespace prefix prevents collision |
