# PR 108 — Substrate Foundation

## Status: Spec (pre-implementation)

---

## 0. Executive Summary

PR 107 established the surface REGISTRY (SurfaceRegistry, SurfaceSource, SurfaceChannelEncoding, SurfaceLayerParams) and the engine/renderer surface API stubs. What it did NOT deliver:

- No substrate presets with believable visual appearance
- No multi-scale / anti-tiling procedural generation
- No separation between visual appearance (what the blank document looks like) and interaction data (height/absorbency/tooth/weave channels)
- No document-background rendering of the blank substrate
- Procedural generators are 2-level fbm2 value noise at 256x256 — visibly tiled, pixelated, fake-looking

This PR builds the substrate FOUNDATION: a reusable substrate model with 7 presets, multi-scale deterministic procedural generation, separate visual + interaction channels, document-stable sampling, and beautiful blank-substrate rendering.

---

## 1. What PR 107 Provides (Build On This)

| PR 107 Artifact | How PR 108 Uses It |
|---|---|
| `SurfaceRegistry` class (register/release/get/has/list) | Substrate presets register into this same registry. No new registry class needed for registration — add a `SubstratePresetManager` wrapper. |
| `SurfaceSource` type (procedural/rgba/image-bitmap/image-data) | Substrate generators produce `kind: 'procedural'` sources. Asset-based substrates use `kind: 'rgba'`. No type changes needed. |
| `SurfaceChannelEncoding` ('legacy-height' / 'full-physical') | New generators always produce `full-physical`. Legacy presets continue to auto-detect as `legacy-height`. |
| `SurfaceLayerParams` (surfaceId, surfaceScale, surfaceStrength, surfaceRotation) | Substrate params feed into these fields. No type changes needed. |
| `engine.registerSurface` / `releaseSurface` / `getSurfaceInfo` | Substrate presets are registered as regular surfaces. New `engine.setDocumentSubstrate()` references a registered surfaceId. |
| `renderer.registerSurfaceTexture` / `releaseSurfaceTexture` | Renderer uploads substrate RGBA to GPU. Same path. |
| `PaperTextureStore` (WebGL renderer) | Rename/extend to `SurfaceTextureStore` for unified handling. |
| `sampleProceduralTextureAlpha` in brush-coverage-assets.ts | NOT modified — this is BRUSH coverage modulation, not substrate generation. The new substrate generators are separate. |
| `WatercolorLayerParams.paperId` | Backward compat: `paperId` resolves to `surfaceId` under the hood. Sentinels (`'none'`) stay the same. |
| MockRenderer (registerPaperTexture, paper registrations) | Extend with `registerSurfaceTexture` tracking for substrate test assertions. |
| `ResolvedWatercolorParams.surfaceId`/`surfaceScale`/`surfaceStrength`/`surfaceRotation` | Already present. No type changes needed — just ensure the resolver maps them from layer params. |

**Design rule**: Do NOT change any PR 107 type signatures. Add new types in new files. Extend existing classes (SurfaceRegistry, MockRenderer) only with additive methods that don't change existing behavior.

---

## 2. Root-Cause Analysis: What Makes Paper Look Pixelated/Fake

### 2.1 Low-resolution tile with REPEAT wrap
Current `SURFACE_PROCEDURAL_TILE = 256`. At normal zoom (~1 document pixel = 1 screen pixel), a 256-pixel tile wraps every 256 document pixels. On a 1920px-wide document that's 7.5 visible repeats. The human visual system detects periodicity at >2 repeats.

**Fix**: Generate at `max(1024, max(documentAxis))` — or use a high-res tile (1024+) that covers typical viewport spans without visible repetition. For very large documents, fall back to tile-but with octave domain scrambling.

### 2.2 Single-scale noise with no micro-detail
`fbm2()` stacks 2 value-noise octaves → smooth blobby features at a single dominant scale. Real paper has structure at every scale: macroscopic grain, microscopic fiber interleaving, sub-micron surface roughness.

**Fix**: Multi-resolution noise (≥4 octaves) with frequency doubling per octave. Add Gabor-noise-like fiber elements for the visual channel.

