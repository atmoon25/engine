# Material Surface Registry — Cross-Medium Substrate Architecture

**Status:** Plan  
**Author:** Architecture subagent  
**Date:** 2026-05-25  
**Phase:** Post-watercolor-generalization-analysis (branch `watercolor-generalization-analysis`)

---

## 1. Problem Statement

Watercolor has a paper-texture system:
- `paperId`, `paperScale`, `paperGrainStrength`, `paperTooth`, `granulation` — all live in `WatercolorLayerParams`
- A `PaperTextureStore` in the WebGL renderer manages GPU uploads, keyed by `paperId`
- The demo seeds four procedural paper height-maps (`cold-press-140`, `hot-press-140`, `rough-300`, `synthetic-smooth`)
- Only the R channel is used, interpreted as a height field (0 = valley, 1 = peak)

Acrylic/oil (live materials) already need surface interaction — currently using a **hardcoded procedural** `surfaceToothAt()` function in `live-material-stroke.ts` that mixes sine/cosine weave, thread lines, and noise flecks. This is:
- Not registered or shareable
- Not document-fixed (evaluated at CPU per-pixel, not sampled from a GPU texture)
- Tuned only for canvas weave, not extensible to paper, board, or future substrates
- Multiplied by a single `surfaceTooth` knob — no absorbency, no weave direction, no primer texture