### 2.3 No visual-versus-interaction separation
The same noise is packed into all 4 RGBA channels (or just R repeated across all 4). Visual appearance needs tonal variation + fiber detail + subtle non-uniform lighting. Interaction data needs height (for tooth/catch), absorbency (for water), tooth (for friction), weave (for direction). These are fundamentally different signals.

**Fix**: Generate 4 independent channel maps. Visual rendering uses only the R channel (height) as a luminance bump + base color. Brush interaction uses all 4 channels independently.

### 2.4 No anti-tiling techniques
Simple REPEAT + 2-octave fbm produces visible seam lines when the noise lattice aligns with the tile boundary. Domain rotation per octave + lattice jitter prevent this.

**Fix**: Each octave gets a unique rotation (angle from a preset-specific permutation table). Lattice coordinates get a hash-based jitter per cell.

### 2.5 No base color / tone
"Blank paper" in the current system is transparent (no background rendering). The substrate has no visual presence until a stroke is drawn.

**Fix**: Render the substrate as a document background quad with a base color (per preset, e.g., warm off-white for sketchbook, bright white for hot press, slight cream for cold press) modulated by the height channel as a subtle luminance bump.

### 2.6 "Grey noise overlay" look
Value noise centered on 0.5 with ±0.3 range, when directly visualized as luminance, looks like static TV noise — exactly the telltale "grey noise overlay" users hate.

**Fix**: 
- Use fiber-oriented noise (anisotropic, elongated features) for visual channel — reads as "paper fiber," not "noise"
- Apply smooth nonlinear contrast curves that preserve valleys (dark fibers) and compress peaks (bright fibers) into natural-looking tonal variation
- Layer multiple feature scales so no single scale dominates

---

## 3. Substrate Model Design

### 3.1 Two-Track Architecture

```
SubstratePreset
├── visual track ───→ baseColor (RGB) + heightBump (R channel × strength)
│                      renders as document background
│
└── interaction track ──→ RGBA texture
    ├── R = height (tooth peaks/valleys for crayon catch, pencil skip)
    ├── G = absorbency (water uptake speed)
    ├── B = roughness/friction (chalk grab, marker drag)
    └── A = weave direction anisotropy (canvas thread direction)
```

The RGBA texture is a SINGLE Float32Array generated by the procedural generator. The visual track samples the R channel (height) + applies the base color. The interaction track provides all 4 channels to brush/material code.

### 3.2 SubstrateParameters

```typescript
// The 4-channel procedural generator produces these independently:
type SubstrateChannelConfig = {
  readonly octaves: number          // 3-6
  readonly frequencyBase: number    // 1.0-8.0
  readonly persistence: number      // 0.4-0.7
  readonly lacunarity: number       // 1.8-2.3
  readonly domainRotation: number   // radians per octave
  readonly contrast: number         // 0.0-1.0 (smoothstep contrast)
  readonly offset: number           // bias (-0.5 to 0.5)
}

type SubstrateVisualParams = {
  readonly baseColor: [number, number, number]   // RGB 0-1
  readonly heightStrength: number                // 0.0-1.0
  readonly fiberScale: number                    // 1.0-10.0
  readonly fiberDirection: number | null         // null = isotropic, else radians
  readonly fiberStrength: number                 // 0.0-1.0
  readonly warmth: number                        // 0.0-1.0 (color temperature shift)
}

type SubstrateDefinition = {
  readonly id: string                            // e.g. 'substrate-smooth-drawing'
  readonly name: string                          // e.g. 'Smooth Drawing Paper'
  readonly visual: SubstrateVisualParams
  readonly channel: {
    readonly height: SubstrateChannelConfig
    readonly absorbency: SubstrateChannelConfig
    readonly tooth: SubstrateChannelConfig
    readonly weave: SubstrateChannelConfig
  }
  readonly tileSize: number                      // generation resolution (default 1024)
  readonly legacy: boolean                       // true = all 4 channels identical
}
```

### 3.3 Document-Stable Sampling

The substrate texture is generated once per preset ID + seed at `tileSize` resolution. It is sampled in document coordinates with REPEAT wrap BUT:
- `tileSize` is large enough (1024+) that typical viewports (<2048px) span at most 2 tiles
- Multi-octave domain rotation ensures tile boundaries are not visually detectable
- For very large documents (>4096px), the generator can be called with document dimensions instead of tileSize for a truly seamless single texture

**Rule**: Substrate texture is generated at engine boot or when `setDocumentSubstrate` is called. It is NOT regenerated per frame. The GPU texture is re-uploaded only on document resize or substrate change.

---

## 4. Procedural-vs-Asset Strategy

### 4.1 Hybrid Model

| Aspect | Primary Path | Fallback Path |
|---|---|---|
| Default presets | Procedural (multi-scale, deterministic) | N/A — always procedural |
| User custom substrates | Asset RGBA upload (`kind: 'rgba'`) | Procedural approximation on failure |
| Scanned paper textures | Asset RGBA (host-provided, e.g., 2048×2048) | N/A — exact pixels used |
| Performance tier "low" | Lower octave count (3→2), smaller tile (512→256) | Same as medium |

### 4.2 Anti-Tiling in Procedural Path

Three layered techniques:
1. **Domain rotation per octave**: Each octave applies a unique rotation matrix to UV coordinates. Rotation angles are derived from the preset's hash seed, ensuring determinism.
2. **Lattice jitter**: Cell corner positions are perturbed by a hash-based offset before gradient calculation, breaking lattice alignment.
3. **Amplitude envelope**: A slow-varying (0.1× base frequency) envelope modulates octave amplitudes, preventing the sum from having a uniform statistical profile that the eye detects as "noise."

### 4.3 No Tiny Repeated PNGs

All procedural substrates are generated at `max(1024, min(documentWidth, documentHeight))` resolution. There are NO pre-baked tile PNGs. Asset substrates can be any size the host provides (typically 1024–4096).

---

## 5. Blank Substrate Rendering

### 5.1 Visual Composition

The blank substrate renders as:

```
finalColor = baseColor * (1 + heightStrength * (heightSample - 0.5))
           + fiberDetail * fiberStrength
           + warmthShift * warmth
```

Where:
- `baseColor` is the preset's base RGB (e.g., `[0.96, 0.94, 0.90]` for sketchbook)
- `heightSample` is the R channel of the substrate texture (0-1, sampled in doc coords)
- `fiberDetail` is an additional high-frequency anisotropic noise layer (directional for some presets)
- `warmthShift` adds a subtle color temperature variation

### 5.2 Render Pass

The renderer's `presentScene` draws the substrate BEFORE all layers:

1. Bind substrate texture (or generate on-the-fly from params)
2. Draw full-document quad with substrate shader
3. Layer rendering composites on top (normal blend)

This ensures:
- Empty document shows beautiful paper
- Strokes composite over the substrate naturally
- Export captures substrate as background
- No performance cost on layers (substrate is one quad)

### 5.3 Substrate Shader (WebGL)

New fragment shader `substrate.frag.glsl`:
- Input: substrate RGBA texture (sampled in doc coords), baseColor uniform, heightStrength uniform
- Output: RGB color for the document background
- Uses the R channel as a luminance bump on baseColor
- Applies subtle vignette falloff (optional, per preset)

---

## 6. Future Brush Integration Points

The substrate model is designed to be consumed by future brush/material code WITHOUT changes to the substrate system itself.

### 6.1 Crayon / Colored Pencil / Pastel (Catching on Tooth)

```
// Pseudocode — future brush coverage sampler
for each pixel in stamp footprint:
  surfaceHeight = sampleSubstrate(pixelPos, 'height')
  if surfaceHeight > threshold:
    coverage *= (1 - surfaceHeight)  // pigment skips peaks
  friction = sampleSubstrate(pixelPos, 'tooth')
  coverage *= (1 - friction * toothInfluence)
```

### 6.2 Watercolor (Already Plumbed)