Future media (gouache, ink, pastel, digital) will need their own surface interactions. We need a **single, unified surface registry** that:
1. Stores the texture asset once on GPU
2. Lets each material family declare which channels it reads and how it interprets them
3. Supports both registered RGBA assets **and** procedural surfaces
4. Is layer-scope, not brush-scope (the surface doesn't change mid-stroke)
5. Does not break existing watercolor paper behavior or tests

---

## 2. Surface Data Format — The RGBA Contract

Each surface is an RGBA8 texture with **REPEAT wrapping**, sampled in **document coordinates**. The four channels carry **orthogonal physical properties** of the substrate:

| Channel | Name           | Interpretation                    | Used by             |
|---------|----------------|-----------------------------------|---------------------|
| R       | `height`       | Micro-peak/valley height field    | Watercolor, Live    |
| G       | `absorbency`   | Absorption coefficient (0=sealed, 1=blotter) | Watercolor    |
| B       | `tooth`        | Mechanical grip / friction        | Live (acrylic/oil)  |
| A       | `weave`        | Directional anisotropy / thread   | Live (oil/acrylic)  |

### 2.1 Channel Semantics — Detailed

**R — Height field**  
Existing paper textures already pack height into R (0–255 mapped to 0.0–1.0). The wet-sim capillary pass uses height to channelize flow (`paperTooth`), the deposit pass uses it for coverage breakup (`paperGrainStrength`), and the K-M compositor uses it for granulation sedimentation. For live materials, height produces impasto-style bump mapping in the visibility renderer (`renderMaterialTileVisible` already computes normals from height).

**G — Absorbency**  
Currently `WatercolorLayerParams.absorbency` is a flat scalar. Moving it into the surface texture lets a substrate have **spatially varying absorbency** — sizing patterns, primer streaks, or canvas weave where the thread is less absorbent than the gap. Watercolor's wet-evaporate, capillary, and edge-deposit passes can sample this per-pixel. When absent (default/sentinel surface), a uniform value is used.

**B — Tooth**  
The mechanical grip of the surface. For watercolor this is secondary (rough paper has high tooth, smooth has low), but for acrylic/oil it directly controls how much pigment the surface picks up per stroke — the `surfaceToothAt()` function in `live-material-stroke.ts` currently synthesises this procedurally. Moving it to the texture lets an actual canvas-weave photo drive the tooth map. The `surfaceTooth` knob in `LiveMaterialLayerParams` becomes a **multiplier** on the sampled value.

**A — Weave / Anisotropy**  
Directional information for canvas weave — which way the threads run. Currently `live-material-stroke.ts` has hardcoded `(x % 11 === 0 ? 0.55 : 0) + (y % 9 === 0 ? 0.45 : 0)` for thread lines. Moving this to the A channel lets a registered texture define thread spacing and direction explicitly. For watercolor, the A channel could carry paper-fiber direction for anisotropic bleed (Phase 4+). For now it's a **reserved channel** — live materials read it, watercolor ignores it.

### 2.2 Channel Aliasing for Backward Compatibility

Existing paper textures (the four demo presets, any host-registered RGBA) pack height identically into all four channels. This means:
- R reads as height ✓
- G reads as height too (not absorbency) → absorbency defaults to the layer's scalar `absorbency` when the surface hasn't encoded it
- B reads as height → tooth defaults to a function of height (rougher = more tooth)
- A reads as height → weave defaults to isotropic

The **migration rule**: A surface that sets channel G differently from R is opting into per-pixel absorbency. A surface that doesn't (all four channels identical) inherits the per-layer scalar. Same for B→tooth and A→weave.

This is detected at register time by checking whether the four channels are identical. If they are, the surface is a "legacy height-map" and each family falls back to scalar defaults for non-height channels.

```typescript
type SurfaceChannelEncoding = 'legacy-height' | 'full-physical'
```

---

## 3. Registry Design

### 3.1 Core Types — `packages/core/src/types/surface.ts`

New file, cross-referenced by all material families.

```typescript
/**
 * Unique identifier for a registered surface/substrate texture.
 * The sentinel SURFACE_ID_NONE disables surface sampling entirely.
 */
export type SurfaceId = string

export const SURFACE_ID_NONE = 'none' as const

/**
 * The four RGBA channels a surface texture can carry.
 * Not every surface encodes all four — legacy height-maps repeat R in all channels.
 */
export type SurfaceChannel = 'height' | 'absorbency' | 'tooth' | 'weave'

/**
 * Describes how a material family reads from the surface texture.
 * Created by each family's `resolveXxxParams` and passed to the renderer
 * so the shader knows which channels to sample and how to combine them
 * with per-layer scalar overrides.
 */
export type SurfaceReadMask = {
  /** Which channels this family actually samples from the texture. */
  readonly channels: ReadonlySet<SurfaceChannel>
  /**
   * For each sampled channel, the scalar multiplier/fallback applied
   * when the surface texture doesn't encode that channel (legacy height-map)
   * OR when the family's layer params supply an override.
   */
  readonly fallbacks: Partial<Record<SurfaceChannel, number>>
}

/**
 * Layer-scope surface parameters — shared by all material families.
 * Every `MaterialFamily` layer stores this in its `materialParams`.
 */
export type SurfaceLayerParams = {
  /** The registered surface id. 'none' = no surface sampling. */
  readonly surfaceId: SurfaceId
  /**
   * Document-coordinate scale of the surface texture.
   * 1.0 = one texture tile covers the same physical span as the texture's
   * native pixel dimensions. Larger = finer grain (texture repeats more).
   */
  readonly surfaceScale: number
  /** Global surface rotation in radians (future: for canvas weave alignment). */
  readonly surfaceRotation: number
}
```

### 3.2 Surface Source Types

Extend existing `BrushTextureSource` or define a parallel type. Opinion: **extend** so the same upload machinery works, but add a discriminant for procedural sources.

```typescript
/**
 * A surface texture can be registered from RGBA pixel data OR
 * from a procedural generator function (registered by the engine/host).
 */
export type SurfaceSource =
  | { readonly kind: 'rgba'; readonly width: number; readonly height: number; readonly pixels: Uint8Array }
  | { readonly kind: 'image-bitmap'; readonly bitmap: ImageBitmap }
  | { readonly kind: 'image-data'; readonly data: ImageData }
  | { readonly kind: 'procedural'; readonly generator: SurfaceProceduralGenerator }

/**
 * Procedural surface generator. Returns a flat Float32Array of RGBA
 * values (4 × width × height) that the registry converts to a GPU texture.
 * `seed` is supplied by the registry so generators are deterministic
 * per registration call.
 */
export type SurfaceProceduralGenerator = (
  width: number,
  height: number,
  seed: number,
) => Float32Array
```

### 3.3 Registry — Engine Side

New class or a generalization of the engine's `paperTextures: ReadonlySet<string>` tracking.

```typescript
// packages/core/src/surface/surface-registry.ts

export type SurfaceRegistration = {
  readonly id: SurfaceId
  readonly encoding: SurfaceChannelEncoding
  /** Whether this was registered as procedural (vs. RGBA/image). */
  readonly procedural: boolean
  readonly width: number
  readonly height: number
}

export class SurfaceRegistry {
  private readonly surfaces = new Map<SurfaceId, SurfaceRegistration>()

  /** Track which surfaceIds exist (for the stroke gate). */
  readonly ids: ReadonlySet<SurfaceId>

  register(
    id: SurfaceId,
    source: SurfaceSource,
    /** Override encoding detection (default: auto-detect). */
    encoding?: SurfaceChannelEncoding,
  ): SurfaceRegistration { ... }

  release(id: SurfaceId): void { ... }

  get(id: SurfaceId): SurfaceRegistration | null { ... }

  /** Detect whether all four channels are identical. */
  private detectEncoding(pixels: Float32Array, w: number, h: number): SurfaceChannelEncoding { ... }
}
```

The engine exposes methods mirroring `registerPaperTexture` / `releasePaperTexture` but generalized:

```typescript
// On DrawingEngine interface
registerSurface(id: SurfaceId, source: SurfaceSource): EngineResult<void>
releaseSurface(id: SurfaceId): EngineResult<void>
getSurfaceInfo(id: SurfaceId): SurfaceRegistration | null
```

Backward compat: `registerPaperTexture(paperId, source)` becomes a thin wrapper around `registerSurface(paperId, { kind: 'rgba', ... })`.

### 3.4 Registry — Renderer Side

Generalize `PaperTextureStore` → `SurfaceTextureStore`.

```typescript
// packages/renderer-webgl/src/surfaces/surface-textures.ts

export type SurfaceTextureStats = {
  readonly count: number
  readonly totalBytes: number
}

export class SurfaceTextureStore {
  private readonly textures = new Map<SurfaceId, Texture2D>()
  private readonly encodings = new Map<SurfaceId, SurfaceChannelEncoding>()

  constructor(private readonly gl: WebGL2RenderingContext) {}

  register(id: SurfaceId, source: SurfaceSource): void { ... }
  release(id: SurfaceId): void { ... }
  get(id: SurfaceId): Texture2D | null { ... }
  getEncoding(id: SurfaceId): SurfaceChannelEncoding { ... }
  disposeAll(): void { ... }

  private upload(source: SurfaceSource): Texture2D { ... }
  private generateProcedural(generator: SurfaceProceduralGenerator): Texture2D { ... }
}
```

---

## 4. Family-Specific Surface Reading

### 4.1 How Families Declare Surface Needs

Each material family defines a `SurfaceReadMask` that describes its relationship to the surface. This is returned from the family's param resolver alongside the resolved params.

```typescript
// Watercolor reads height + absorbency from surface
export function watercolorSurfaceReadMask(): SurfaceReadMask {
  return {
    channels: new Set(['height', 'absorbency']),
    fallbacks: {
      height: 0.5,      // default flat height
      absorbency: 0.5,  // default absorbency (matches WATERCOLOR_DEFAULTS.absorbency)
    },
  }
}

// Acrylic/oil read tooth + height + weave
export function liveMaterialSurfaceReadMask(family: LiveMaterialFamily): SurfaceReadMask {
  return {
    channels: new Set(['tooth', 'height', 'weave']),
    fallbacks: {
      tooth: family === 'oil' ? 0.36 : 0.5,  // matches current defaults
      height: 0.5,
      weave: 0.5,
    },
  }
}
```

The renderer uses the `SurfaceReadMask` to decide which texture channels to bind and how to configure the shader uniforms. This is the mechanism that keeps the same GPU texture serving different families differently.

### 4.2 Layer Params Schema

Each material family's layer params type **includes** `SurfaceLayerParams` (via intersection or embedding). For backward compatibility:

**Watercolor:** `WatercolorLayerParams` keeps its existing fields (`paperId`, `paperScale`, etc.) but they become **aliases** for the unified surface fields during resolution. Internally, `resolveWatercolorParams` maps:

| Old field              | New unified field    |
|------------------------|----------------------|
| `paperId`              | `surfaceId`          |
| `paperScale`           | `surfaceScale`       |
| *(new)*                | `surfaceRotation`    |
| `absorbency`           | (scalar fallback for G channel) |
| `paperGrainStrength`   | (scalar multiplier on R channel) |
| `paperTooth`           | (scalar multiplier on R channel for capillary) |
| `granulation`          | (scalar multiplier on R channel for K-M settling) |

The old `paperId` field reads from `SurfaceRegistry`. If `paperId` is set and `surfaceId` is not, `surfaceId` = `paperId`. If both are set, `surfaceId` wins. This gives a **one-release migration path**: hosts can change nothing and everything works.

**Acrylic/Oil:** `LiveMaterialLayerParams` gains a `surfaceId` field. The existing `surfaceTooth` scalar becomes a multiplier on the sampled tooth channel. The existing `surfaceState` string (currently `'wet'`/`'dry'`) stays as-is — it's a runtime state, not a substrate property.

```typescript
// Updated LiveMaterialLayerParams
export type LiveMaterialLayerParams = {
  // ... existing fields ...
  readonly surfaceTooth: number     // multiplier on sampled tooth
  readonly surfaceId: string        // from SurfaceRegistry
  readonly surfaceScale: number     // document-coordinate scale
  readonly surfaceRotation: number
  // ... existing fields ...
}
```

### 4.3 Shader Sampling Pattern

The renderer binds the surface texture as a `sampler2D` uniform (or separate samplers per channel via swizzle). The shader samples in **document coordinates** (`gl_FragCoord` in document-space rendertargets, or passed varyings from vertex positions).

**Watercolor wet-deposit shader** (current approach, extended):

```glsl
// Fragment shader excerpt
uniform sampler2D u_surfaceTexture;
uniform vec4      u_surfaceScaleRot; // (scaleX, scaleY, cosRot, sinRot)
uniform float     u_paperGrainStrength;
uniform float     u_paperTooth;
uniform float     u_absorbencyFallback; // scalar when surface lacks G channel

void sampleSurface(vec2 docCoord, out float height, out float absorbency) {
  vec2 uv = docCoord * u_surfaceScaleRot.xy;
  // Apply rotation
  vec2 rotUV = vec2(
    uv.x * u_surfaceScaleRot.z - uv.y * u_surfaceScaleRot.w,
    uv.x * u_surfaceScaleRot.w + uv.y * u_surfaceScaleRot.z
  );
  vec4 s = texture(u_surfaceTexture, rotUV);
  
  // R = height, G = absorbency (or fallback)
  height = s.r;
  absorbency = s.g;  
  
  // If the surface is a legacy height-map (all channels identical),
  // the host sets u_legacyEncoding = 1 and absorbency = u_absorbencyFallback
  // instead of s.g. This is a uniform flag set per layer.
}
```

**Acrylic/Oil CPU stroke path** (current `surfaceToothAt` replacement):

```typescript
// In live-material-stroke.ts — sampling from a GPU-readback or cached tile
// For now, the surface is sampled per-pixel via the MaterialTile or
// via a Float32Array cache that the renderer provides.

// The procedural fallback when no surfaceId is set:
function surfaceToothAt(x: number, y: number): number {
  // ... current sin/cos/thread/fleck implementation ...
}

// When a surface IS registered:
function surfaceToothSampled(
  x: number, y: number,
  surfaceTexture: Float32Array, // GPU-readback or mipmap cache
  width: number, height: number,
  scale: number,
): { tooth: number; height: number; weave: number } {
  const sx = ((x * scale) % width + width) % width
  const sy = ((y * scale) % height + height) % height
  const idx = (Math.floor(sy) * width + Math.floor(sx)) * 4
  return {
    tooth: surfaceTexture[idx + 2] / 255,  // B channel
    height: surfaceTexture[idx] / 255,      // R channel
    weave: surfaceTexture[idx + 3] / 255,   // A channel
  }
}
```

**Future:** The live-material CPU path can be GPU-ified using compute shaders or by sampling a cached texture via WebGL readback. For now, the renderer provides a `Float32Array` tile cache (one tile-sized region at a time) that the CPU stroke code samples inline — exactly the same pattern as the current `readBasePixel` tile walk.

---

## 5. Procedural Surfaces

### 5.1 Registration

Procedural surfaces are generators registered like RGBA textures. The registry calls the generator with a standard tile size (256×256) and a seed, uploads the resulting Float32Array as an RGBA8 texture, and stores the generator reference for potential re-generation on context loss.

```typescript
// Example: procedural canvas weave
export const buildCanvasWeave = (width: number, height: number, seed: number): Float32Array => {
  const rng = makeRng(seed)
  const out = new Float32Array(width * height * 4)
  const threadSpacingX = 11 + (rng() * 3) | 0
  const threadSpacingY = 9 + (rng() * 3) | 0
  
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4
      // R = height: sine-wave thread bumps
      const weaveH = Math.sin(x * 0.42) * 0.32 + Math.cos(y * 0.38) * 0.28
      // G = absorbency: threads less absorbent than gaps
      const isThread = (x % threadSpacingX < 2) || (y % threadSpacingY < 2)
      // B = tooth: threads have more friction
      // A = weave: directionality
      out[idx]     = clamp01(0.5 + weaveH)           // height
      out[idx + 1] = isThread ? 0.25 : 0.65          // absorbency
      out[idx + 2] = isThread ? 0.7 : 0.3            // tooth
      out[idx + 3] = (x % threadSpacingX < 2) ? 1.0 : (y % threadSpacingY < 2) ? 0.0 : 0.5  // weave dir
    }
  }
  return out
}
```

### 5.2 Default Procedural Surfaces

The engine ships these built-in procedural surfaces:

| Surface ID             | Description                                  | Analogous paperId     |
|------------------------|----------------------------------------------|-----------------------|
| `cold-press-140`       | Medium tooth watercolor paper (current)       | `cold-press-140`      |
| `hot-press-140`        | Smooth watercolor paper                      | `hot-press-140`       |
| `rough-300`            | Rough watercolor paper                       | `rough-300`           |
| `synthetic-smooth`     | Flat control surface                         | `synthetic-smooth`    |
| `canvas-medium`        | Medium-weave canvas (acrylic/oil default)     | —                     |
| `canvas-fine`          | Fine-weave canvas for detail work            | —                     |
| `canvas-rough`         | Coarse-weave canvas for impasto              | —                     |
| `board-smooth`         | Smooth illustration board                    | —                     |
| `board-textured`       | Textured board with tooth                    | —                     |
| `generic-surface`      | Multi-purpose fallback (all channels = 0.5)  | —                     |

The demo's `DEFAULT_PAPER_ASSETS` array becomes a **`DEFAULT_SURFACE_ASSETS`** array in a new file `packages/core/src/surface/default-surfaces.ts`, and the old `apps/demo/src/brushes/paper-textures.ts` re-exports from there.

---

## 6. Backward Compatibility — Watercolor Paper → Surface

### 6.1 Mapping Table

| Old (WatercolorLayerParams)     | New (SurfaceLayerParams + watercolor-specific)              | Migration            |
|----------------------------------|-------------------------------------------------------------|----------------------|
| `paperId: string`                | `surfaceId: string`                                         | Alias: paperId → surfaceId in resolver |
| `paperScale: number`             | `surfaceScale: number`                                      | Alias: paperScale → surfaceScale |
| *(missing)*                      | `surfaceRotation: number`                                   | New field, defaults 0 |
| `paperGrainStrength: number`     | `paperGrainStrength: number` (multiplier on R channel)     | Unchanged name, now applied as multiplier |
| `paperTooth: number`             | `paperTooth: number` (multiplier on R channel capillary)   | Unchanged name |
| `granulation: number`            | `granulation: number` (multiplier on R channel settling)   | Unchanged name |
| `absorbency: number`             | (scalar fallback for G channel)                             | Unchanged behavior |
| `WATERCOLOR_PAPER_NONE`          | `SURFACE_ID_NONE`                                           | Both work; `WATERCOLOR_PAPER_NONE = SURFACE_ID_NONE` |

### 6.2 Resolver Changes

`resolveWatercolorParams` gains surface-aware resolution:

```typescript
export const resolveWatercolorParams = (
  brushParams: WatercolorParams | undefined,
  layerParams: WatercolorLayerParams | undefined,
  surfaceRegistry?: SurfaceRegistry, // new optional param
): ResolvedWatercolorParams => {
  // ... existing merge logic ...

  // Surface resolution
  const paperId = pickString(l, 'paperId') ?? ''
  const surfaceId = pickString(l, 'surfaceId') ?? paperId || SURFACE_ID_NONE

  // If the host set both, surfaceId wins (preferred new field).
  // If only paperId is set, it maps directly to surfaceId.
  
  // When the surface is registered, detect encoding and set fallbacks
  const registration = surfaceRegistry?.get(surfaceId)

  return {
    // ... existing fields ...
    surfaceId,
    surfaceScale: pickNumber(l, 'surfaceScale') ?? pickNumber(l, 'paperScale') ?? 1.0,
    surfaceRotation: pickNumber(l, 'surfaceRotation') ?? 0,
    // Keep existing field names for watercolor-specific multipliers:
    paperGrainStrength: ...,
    paperTooth: ...,
    granulation: ...,
    absorbency: ...,
  } as ResolvedWatercolorParams
}
```

### 6.3 Renderer Changes

`PaperTextureStore` is replaced by `SurfaceTextureStore`. The renderer's `registerPaperTexture` method becomes a wrapper:

```typescript
// In renderer.ts
registerPaperTexture(paperId: string, source: BrushTextureSource) {
  // Forward to the new surface registry
  this.registerSurface(paperId, { kind: source.kind as ..., ... })
}

registerSurface(id: SurfaceId, source: SurfaceSource) {
  if (!surfaceTextures) throw new Error('WebGL renderer not initialized')
  surfaceTextures.register(id, source)
}
```

The `DrawingRenderer` interface adds:

```typescript
registerSurface?(id: SurfaceId, source: SurfaceSource): void
releaseSurface?(id: SurfaceId): void
```

And the existing `registerPaperTexture` / `releasePaperTexture` are deprecated but kept for one release.

### 6.4 Capability Flag

`supportsWatercolorPaperTexture` is extended/renamed to `supportsSurfaceTextures`. The engine gate checks this for any family that needs surface sampling:

```typescript
// In RendererCapabilities
readonly supportsSurfaceTextures?: boolean
```

The old `supportsWatercolorPaperTexture` flag is kept as an alias for one release (`get supportsWatercolorPaperTexture() { return this.supportsSurfaceTextures }`).

---

## 7. Layer-Scope Invariant — Concrete Enforcement

The surface is **layer-scope**, meaning:
- It is set on the layer in `materialParams`
- It does NOT change during a stroke
- It is NOT part of the brush definition
- Changing the surface between strokes requires changing the layer params (undoable as a layer property edit)

**Enforcement in the stroke gate** (`stroke-ops.ts`):

```typescript
const resolveSurfaceForStroke = (
  ctx: StrokeOpsContext,
  layerParams: Record<string, unknown>,
): { surfaceId: string; surfaceScale: number; surfaceRotation: number } => {
  const surfaceId = (typeof layerParams.surfaceId === 'string' && layerParams.surfaceId.length > 0)
    ? layerParams.surfaceId
    : (typeof layerParams.paperId === 'string' && layerParams.paperId.length > 0)
      ? layerParams.paperId
      : SURFACE_ID_NONE

  return {
    surfaceId,
    surfaceScale: (typeof layerParams.surfaceScale === 'number') ? layerParams.surfaceScale
      : (typeof layerParams.paperScale === 'number') ? layerParams.paperScale
      : 1.0,
    surfaceRotation: (typeof layerParams.surfaceRotation === 'number') ? layerParams.surfaceRotation : 0,
  }
}
```

The wet-stroke gate already rejects strokes where the renderer doesn't support paper texture. That gate widens to check `supportsSurfaceTextures` when the resolved `surfaceId !== SURFACE_ID_NONE` **and** the family is watercolor or live-material with non-zero surface interaction.

---

## 8. Parameter Switch Detection

The renderer currently uses `WET_PARAM_SWITCH_KEYS` to detect when watercolor params change mid-layer (triggering a bake + restart). Surface params join this list:

```typescript
export const SURFACE_PARAM_SWITCH_KEYS: readonly string[] = [
  'surfaceId', 'surfaceScale', 'surfaceRotation',
]

// In renderer.ts detection:
const needsBake = WET_PARAM_SWITCH_KEYS.some(k => prev[k] !== next[k])
  || SURFACE_PARAM_SWITCH_KEYS.some(k => prev[k] !== next[k])
```

---

## 9. Procedural Surface Registration Flow

```mermaid
sequenceDiagram
    participant Host as Host App
    participant Engine as DrawingEngine
    participant Registry as SurfaceRegistry
    participant Renderer as WebGLRenderer

    Host->>Engine: registerSurface('canvas-medium', { kind: 'procedural', generator: buildCanvasWeave })
    Engine->>Registry: register('canvas-medium', source)
    Registry->>Registry: generator(width=256, height=256, seed)
    Note over Registry: Produces Float32Array[256*256*4]
    Registry->>Registry: detectEncoding(pixels)
    Note over Registry: height, absorbency, tooth, weave all different → 'full-physical'
    Engine->>Renderer: registerSurface('canvas-medium', { kind: 'rgba', pixels, width, height })
    Renderer->>SurfaceTextureStore: gl.createTexture(...), gl.texImage2D(...)
    Renderer-->>Engine: ok
    Engine-->>Host: EngineResult<void>

    Host->>Engine: Layer params: { surfaceId: 'canvas-medium', surfaceScale: 1.5 }
    Host->>Engine: beginStroke(brush, layer)
    Engine->>Engine: resolveSurfaceForStroke(ctx, layerParams)
    Engine->>Engine: check Renderer.supportsSurfaceTextures
    Engine->>Renderer: beginWetLayer(layerId, resolvedParams)
    Renderer->>SurfaceTextureStore: get('canvas-medium')
    Renderer->>Renderer: bind texture, set u_surfaceScaleRot, u_legacyEncoding=0
    Renderer-->>Engine: ok
    Engine-->>Host: stroke active
```

---

## 10. Testing Strategy

### 10.1 Existing Tests Must Pass

The entire `watercolor-paper-texture.test.ts` suite must pass without modification. The migration guarantees:
- `registerPaperTexture('cold-press-140', source)` → `registerSurface('cold-press-140', { kind: 'rgba', ... })` transparently
- `WATERCOLOR_PAPER_NONE` → `SURFACE_ID_NONE` (same constant)
- `paperId` still works as an alias in layer params
- All existing procedural generators produce identical height-maps (same seeds, same algorithms)

### 10.2 New Tests

1. **Surface registry round-trip**: Register RGBA surface → get encoding → confirm legacy vs full-physical detection
2. **Channel read mask per family**: Watercolor reads height+absorbency, live reads tooth+height+weave → verify the masks
3. **Procedural surface registration**: Register `buildCanvasWeave` → confirm 256×256 RGBA8 output matches expected channel distribution
4. **Backward compat paperId → surfaceId alias**: Set `paperId` only → resolver produces correct `surfaceId` → same behavior
5. **Surface layer param switch detection**: Change `surfaceId` mid-layer → renderer detects switch → bakes + restarts
6. **Scalar fallback with legacy encoding**: Register legacy height-map (all channels equal) → watercolor reads absorbency from fallback → live reads tooth from fallback → correct values
7. **Live material surface sampling** (integration): Create acrylic layer with `surfaceId: 'canvas-medium'` → stroke reads tooth/weave from surface → confirm `surfaceToothAt` is NOT called when surface is registered

---

## 11. Migration Path — Code Changes by Package

### 11.1 `packages/core/src/types/surface.ts` (NEW)
- `SurfaceId`, `SURFACE_ID_NONE`, `SurfaceChannel`, `SurfaceReadMask`, `SurfaceLayerParams`, `SurfaceSource`, `SurfaceProceduralGenerator`, `SurfaceChannelEncoding`, `SurfaceRegistration`

### 11.2 `packages/core/src/surface/surface-registry.ts` (NEW)
- `SurfaceRegistry` class

### 11.3 `packages/core/src/surface/default-surfaces.ts` (NEW)
- Move `buildColdPress140Paper`, `buildHotPress140Paper`, `buildRough300Paper`, `buildSyntheticSmoothPaper` from demo to core
- Add `buildCanvasWeave`, `buildCanvasFine`, `buildCanvasRough`, `buildBoardSmooth`, `buildBoardTextured`
- Export `DEFAULT_SURFACE_ASSETS` array

### 11.4 `packages/core/src/types/wet-sim.ts` (MODIFY)
- `WatercolorLayerParams`: add `surfaceId?: string`, `surfaceScale?: number`, `surfaceRotation?: number` as optional fields
- `ResolvedWatercolorParams`: add `surfaceId`, `surfaceScale`, `surfaceRotation` (required)
- `WATERCOLOR_PAPER_NONE` becomes `SURFACE_ID_NONE` with a re-export alias
- Keep `paperId`, `paperScale` as deprecated aliases

### 11.5 `packages/core/src/materials/watercolor-params.ts` (MODIFY)
- `resolveWatercolorParams`: accept optional `SurfaceRegistry`, resolve surfaceId from paperId fallback, detect encoding for fallback channels

### 11.6 `packages/core/src/materials/live-material-params.ts` (MODIFY)
- Add `surfaceId`, `surfaceScale`, `surfaceRotation` to `LiveMaterialLayerParams`
- Update `resolveLiveMaterialParams` to surface-resolve

### 11.7 `packages/core/src/materials/live-material-stroke.ts` (MODIFY)
- Replace `surfaceToothAt()` with surface-sampled version when `runtime.params.surfaceId !== SURFACE_ID_NONE`
- Keep `surfaceToothAt()` as procedural fallback

### 11.8 `packages/core/src/types/renderer.ts` (MODIFY)
- Add `registerSurface?(id: SurfaceId, source: SurfaceSource): void` and `releaseSurface?(id: SurfaceId): void`
- Deprecate `registerPaperTexture` / `releasePaperTexture` with doc comments pointing to new methods
- Add `supportsSurfaceTextures` capability, alias old flag

### 11.9 `packages/core/src/types/engine.ts` (MODIFY)
- Add `registerSurface(id: SurfaceId, source: SurfaceSource): EngineResult<void>`
- Add `releaseSurface(id: SurfaceId): EngineResult<void>`
- Add `getSurfaceInfo(id: SurfaceId): SurfaceRegistration | null`
- Deprecate `registerPaperTexture` / `releasePaperTexture`

### 11.10 `packages/renderer-webgl/src/surfaces/paper-textures.ts` (MODIFY → REPLACE)
- Rename file to `surface-textures.ts`
- Rename class `PaperTextureStore` → `SurfaceTextureStore`
- Add procedural generator support, channel encoding detection, rotation uniform prep

### 11.11 `packages/renderer-webgl/src/renderer.ts` (MODIFY)
- Replace `PaperTextureStore` import with `SurfaceTextureStore`
- Add `registerSurface` / `releaseSurface` methods
- `registerPaperTexture` becomes a wrapper calling `registerSurface`
- Surface sampling in `depositWetSplat` reads all 4 channels, passes read-mask to shader

### 11.12 `apps/demo/src/brushes/paper-textures.ts` (MODIFY)
- Re-export from `@drawtopia/engine-core` default surfaces
- Keep old export names for backward compat in demo

### 11.13 `packages/core/src/engine/operations/stroke-ops.ts` (MODIFY)
- `StrokeOpsContext.paperTextures` → generalizes to `surfaceIds: ReadonlySet<string>` (or use `SurfaceRegistry`)
- Stroke gate widens to check `supportsSurfaceTextures` for live materials too

---

## 12. Open Questions & Future Work

1. **GPU readback for live materials**: The CPU stroke path (`live-material-stroke.ts`) currently evaluates `surfaceToothAt()` procedurally. For GPU-sampled surfaces, we need either:
   - A pre-uploaded tile cache that the CPU reads
   - A compute-shader path that avoids CPU readback entirely
   - Recommendation: start with renderer-provided Float32Array cache (simplest), add compute in Phase 5

2. **Surface rotation**: Canvas weave often has a bias direction. The `surfaceRotation` field rotates UV coordinates before sampling. This is straightforward in shaders but requires CPU-side rotation in the tile-cache approach for live materials. Start with rotation=0, add later.

3. **Multi-resolution surfaces**: Some substrates (e.g. rough watercolor paper) have different character at different zoom levels. A future enhancement could support mipmapped surface textures or multiple LOD generators.

4. **Surface layering**: A primer layer on canvas is a different surface from the raw canvas. Should surfaces be composable (primer over weave)? Not in this phase — keep one surface per layer.

5. **Document export/import**: Surfaces referenced by layer params need to round-trip through the document format. Procedural surfaces can be re-generated by id; registered RGBA surfaces need asset serialization. Add in Phase 4.

---

## 13. Summary of Opinionated Decisions

1. **RGBA channels map to physical properties** (R=height, G=absorbency, B=tooth, A=weave), not to material-specific slots. This makes the same texture usable across families.

2. **Legacy height-maps are auto-detected** at register time by comparing channels. No migration burden on existing hosts.

3. **Procedural generators are first-class citizens**, registered alongside RGBA textures, not special-cased in the renderer.

4. **Each family declares a `SurfaceReadMask`** that says which channels it reads. The renderer uses this to configure shaders. The same GPU texture serves different families differently.

5. **`surfaceId` replaces `paperId`** with a one-release alias. Hosts can change nothing and everything works.

6. **The surface is strictly layer-scope** — never brush-scope. Enforced by the resolver and the stroke gate.

7. **The renderer owns the GPU texture**; the engine owns the registration metadata. Separation matches the existing `BrushTextureStore` / `PaperTextureStore` pattern.

8. **Rotational UV mapping** is in the API from day one (field exists, defaults to 0) so canvas-weave direction doesn't require a future breaking change.