Watercolor already uses `paperGrainStrength`, `paperTooth`, `granulation` knobs. These map to:
- `paperGrainStrength` → scales R channel (height) influence on deposit modulation
- `paperTooth` → scales B channel (tooth/roughness) influence on capillary flow
- `granulation` → uses R channel troughs for pigment settling

### 6.3 Oil / Acrylic (Canvas Interaction)

- Weave (A channel) → directional bristle drag in impasto strokes
- Absorbency (G channel) → how much oil the canvas drinks (drying rate variation)
- Height (R channel) → canvas tooth for paint catching

### 6.4 Marker (Smooth vs Rough)

- Absorbency (G channel) → feathering/bleed on rough paper
- Tooth (B channel) → drag resistance, line width variation

---

## 7. The 7 Presets

### 7.1 Smooth Drawing Paper
- **ID**: `substrate-smooth-drawing`
- **Visual**: Bright white `[0.98, 0.97, 0.95]`, very subtle fiber, nearly flat
- **Height**: Low amplitude, 3 octaves, fine frequency
- **Absorbency**: Moderate (0.4 baseline), low variation
- **Tooth**: Very low (0.1 baseline), minimal variation
- **Weave**: None (isotropic)
- **Character**: Clean, smooth, engineered for fine-line work

### 7.2 Sketchbook Paper
- **ID**: `substrate-sketchbook`
- **Visual**: Warm off-white `[0.96, 0.94, 0.90]`, slight fiber direction, subtle tooth visible
- **Height**: Moderate amplitude, 4 octaves, medium frequency
- **Absorbency**: Moderate (0.5 baseline), medium variation
- **Tooth**: Moderate (0.4 baseline), medium variation
- **Weave**: Slight directional bias (10°)
- **Character**: Creamy, slightly textured, friendly for sketching

### 7.3 Hot Press Watercolor Paper
- **ID**: `substrate-hotpress-watercolor`
- **Visual**: Bright white `[0.97, 0.96, 0.93]`, very fine grain, smooth but not flat
- **Height**: Fine amplitude, 5 octaves, high frequency base
- **Absorbency**: High (0.7 baseline), controlled variation for even washes
- **Tooth**: Low (0.2 baseline), fine
- **Weave**: None
- **Character**: Smooth with subtle texture, takes detail, even water spread

### 7.4 Cold Press Watercolor Paper
- **ID**: `substrate-coldpress-watercolor`
- **Visual**: Warm white `[0.95, 0.93, 0.88]`, visible tooth, organic grain
- **Height**: Strong amplitude, 5 octaves, medium frequency with low-frequency undulation
- **Absorbency**: High (0.75 baseline), significant variation for interesting blooms
- **Tooth**: High (0.6 baseline), strong variation
- **Weave**: None
- **Character**: Classic watercolor paper with visible grain, beautiful pigment granulation

### 7.5 Rough Watercolor Paper
- **ID**: `substrate-rough-watercolor`
- **Visual**: Cream `[0.93, 0.90, 0.85]`, pronounced texture, deep valleys
- **Height**: High amplitude, 6 octaves, low frequency base with high-frequency detail
- **Absorbency**: Very high (0.85 baseline), wide variation
- **Tooth**: Very high (0.8 baseline), wide variation
- **Weave**: None
- **Character**: Heavy texture, dramatic pigment behavior, granulation effects

### 7.6 Fine Canvas / Painted Canvas
- **ID**: `substrate-fine-canvas`
- **Visual**: Warm cream `[0.92, 0.89, 0.84]`, woven thread pattern visible
- **Height**: Moderate amplitude with pronounced weave pattern, 4 octaves
- **Absorbency**: Low (0.3 baseline), minimal variation (sized canvas)
- **Tooth**: Moderate (0.4 baseline), woven
- **Weave**: Strong directional (45° typical), alternating over/under thread structure
- **Character**: Canvas cloth texture for oil/acrylic painting

### 7.7 Illustration Board / Smooth Board
- **ID**: `substrate-illustration-board`
- **Visual**: Bright white `[0.98, 0.97, 0.96]`, very smooth, slight stipple
- **Height**: Minimal amplitude, 3 octaves, fine frequency
- **Absorbency**: Low (0.2 baseline), minimal variation
- **Tooth**: Very low (0.05 baseline)
- **Weave**: None
- **Character**: Hard, smooth, non-absorbent surface for ink/marker/airbrush

---

## 8. Chunk Plan (Sequential Execution)

### Chunk 1: Substrate Type Definitions
**Files**: `packages/core/src/types/substrate.ts`
**Scope**: `SubstrateChannelConfig`, `SubstrateVisualParams`, `SubstrateDefinition`, `SubstratePresetId`, preset ID constants, `SubstratePresetManifest` type
**Tests**: Type correctness, preset ID uniqueness, field validation
**Complexity**: S

### Chunk 2: Substrate Preset Definitions
**Files**: `packages/core/src/surfaces/substrate-presets.ts`
**Scope**: All 7 presets defined as `SubstrateDefinition` objects, exported in a `BUILTIN_SUBSTRATE_PRESETS` array. Each preset has full visual + channel params.
**Tests**: Each preset has valid params (range checks, required fields present)
**Complexity**: S

### Chunk 3: Multi-Scale Noise Utilities
**Files**: `packages/core/src/surfaces/substrate-noise.ts`
**Scope**: Refactored noise functions extracted from brush-coverage-assets.ts + new additions: `multiOctaveNoise()` (4-6 octaves, domain rotation), `gaborFiberNoise()` (directional elongated features), `latticeJitteredNoise()`, `wrap01`, `smoothstep`, `fade5`, `hash2i`/`hash01`. All deterministic, allocation-free on the hot path.
**Tests**: Determinism across calls, noise value ranges [0,1], domain rotation correctness
**Complexity**: S

### Chunk 4: Substrate Channel Generator
**Files**: `packages/core/src/surfaces/substrate-generator.ts`
**Scope**: `generateSubstrateRgba(definition: SubstrateDefinition, width: number, height: number, seed: number): Float32Array` — produces a Float32Array with 4 independent channels. Each channel uses `SubstrateChannelConfig` to drive `multiOctaveNoise()` with preset-specific parameters. Visual fiber layer blends into R channel.
**Tests**: Output has correct dimensions (width*height*4), channels are independent (R !== G !== B !== A for non-legacy presets), determinism (same seed = same output)
**Complexity**: S

### Chunk 5: Substrate Preset Manager
**Files**: `packages/core/src/surfaces/substrate-preset-manager.ts`
**Scope**: `SubstratePresetManager` class wrapping `SurfaceRegistry`. Methods: `registerDefaultPresets()` (registers all 7), `getPresetDefinition(id)`, `getPresetList()`, `isRegisteredPreset(id)`. Does NOT store data — delegates to SurfaceRegistry for registration.
**Tests**: All 7 presets register, getPresetList returns 7, getPresetDefinition matches expected
**Complexity**: S

### Chunk 6: Engine — Document Substrate API
**Files**: `packages/core/src/engine/create.ts` (modifications)
**Scope**: Add `engine.setDocumentSubstrate(surfaceId | null)` and `engine.getDocumentSubstrate(): SurfaceId | null`. Stores current substrate id. On createDocument, applies substrate. On `engine.registerSurface` for a preset, auto-registers. `paperId` backward compat: `engine.registerPaperTexture` with id matching a preset name redirects to substrate system. Add `substrateManager` to strokeCtx.
**Tests**: setDocumentSubstrate updates getDocumentSubstrate, null clears, creating document sets default substrate (smooth drawing paper)
**Complexity**: M (touches create.ts, adds ~80 lines)

### Chunk 7: Engine — Substrate Registration Integration
**Files**: `packages/core/src/engine/create.ts` (modifications), `packages/core/src/types/engine.ts` (modifications)
**Scope**: Add `registerSubstratePreset(id?)` / `releaseSubstratePreset(id)` to DrawingEngine interface. On engine boot, calls `substratePresetManager.registerDefaultPresets()`. Engine `registerSurface` for a substrate preset ensures the generator produces the visual+interaction texture.
**Tests**: All 7 presets available via getSurfaceInfo after boot, release removes them
**Complexity**: S

### Chunk 8: Mock Renderer — Surface Texture Tracking
**Files**: `packages/core/test/helpers/mock-renderer.ts` (modifications)
**Scope**: Implement `registerSurfaceTexture` and `releaseSurfaceTexture` on MockRenderer. Track registrations similar to paper registrations. Add `getSurfaceRegistrations()` and `getSurfaceTextureCount()`.
**Tests**: Mock tracks surface textures, existing paper texture tests still pass
**Complexity**: S

### Chunk 9: Renderer — SurfaceTextureStore (WebGL)
**Files**: `packages/renderer-webgl/src/surfaces/surface-texture-store.ts` (new), `packages/renderer-webgl/src/renderer.ts` (modifications)
**Scope**: New `SurfaceTextureStore` class (mirrors PaperTextureStore but for all surface textures). Register/release/get/disposeAll. Renderer implements `registerSurfaceTexture`/`releaseSurfaceTexture` using this store. PaperTextureStore can delegate to SurfaceTextureStore for unified management, or remain separate for backward compat.
**Tests**: Unit test for store (register, release, get, dispose, stats)
**Complexity**: S

### Chunk 10: Renderer — Substrate Visual Shader
**Files**: `packages/renderer-webgl/src/shaders/substrate.frag.glsl` (new), `packages/renderer-webgl/src/programs/substrate-program.ts` (new)
**Scope**: Substrate fragment shader: samples the surface texture in document coordinates, applies baseColor × (1 + heightStrength × (heightSample - 0.5)). Program wrapper: create, draw (full-document quad), dispose. Uses REPEAT wrap, bilinear filtering.
**Tests**: Program compiles, draw produces expected output (visual inspection in QA scenario)
**Complexity**: S

### Chunk 11: Renderer — presentScene Substrate Integration
**Files**: `packages/renderer-webgl/src/renderer.ts` (modifications), `packages/renderer-webgl/src/programs/present-program.ts` (modifications)
**Scope**: In `presentScene`, if a substrate is active, draw the substrate quad to the full viewport BEFORE layer compositing. The substrate texture is sampled in document coordinates (using the same docToViewport matrix). On document resize, re-ensure the substrate texture size.
**Tests**: Substrate appears in mock renderer's presentScene output (QA check)
**Complexity**: S

### Chunk 12: Unit Tests — Substrate Generator & Presets
**Files**: `packages/core/test/surfaces/substrate-generator.test.ts`, `packages/core/test/surfaces/substrate-presets.test.ts`
**Scope**: 
- Generator: determinism, channel independence, dimension correctness, anti-tiling property (wrap + 1px border comparison shows <5% difference), all presets generate valid Float32Arrays
- Presets: each has valid SubstrateDefinition, channel config ranges valid, no duplicate IDs, IDs match pattern
**Tests**: 8-12 focused tests
**Complexity**: S

### Chunk 13: Integration Tests — Engine Substrate Lifecycle
**Files**: `packages/core/test/integration/substrate-lifecycle.test.ts`
**Scope**: Full engine lifecycle: create engine → all 7 presets auto-registered → setDocumentSubstrate → getDocumentSubstrate → create document → verify substrate is rendered → releaseSurface → verify cleanup. Backward compat: registerPaperTexture with a substrate preset name maps to substrate system. Existing watercolor-paper-texture tests pass unchanged.
**Tests**: 6-8 integration tests
**Complexity**: S

### Chunk 14: Visual QA Scenarios
**Files**: `packages/web/src/qa/substrate-visual-qa.ts` (new or under apps/demo)
**Scope**: Rendering each of the 7 presets at multiple zoom levels (25%, 100%, 400%, 800%). Capture screenshots for comparison. Verify: no visible pixel grid, no obvious repeating pattern, no grey noise overlay, presets look distinct and believable. Anti-tiling verification: render a 2048×2048 viewport of a single preset with a uniform fill and verify no tile seams visible.
**Tests**: Visual comparison tests (manual review in CI or screenshot diff)
**Complexity**: S

### Chunk 15: Parameter Validation Utilities
**Files**: `packages/core/src/surfaces/substrate-validate.ts`
**Scope**: Validation helpers: `validateSubstrateDefinition(def): EngineResult<void>`, range checks on all numeric fields, pattern check on preset ID, ensure at least one channel has octaves > 0. Used by SubstratePresetManager at registration.
**Tests**: Valid definition passes, invalid ranges fail, empty channels fail
**Complexity**: S

---

## 9. Acceptance Criteria Verification

| Criterion | How It's Verified |
|---|---|
| Surface/substrate system is reusable across materials | SubstratePresetManager + SurfaceRegistry can serve watercolor, acrylic, oil, future families through existing SurfaceLayerParams |
| Visual substrate rendering and brush interaction data are clearly separated | Two-track architecture: visual track (baseColor + height bump) rendered in presentScene; interaction track (4 channels) sampled by brush/material code |
| Paper/substrate is a document material, not a brush texture | substrate is set via `engine.setDocumentSubstrate(surfaceId)` — per-document, not per-brush. Renderer draws it behind all layers. |
| Backward compatibility with paperId behavior | `registerPaperTexture` for preset IDs redirects to substrate system. Layers with `paperId: 'none'` or `paperGrainStrength: 0` continue to opt out. |
| No visible pixel grid at normal zoom | tileSize=1024+ with multi-octave domain rotation. Verified in QA: render 1920×1080 viewport at 100% zoom, no tile boundaries visible. |
| No obvious repeating pattern | Domain rotation + lattice jitter + amplitude envelope prevent periodicity detection. Verified in QA: autocorrelation of substrate texture < 0.05 for all offsets > 8px. |
| No "grey noise overlay" look | Fiber-oriented noise + base color + nonlinear contrast curve. Presets have distinct warm/cool base tints. Verified visually in QA. |
| Presets feel distinct and believable | Each preset has unique visual params, channel configs, base color, fiber direction. Verified via QA scenario rendering all 7 side-by-side. |
| Surface interaction channels present and usable | Each channel (height, absorbency, tooth, weave) independently generated. Verified by unit test: sampling each channel at same UV produces different values. |
| Focused unit tests | 50+ tests across 6 test files |
| Visual QA scenarios | Screenshots at multiple zoom levels for each preset |
| Existing tests pass | Full test suite regression pass |
| All chunks S-sized | Each chunk ≤ 3 files, ≤ 200 new lines per file |

---

## 10. Risks and Mitigations

| Risk | Mitigation |
|---|---|
| Generator quality still looks fake after improvements | Add asset-override path: host can register a scanned RGBA substrate that replaces procedural. Review QA screenshots before finalizing presets. |
| tiling artifacts at very large tileSize (>2048) | Fall back to truly seamless single-texture generation (generate at document size instead of tile) for documents >4096px. |
| Performance: 1024×1024 × 4 channels × Float32Array = 16MB per substrate | Memory is one-time at registration. For low-tier devices, reduce to 512×512 with clamped filtering. |
| Domain rotation breaks determinism across platforms | Rotation angles derived from seed hash — same across all platforms. All noise math is deterministic IEEE 754 (no trig-based rotation in the hot path unless precomputed). |
| PaperTextureStore and SurfaceTextureStore dual maintenance | SurfaceTextureStore is the future. PaperTextureStore delegates to it. Both exist for one release, then PaperTextureStore is deprecated. |
| Changing existing generator breaks current tests | Substrate generators are NEW — brush-coverage-assets.ts samplers are untouched. Only new code is tested. |

---

## 11. Out of Scope (Explicitly NOT Doing)

- Crayon brush implementation
- Watercolor wet simulation rewrite
- Brush texture changes (sampleProceduralTextureAlpha stays as-is)
- Document format changes for substrate serialization
- Host UI for substrate selection (just the engine/renderer plumbing)
- Performance tier adaptations beyond reduced tile size
- Any changes to `brush-coverage-assets.ts` or existing stroke pipeline

---

*End of Spec — PR 108 Substrate Foundation*
