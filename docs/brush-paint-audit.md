# Brush & Paint Feature Audit

Generated: comprehensive catalog of every brush, paint, material, fill, and dynamic paint source feature.

> Legend: ✅ = Yes, ❌ = No, ⚠️ = Partial/Stub, N/A = Not Applicable

---

## Section 1: Built-in Brush Presets

Five core presets defined in `packages/core/src/brush/presets.ts`. Every preset is a fully-formed `BrushDefinition`.

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| **pencilPreset** (id: `preset-pencil`) | ✅ | ✅ | ✅ | ✅ Exported | ✅ In `sketch` family | Thin tip, pressure-sensitive, jitter. |
| **markerPreset** (id: `preset-marker`) | ✅ | ✅ | ✅ | ✅ Exported | ✅ In `sketch` family | Flat width, full opacity, crisp edges. |
| **crayonPreset** (id: `preset-crayon`) | ✅ | ✅ | ✅ | ✅ Exported | ❌ Not in families | Uses `rolling` texture mapping (stub). |
| **watercolorPreset** (id: `preset-watercolor`) | ✅ | ✅ | ✅ | ✅ Exported | ❌ Not in families | Uses `material.family: 'watercolor'` without params. |
| **eraserPreset** (id: `preset-eraser`) | ✅ | ⚠️ | ✅ | ✅ Exported | ✅ Standalone | `composite.blendMode: 'destination-out'`. No dedicated erase test. |
| `builtInBrushPresets` array | ✅ | ✅ | ✅ | ✅ Exported | N/A | Combines all 5 presets. |

**Demo brush families** (defined in `apps/demo/src/brushes/families.ts`):

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| **acrylicRound** | ✅ | N/A | ✅ | N/A (demo-only) | ✅ In `acrylic` family | `material.family: 'acrylic'`, 24px, EMA smoothing. |
| **acrylicFlat** | ✅ | N/A | ✅ | N/A (demo-only) | ✅ In `acrylic` family | Grain texture, aspect 0.4, speed→scatter curve. |
| **watercolorRound** | ✅ | ✅ | ✅ | N/A (demo-only) | ✅ In `watercolor` family | Baseline watercolor, `pigmentKS: 'custom-rgb'`. |
| **watercolorFlat** | ✅ | ⚠️ | ✅ | N/A (demo-only) | ✅ In `watercolor` family | Aspect 0.3, higher pigment density. |
| **watercolorWash** | ✅ | ⚠️ | ✅ | N/A (demo-only) | ✅ In `watercolor` family | 72px, high flow/wetness, low pigment. |
| **watercolorDetail** | ✅ | ⚠️ | ✅ | N/A (demo-only) | ✅ In `watercolor` family | 10px fine tip, high pigment/density. |
| **watercolorGrain** | ✅ | ⚠️ | ✅ | N/A (demo-only) | ✅ In `watercolor` family | `paper-grain` texture, Phase 2 wet deposit. |
| **watercolorTwoTone** | ✅ | ⚠️ | ✅ | N/A (demo-only) | ✅ In `watercolor` family | Phase 2B per-pixel PaintSource pigment. |
| **watercolorBloom** | ✅ | ⚠️ | ✅ | N/A (demo-only) | ✅ In `watercolor` family | High backrun, cauliflowers/bleeds. |
| **watercolorSoftWash** | ✅ | ✅ | ✅ | N/A (demo-only) | ✅ In `watercolor` family | Phase 4 dilution-driven drying. |
| **watercolorGranulatingWash** | ✅ | ✅ | ✅ | N/A (demo-only) | ✅ In `watercolor` family | Phase 4 granulation settling. |
| **watercolorDryBrush** | ✅ | ✅ | ✅ | N/A (demo-only) | ✅ In `watercolor` family | Low-flow paper-grain scrape. |
| **watercolorEdgeBloom** | ✅ | ✅ | ✅ | N/A (demo-only) | ✅ In `watercolor` family | Phase 4 rim deposition, `rimIntensity: 1.3`. |

---

## Section 2: BrushDefinition Fields

All fields of `BrushDefinition` (type in `packages/core/src/types/brush.ts`).

### stamp

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `stamp.size` | ✅ | ✅ | ✅ | ✅ Exported type | ✅ | Base diameter in doc pixels. |
| `stamp.opacity` | ✅ | ✅ | ✅ | ✅ Exported type | ✅ | Per-stamp alpha, 0..1. |

### path

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `path.spacing.base` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Fraction of stamp size between dabs. |
| `path.spacing.minDistance` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Hard minimum pixel gap. |
| `path.spacing.dynamic.enabled` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Spacing scaling factor. |
| `path.smoothing.mode` ('none','ema','catmull','bezier','hybrid') | ✅ | ✅ | ✅ | ✅ Exported | ✅ | EMA used by all presets. Catmull/bezier/hybrid untested. |
| `path.smoothing.amount` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | EMA alpha factor. |
| `path.smoothing.lookahead` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Points to look ahead for bezier/catmull. |
| `path.smoothing.tension` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Spline tension. |

### shape

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `shape.kind: 'circle'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Hard analytic circle. |
| `shape.kind: 'soft-circle'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Gaussian falloff, hardness-driven. |
| `shape.kind: 'ring'` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Donut shape. |
| `shape.kind: 'rectangle'` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Hard/soft rectangle. |
| `shape.kind: 'custom'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ (via `demo-noise`) | RGBA alpha bitmap from `assetRef`. |
| `shape.hardness` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | 0=soft 1=hard falloff. |
| `shape.aspectRatio` | ✅ | ✅ | ✅ | ✅ Exported | ✅ (acrylicFlat, watercolorFlat) | Squish before rotation. |
| `shape.rotation` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Fixed stamp rotation. |
| `shape.randomRotation` | ✅ | ❌ | ❌ | ✅ Exported | ❌ | Random per-stamp rotation. |

### texture

13 texture kinds in `BrushTextureKind`. Procedural samplers live in `brush-coverage-assets.ts`.

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `texture.kind: 'none'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | No texture modulation. |
| `texture.kind: 'grain'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ (crayonPreset, acrylicFlat) | Fine organic lattice noise. |
| `texture.kind: 'paper-grain'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ (watercolorGrain, watercolorDryBrush) | Denser fractal noise. |
| `texture.kind: 'chalk'` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Broken chunky dropouts. |
| `texture.kind: 'crayon'` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Directional wax-streak. |
| `texture.kind: 'weave'` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Woven horizontal/vertical. |
| `texture.kind: 'canvas'` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Cross-fiber tooth. |
| `texture.kind: 'dots'` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Soft disc lattice. |
| `texture.kind: 'speckle'` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Sparse hash-driven dropouts. |
| `texture.kind: 'sponge'` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Large irregular cells. |
| `texture.kind: 'hatch'` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Parallel line breakup. |
| `texture.kind: 'crosshatch'` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Two crossed hatch layers. |
| `texture.kind: 'custom'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ (`demo-noise` registered) | RGBA alpha bitmap. |
| `texture.mapping: 'document'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ (watercolorGrain) | Canvas-fixed alpha field. |
| `texture.mapping: 'per-stroke'` | ✅ | ✅ | ✅ | ✅ Exported | ❌ | Stroke-local UV. |
| `texture.mapping: 'per-stamp'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ Used in tests | Dab-local UV. |
| `texture.mapping: 'rolling'` | ⚠️ | ❌ | ✅ | ✅ Exported | ⚠️ (crayonPreset uses it) | Stub — rejected for PaintSource strokes. |
| `texture.scale` | ✅ | ❌ | ✅ | ✅ Exported | ✅ | Texture scale factor. |
| `texture.rotation` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Texture rotation. |
| `texture.randomRotation` | ✅ | ❌ | ❌ | ✅ Exported | ❌ | Random per-stamp texture rotation. |

### dynamics

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `dynamics.speed` | ✅ | ❌ | ✅ | ✅ Exported | ✅ (watercolorPreset) | Speed→size+opacity mapping. |
| `dynamics.pressure` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Pressure→size+opacity influence. |
| `dynamics.tilt` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Tilt-X/Y → size+opacity. |
| `dynamics.jitter.position` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Stamp position scatter. |
| `dynamics.jitter.size` | ✅ | ❌ | ✅ | ✅ Exported | ✅ (acrylicFlat) | Stamp size jitter. |
| `dynamics.jitter.opacity` | ✅ | ❌ | ✅ | ✅ Exported | ✅ | Stamp opacity jitter. |
| `dynamics.jitter.rotation` | ✅ | ❌ | ✅ | ✅ Exported | ✅ (acrylicFlat) | Stamp rotation jitter. |
| `dynamics.jitter.spacing` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Spacing jitter. |
| `dynamics.curves` | ✅ | ✅ | ✅ | ✅ Exported | ✅ (acrylicFlat: speed→scatter) | Arbitrary input→output curves per target. |
| `curves[].combine` ('multiply'|'add') | ✅ | ✅ | ✅ | ✅ Exported | ✅ | How curve output combines with base factor. |
| Dynamics targets: 'size','opacity','rotation','scatter' | ✅ | ✅ | ✅ | ✅ Exported | ✅ | All 4 targets implemented. |
| Dynamics sources: 'speed','pressure','tilt-x','tilt-y','direction' | ✅ | ❌ | ✅ | ✅ Exported | ❌ | direction source untested. |

### composite

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `composite.strokeOpacity` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Overall stroke-level opacity. |
| `composite.blendMode` | ✅ | ✅ | ✅ | ✅ Exported | ✅ (eraser: 'destination-out') | Blend mode for final composite. |
| `composite.stampBlendMode` | ⚠️ | ❌ | ❌ | ✅ Exported | ❌ | Per-stamp blend mode — defined but unused? |

### material

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `material.family: 'none'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Default — no material simulation. |
| `material.family: 'watercolor'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | K-M wet paint pipeline. |
| `material.family: 'acrylic'` | ⚠️ | ❌ | ✅ | ✅ Exported | ⚠️ (demo presets exist) | Defined, resolved, but no simulation logic. |
| `material.family: 'oil'` | ⚠️ | ❌ | ✅ | ✅ Exported | ❌ | Defined, resolved, but no simulation logic. |
| `material.family: 'smudge'` | ⚠️ | ❌ | ✅ | ✅ Exported | ❌ | Defined, resolved, but no simulation logic. |
| `material.params` (WatercolorParams) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Per-family params bag. |

### effects

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `effects.policies[]` | ✅ | ❌ | ❌ | ✅ Exported | ❌ | Array of effect policies on brush. |
| Per-brush effect kinds: 'sparkle','glow','lightning','lava','water','noop' | ✅ | ❌ | ✅ | ⚠️ Types only | ❌ | EffectsModule supports these. Brush-level effects pipeline not end-to-end tested. |

---

## Section 3: PaintSource Types

Defined in `packages/core/src/types/fill.ts`. All types are in the public API.

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| **`SolidPaintSource`** (`kind: 'solid'`) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Fast path in renderer. |
| **`LinearGradientPaintSource`** (`kind: 'linear-gradient'`) | ✅ | ✅ | ✅ | ✅ Exported | ✅ (fill + stroke) | From/to with stops. |
| **`RadialGradientPaintSource`** (`kind: 'radial-gradient'`) | ✅ | ✅ | ✅ | ✅ Exported | ✅ (edge highlight + fill) | Center/radius with stops. |
| **`RainbowGradientPaintSource`** (`kind: 'rainbow-gradient'`) | ✅ | ✅ | ✅ | ✅ Exported | ✅ (rainbow trail) | HSV hue wheel along axis. |
| **`ProceduralPatternPaintSource`** (`kind: 'procedural-pattern'`) | ✅ | ✅ | ✅ | ✅ Exported | ✅ (patterns: dots, stripes, checker) | 5 pattern kinds. |
| **`ImagePatternPaintSource`** (`kind: 'image-pattern'`) | ✅ | ✅ | ✅ | ✅ Exported | ✅ (via image upload) | RGBA tiling with tint. |
| `GradientStop` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Offset + color. |
| `GradientColorSpace` ('srgb'|'linear-rgb') | ✅ | ✅ | ✅ | ✅ Exported | ❌ | sRGB default, linear-rgb supported. |
| `GradientRepeatMode` ('clamp'|'repeat'|'mirror') | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Clamp default. |
| `PatternRepeatMode` ('repeat'|'mirror'|'clamp') | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Repeat default. |
| `PatternColorMode` ('replace'|'tint') | ✅ | ❌ | ✅ | ✅ Exported | ❌ | 'tint' reserved for future. |
| `PaintTransform` (translate/scale/rotate) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Scale→rotate→translate order. |
| `ProceduralPatternKind: 'dots'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Dot radius controlled by `size`. |
| `ProceduralPatternKind: 'stripes'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Stripe width. |
| `ProceduralPatternKind: 'checker'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Square edge length. |
| `ProceduralPatternKind: 'stars'` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Star bounding cell half-size. |
| `ProceduralPatternKind: 'paper-grain'` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Dense fractal — `size` ignored. |

### PaintSource Resolution/Resolved Types

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `resolvePaintSource()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Validates defaults + structure. |
| `samplePaintSourceAtPoint()` | ✅ | ✅ | ✅ | ✅ Exported | N/A (internal) | Convenience wrapper. |
| `sampleResolvedPaintSourceAtPoint()` | ✅ | ✅ | ✅ | ✅ Exported | N/A (internal) | On resolved source. |
| `sampleGradientStops()` | ✅ | ✅ | ✅ | ✅ Exported | N/A (internal) | Multi-stop linear interpolation. |
| `normalizeGradientStops()` | ✅ | ✅ | ✅ | ✅ Exported | N/A (internal) | Clamp sort + dedup. |
| `ResolvedSolidPaintSource` | ✅ | ✅ | ✅ | ✅ Exported | N/A (internal) | Clamped color. |
| `ResolvedLinearGradientPaintSource` | ✅ | ✅ | ✅ | ✅ Exported | N/A (internal) | Resolved gradient. |
| `ResolvedRadialGradientPaintSource` | ✅ | ✅ | ✅ | ✅ Exported | N/A (internal) | Resolved radial. |
| `ResolvedRainbowGradientPaintSource` | ✅ | ✅ | ✅ | ✅ Exported | N/A (internal) | Resolved rainbow. |
| `ResolvedProceduralPatternPaintSource` | ✅ | ✅ | ✅ | ✅ Exported | N/A (internal) | Resolved with defaults. |
| `ResolvedImagePatternPaintSource` | ✅ | ✅ | ✅ | ✅ Exported | N/A (internal) | Resolved with asset ref. |
| `ResolvedPaintTransform` | ✅ | ✅ | ✅ | ✅ Exported | N/A (internal) | Identity-defaulted. |
| `PaintImageRegistry` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Register + resolve image assets. |

### Legacy Fill Constraint Types

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `LegacyAlphaMaskFillConstraint` | ✅ | ✅ | ✅ | ✅ Exported | N/A (normalized) | Normalized to `mask-inline` at engine boundary. |
| `LegacyBinaryMaskFillConstraint` | ✅ | ✅ | ✅ | ✅ Exported | N/A (normalized) | Normalized to `mask-inline` at engine boundary. |

---

## Section 4: Dynamic Paint Source Presets

Defined in `packages/core/src/paint/dynamic-paint-source-presets.ts`. 9 preset builders + 9 registry entries.

### Builder Functions

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `createRainbowTrailPaint()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Rainbow-gradient, stroke sampling. |
| `createFireTrailPaint()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Linear gradient, mirror repeat. |
| `createOceanTrailPaint()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Cyan→blue→navy, mirror repeat. |
| `createSunsetTrailPaint()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Gold→coral→indigo, mirror repeat. |
| `createTwoToneMarkerPaint()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Stamp-sampled, left/right split. |
| `createDirectionalTwoTonePaint()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Stroke-sampled, rotates with path. |
| `createTriColorCrayonPaint()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | 3 flat color bands, stamp sampling. |
| `createCandyStripePaint()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | N-color repeating bands. |
| `createEdgeHighlightPaint()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Radial gradient, stamp sampling. |
| `createTwoColorStripeProceduralPaint()` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Procedural-pattern variant of candy stripe. |

### Option Types

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `RainbowTrailPaintOptions` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | `period`, `alpha`. |
| `LinearTrailPaintOptions` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | `period`, `repeat`. |
| `TwoToneMarkerOptions` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | `halfExtent`, `transitionFraction`, `transitionPixels`. |
| `DirectionalTwoToneOptions` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | `halfWidth`, `transitionFraction`. |
| `TriColorCrayonOptions` | ✅ | ✅ | ✅ | ✅ Exported | ❌ | `halfExtent`, `transitionFraction`. |
| `CandyStripeOptions` | ✅ | ✅ | ✅ | ✅ Exported | ❌ | `period`, `softEdges`, `samplingSpace`. |
| `EdgeHighlightOptions` | ✅ | ✅ | ✅ | ✅ Exported | ❌ | `radius`, `centerStop`. |
| `ProceduralStripeAlternative` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | `foreground`, `background`, stripe width/spacing. |

### Registry & Defaults

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `builtInDynamicPaintSourcePresets` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | 9 preset entries. |
| `getDynamicPaintSourcePreset(id)` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Lookup by id. |
| `DynamicPaintSourcePreset` type | ✅ | ✅ | ✅ | ✅ Exported | ✅ | id, name, paint, recommendedSamplingSpace, tags. |
| `DynamicPaintSourcePresetId` union | ✅ | ✅ | ✅ | ✅ Exported | ✅ | 9 string literal ids. |
| `DynamicPaintSourcePresetTag` union | ✅ | ✅ | ✅ | ✅ Exported | ✅ | 'trail','multi-color','stripe','highlight'. |
| `DEFAULT_TWO_TONE_TRANSITION_FRACTION` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | 0.5 |
| `DEFAULT_TRI_COLOR_TRANSITION_FRACTION` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | 0.3 |
| `DEFAULT_TWO_TONE_TRANSITION_PIXELS` (deprecated) | ✅ | ✅ | ✅ | ✅ Exported | ❌ | 2px, use transitionFraction instead. |

### PaintSource Stroke Sampling Spaces

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `paintSamplingSpace: 'document'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Canvas-fixed sampling. Default. |
| `paintSamplingSpace: 'stroke'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | U=cumulative path distance, V=perpendicular. |
| `paintSamplingSpace: 'stamp'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Stamp-local UV, one pattern per dab. |

---

## Section 5: Material / Wet Simulation

Defined across `types/wet-sim.ts`, `types/layer.ts`, `materials/`.

### WatercolorParams (brush-scoped)

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `flow` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Water volume per stamp. |
| `wetness` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Paper moisture per stamp. |
| `pigmentLoad` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Pigment mass per stamp. |
| `pigmentDensity` (0.2-3) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | K-M S multiplier. |
| `dilution` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Water-to-pigment ratio. Phase 4 active. |
| `bleed` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Diffusion rate multiplier. |
| `edgeDarkening` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Front-deposition rim strength. |
| `dryingRate` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Evaporation speed. |
| `backrunStrength` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Backrun/push-back intensity. |
| `rewetting` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ❌ | Re-wetting of dry pigment. |
| `pickup` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Existing pigment pickup factor. |
| `depositRate` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Deposit efficiency. |
| `paperGrainStrength` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Coverage modulation by paper grain. |
| `pigmentStaining` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ❌ | Permanent staining vs liftable. |
| `pigmentKS` (PigmentPresetId) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | K-M pigment identity. |
| `capillaryRadius` (float) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Capillary spread radius. |
| `rimIntensity` (0-1+) | ✅ | ✅ | ✅ | ✅ Exported | ✅ (EdgeBloom) | Rim mass cap ceiling. Phase 4. |
| `rimWidth` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ (EdgeBloom) | Rim gradient band width. Phase 4. |
| `paperTooth` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Paper height contrast for capillary. Phase 3. |
| `surfaceTension` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Wet-edge cohesion damps curvature. Phase 3. |
| `granulation` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Pigment settling into troughs. Phase 3. |
| `cellMode` ('natural'|'geometric') | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Wet/dry boundary shaping. |
| `cellThreshold` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Wetness gate threshold. |
| `cellSoftness` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Transition width for natural mode. |
| `cellScale` (float) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Neighborhood sampling footprint. |
| `cellDepth` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ❌ | Hardness of geometric gate. |

### WatercolorLayerParams (layer-scoped)

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `absorbency` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Paper absorbency. Phase 4 active. |
| `paperId` (string) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Paper texture registry key. Phase 3. |
| `paperScale` (float) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Paper texture scale. |
| `initialWetness` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Sheet pre-wetting. |
| `paperGrainStrength` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Per-layer grain override. |
| `paperTooth` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Per-layer tooth override. |
| `granulation` (0-1) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Per-layer granulation override. |
| `pigmentDensity` (0.2-3) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Per-layer density override. |

### Pigment Presets

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `PigmentPresetId: 'generic'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Calibrated catch-all. |
| `PigmentPresetId: 'ultramarine'` | ✅ | ✅ | ✅ | ✅ Exported | ❌ | K/S coefficients. |
| `PigmentPresetId: 'burnt-sienna'` | ✅ | ✅ | ✅ | ✅ Exported | ❌ | K/S coefficients. |
| `PigmentPresetId: 'phthalo-blue'` | ✅ | ✅ | ✅ | ✅ Exported | ❌ | K/S coefficients. |
| `PigmentPresetId: 'cadmium-red'` | ✅ | ✅ | ✅ | ✅ Exported | ❌ | K/S coefficients. |
| `PigmentPresetId: 'hansa-yellow'` | ✅ | ✅ | ✅ | ✅ Exported | ❌ | K/S coefficients. |
| `PigmentPresetId: 'ivory-black'` | ✅ | ✅ | ✅ | ✅ Exported | ❌ | K/S coefficients. |
| `PigmentPresetId: 'titanium-white'` | ✅ | ✅ | ✅ | ✅ Exported | ❌ | K/S coefficients. |
| `PigmentPresetId: 'custom-rgb'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Runtime single-constant K-M derivation. |
| `listPigmentPresets()` | ✅ | ✅ | ✅ | ✅ Exported | N/A | Lists all except custom-rgb. |
| `getPigmentPreset(id)` | ✅ | ✅ | ✅ | ✅ Exported | N/A | Resolve by id. |
| `resolveCustomRgb(color)` | ✅ | ✅ | ✅ | ✅ Exported | N/A | Derive K/S from sRGB color. |

### Kubelka-Munk Math

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `srgbToLinear(c)` | ✅ | ✅ | ✅ | ✅ Exported | N/A | sRGB → linear-light. |
| `linearToSrgb(c)` | ✅ | ✅ | ✅ | ✅ Exported | N/A | Linear-light → sRGB. |
| `reflectanceInfinite(ks)` | ✅ | ✅ | ✅ | ✅ Exported | N/A | R_inf for infinite thickness. |
| `reflectanceOverSubstrate(ks, thickness, substrate)` | ✅ | ✅ | ✅ | ✅ Exported | N/A | R over substrate. |
| `ksFromReflectance(reflectance)` | ✅ | ✅ | ✅ | ✅ Exported | N/A | Back-solve K from R. |
| `mixKS(ks1, ks2)` | ✅ | ❌ | ✅ | ✅ Exported | N/A | Weighted K-S mixing. |

### Wet Simulation Module

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `createWetSimulationModule()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Engine module for wet lifecycle. |
| `WetSplatCommand` | ✅ | ✅ | ✅ | ✅ Exported | N/A (renderer contract) | Position, size, opacity, kmColor, pigmentFootprint. |
| `WetKeyframe` | ⚠️ | ❌ | ✅ | ✅ Exported | ❌ | Snapshot for undo/redo — Phase 3/4 stub. |
| `WetDebugViewChannel` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | 6 diagnostic view channels. |
| `WATERCOLOR_PAPER_NONE` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Sentinel 'none' — disables paper sampling. |
| `resolveWatercolorParams()` | ✅ | ✅ | ✅ | ✅ Exported | N/A | Merge defaults + layer + brush. |
| `WATERCOLOR_DEFAULTS` | ✅ | ✅ | ✅ | ✅ Exported | N/A | Default param values. |

### Renderer Wet Contracts

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `RendererCapabilities.supportsConstrainedWetStrokes` | ✅ | ✅ | ✅ | ✅ Exported | N/A | Gates constrained watercolor strokes. |
| `RendererCapabilities.supportsTexturedWetSplatDeposit` | ✅ | ✅ | ✅ | ✅ Exported | N/A | Gates Phase 2 textured wet deposits. |
| `RendererCapabilities.supportsPerPixelWetPaintSourceDeposit` | ✅ | ✅ | ✅ | ✅ Exported | N/A | Gates Phase 2B per-pixel pigment. |
| `RendererCapabilities.supportsWatercolorPaperTexture` | ✅ | ✅ | ✅ | ✅ Exported | N/A | Gates Phase 3 paper texture. |

---

## Section 6: Fill System

Defined in `packages/core/src/types/fill.ts` with implementation in `engine/operations/`.

### Fill Operation

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `engine.fillAtPoint(input)` | ✅ | ✅ | ✅ | ✅ On DrawingEngine | ✅ (bucket tool) | Core bucket-fill primitive. |
| `engine.fillRegionAtPoint(input)` | ✅ | ✅ | ✅ | ✅ On DrawingEngine | ✅ (coloring page) | Region-aware fill. |
| `engine.fillRegion(input)` | ✅ | ✅ | ✅ | ✅ On DrawingEngine | ✅ | Fill named region id. |
| `FillAtPointInput` type | ✅ | ✅ | ✅ | ✅ Exported | ✅ | layerId, point, paint, constraint, label. |
| `FillOperationResult` type | ✅ | ✅ | ✅ | ✅ Exported | ✅ | changedPixelCount, bounds, skippedReason. |
| `FillSkippedReason` (7 reasons) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Outside, blocked, replacement matches, etc. |
| `FillConnectivity` ('four-way'|'eight-way') | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Fill traversal connectivity. |

### Fill Tuning

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `FillTuning.tolerance` (0-255) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Color tolerance in bytes. Default 24. |
| `FillTuning.connectivity` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Four-way default. |
| `FillTuning.gapClosing` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Morphological close pass. |
| `FillTuning.edgeExpansion` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Post-fill dilation for AA halo. |
| `FillTuning.speckleCleanup` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Post-fill speckle recovery. |
| `FillTuning.maxPixels` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Max fill area cap. |

### Fill Gap Closing

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `FillGapClosing.passes` ([0,4]) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Clamped to MAX_LINE_GAP_CLOSE_PASSES. |
| `FillGapClosing.darkThreshold` (0-255) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Default 128. |
| `FillGapClosing.darkNeighbors` (1-8) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Default 4. |

### Fill Edge Expansion

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `FillEdgeExpansion.passes` ([0,4]) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Clamped to MAX_EDGE_EXPAND_PASSES. |
| `FillEdgeExpansion.tolerance` (0-255) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Default 96. |

### Fill Speckle Cleanup

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `FillSpeckleCleanup.passes` ([0,6]) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Clamped to MAX_SPECKLE_FILL_PASSES. |
| `FillSpeckleCleanup.tolerance` (0-255) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Default 160. |
| `FillSpeckleCleanup.filledNeighbors` (1-8) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Default 5. |

### Fill Presets

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `FILL_PRESET_STRICT` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Tolerance only, no polish. |
| `FILL_PRESET_GENERAL` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Moderate tolerance + 1 edge pass. |
| `FILL_PRESET_SKETCHY_LINE` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Gap close + edge expand + speckle. |
| `FILL_PRESET_AGGRESSIVE_GAP_CLOSE` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Max cleanup params. |
| `FILL_PRESET_COLORING_PAGE` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Strict tolerance, narrow edge expand. |
| `COLORING_PAGE_ALPHA_MASK_THRESHOLD` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | 160 |

### Fill Defaults

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `DEFAULT_FILL_TOLERANCE` (24) | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `DEFAULT_FILL_CONNECTIVITY` ('four-way') | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `DEFAULT_ALPHA_MASK_THRESHOLD` (128) | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `DEFAULT_MAX_FILL_PIXELS` (4096×4096) | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `DEFAULT_FILL_LABEL` ('Bucket fill') | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `DEFAULT_EDGE_EXPAND_TOLERANCE` (96) | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `DEFAULT_LINE_GAP_DARK_THRESHOLD` (128) | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `DEFAULT_LINE_GAP_DARK_NEIGHBORS` (4) | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `DEFAULT_SPECKLE_FILL_TOLERANCE` (160) | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `DEFAULT_SPECKLE_FILL_NEIGHBORS` (5) | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `MAX_LINE_GAP_CLOSE_PASSES` (4) | ✅ | ✅ | ✅ | ✅ Exported | N/A | Hard cap. |
| `MAX_EDGE_EXPAND_PASSES` (4) | ✅ | ✅ | ✅ | ✅ Exported | N/A | Hard cap. |
| `MAX_SPECKLE_FILL_PASSES` (6) | ✅ | ✅ | ✅ | ✅ Exported | N/A | Hard cap. |

### Fill Constraint (FillConstraint)

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `FillConstraint = RasterConstraint | LegacyAlphaMaskFillConstraint | LegacyBinaryMaskFillConstraint` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Unified constraint input for fills. |

### Region Fill

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| Region maps (`RegionMapAsset`) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Uint8/Uint16 region maps. |
| `RegionMapRegistry` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Register + look up region maps. |
| `buildRegionBinaryMask(map, id)` | ✅ | ✅ | ✅ | ✅ Exported | N/A | Build binary mask from region. |
| `getRegionIdAtPointInMap()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Point query. |
| `regionContainsId()` | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `cleanupRegionMap()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Tiny region merge + gap close + noise removal. |
| `closeTinyLineGaps()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | |
| `mergeTinyRegions()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | |
| `removeIsolatedLineNoise()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | |
| `renumberRegions()` | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `RegionConstraint` (`kind: 'region-ref'`) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Constraint from region map + id. |

---

## Section 7: Constraints (Raster Masks)

Defined in `packages/core/src/types/constraint.ts` with implementation in `packages/core/src/constraints/`.

### RasterConstraint Variants

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `kind: 'none'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | No constraint — fast path. |
| `kind: 'mask-inline'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Host provides inline mask data. |
| `kind: 'mask-ref'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Reference to MaskAssetRegistry entry. |
| `kind: 'region-ref'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Region id from a region map. |
| `kind: 'alpha-lock'` | ⚠️ | ❌ | ✅ | ✅ Exported | ❌ | Reserved — returns `unsupported_feature` at resolve. |

### Mask Sources

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `BinaryMaskSource` (1 byte/pixel) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Row-major binary. |
| `AlphaMaskSource` (1 byte/pixel) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Thresholded alpha. |
| `RgbaMaskSource` (4 bytes/pixel) | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Channel extraction. |
| `MaskChannel: 'alpha','luminance','red','green','blue'` | ✅ | ✅ | ✅ | ✅ Exported | ❌ | Channel to extract from RGBA. |
| `ConstraintMode: 'inside','outside'` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Inside (default) = paint where mask=1. |

### Resolved Raster Constraint

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `ResolvedRasterConstraint.kind: 'none'` | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `ResolvedRasterConstraint.kind: 'mask'` | ✅ | ✅ | ✅ | ✅ Exported | N/A | Binary resolved mask. |
| `ResolvedRasterConstraint.kind: 'alpha-lock'` | ⚠️ | ❌ | ✅ | ✅ Exported | ❌ | Stub — only `sourceLayerId` + `threshold`. |

### Constraint Utilities

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `MaskAssetRegistry` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Register + resolve mask assets. |
| `resolveRasterConstraint(input)` | ✅ | ✅ | ✅ | ✅ Exported | N/A | Lock + copy mask at op start. |
| `isPixelAllowedByConstraint(constraint, index)` | ✅ | ✅ | ✅ | ✅ Exported | N/A | Per-pixel mask check. |
| `isPointAllowedByConstraint(constraint, x, y, w, h)` | ✅ | ✅ | ✅ | ✅ Exported | N/A | Point-in-mask check. |
| `resolveMaskSourceToBinaryData(source, w, h)` | ✅ | ✅ | ✅ | ✅ Exported | N/A | RGBA/alpha → binary conversion. |
| `DEFAULT_CONSTRAINT_MODE` ('inside') | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `DEFAULT_MASK_CHANNEL` ('alpha') | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `DEFAULT_RASTER_MASK_THRESHOLD` (128) | ✅ | ✅ | ✅ | ✅ Exported (aliased) | N/A | |
| `DEFAULT_COLORING_PAGE_ALPHA_MASK_THRESHOLD` (160) | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `DEFAULT_ALPHA_LOCK_THRESHOLD` (1) | ✅ | ❌ | ✅ | ✅ Exported | N/A | For stub alpha-lock. |

---

## Section 8: FX / Effects

Defined in `packages/core/src/fx/` and `packages/core/src/modules/effects-module.ts`.

| Feature | Implemented | Tested | Documented | Public API | Demo wired | Notes |
|---------|-------------|--------|------------|------------|------------|-------|
| `createFxManager()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | FX event bus + lifecycle. |
| `createBubbleSpawnerHook()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Spawns rising bubbles on stroke events. |
| `FxHook` type | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `FxStrokeEvent` type | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `FxStrokeEventKind` ('begin','move','end','cancel') | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `FxStrokePoint` type | ✅ | ✅ | ✅ | ✅ Exported | N/A | |
| `BubbleSpawnerOptions` type | ✅ | ✅ | ✅ | ✅ Exported | N/A | spawnRate, riseSpeed, life, etc. |
| `createMaterialsModule()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Engine module for paint material tracking. |
| `createEffectsModule()` | ✅ | ❌ | ✅ | ✅ Exported | ❌ | Not wired in demo. Supports 6 effect types. |
| `createWetSimulationModule()` | ✅ | ✅ | ✅ | ✅ Exported | ✅ | Wet lifecycle module. |
| Brush-level effects pipeline | ⚠️ | ❌ | ❌ | ⚠️ (types only in BrushDefinition.effects) | ❌ | `effects.policies` defined but no engine integration demonstrated. |

---

## Section 9: Public API Coverage Summary

Engine-core (`packages/core/src/index.ts`) re-exports:

| Category | Exported | Notes |
|----------|----------|-------|
| Brush types (BrushDefinition, shapes, textures, dynamics, path, smoothing) | ✅ | Full type re-export |
| Brush presets (5 built-in + array) | ✅ | |
| Stroke types (StrokeInvocation, LockedStrokeConfig, etc.) | ✅ | |
| PaintSource types (all 6 kinds + supporting types) | ✅ | |
| Fill types (FillAtPointInput, FillTuning, presets, defaults) | ✅ | |
| Gradient defaults | ✅ | |
| Paint image registry + types | ✅ | |
| Dynamic paint source presets (9 builders + registry + option types) | ✅ | |
| Paint source resolution + sampling | ✅ | |
| Constraint types (RasterConstraint, MaskSource, etc.) | ✅ | |
| Region map types + utilities | ✅ | |
| K-M math (sRGB↔linear, reflectance, K-S) | ✅ | |
| Pigment presets (list, get, resolve) | ✅ | |
| Watercolor params (resolve, defaults) | ✅ | |
| Wet simulation types (WatercolorParams, WetSplatCommand, etc.) | ✅ | |
| Engine types + factories (createDrawingEngine) | ✅ | |
| FX types + BubbleSpawnerHook | ✅ | |
| Module factories (createMaterialsModule, createEffectsModule, createWetSimulationModule) | ✅ | |

### NOT publicly exported (only types or internal)

| Feature | Status | Notes |
|---------|--------|-------|
| `StrokeCoverageCache` class | ✅ Re-exported | Public via `createStrokeCoverageCacheFromConfig` |
| Brush coverage asset types | ✅ Re-exported | ResolvedBrushCoverage, etc. |
| `ColorRGBA` from primitives | ✅ Re-exported | |
| `validateBrushDefinition()` | ✅ Re-exported | validation function |
| Fill defaults (DEFAULT_FILL_TOLERANCE etc.) | ✅ Re-exported | |
| Paint image registry class | ✅ Re-exported | |

---

## Summary of Gaps

### Features defined TypeScript types but NOT implemented/tested/wired

| Feature | Status | Impact |
|---------|--------|--------|
| `BrushShapeKind: 'ring'` | Implemented in CPU rasterizer? Type exists. ❌ Untested, ❌ Not in any preset or demo. | Low — used for donut brushes. |
| `BrushShapeKind: 'rectangle'` | Same as ring. | Low — rectangular brushes. |
| `BrushTextureKind: 'chalk', 'crayon', 'weave', 'canvas', 'dots', 'speckle', 'sponge', 'hatch', 'crosshatch'` | ✅ Procedural samplers exist but ❌ Untested, ❌ Not in demo presets. | Medium — 9 texture kinds are dead code without test coverage. |
| `texture.mapping: 'rolling'` | ⚠️ Stub — explicitly rejected for PaintSource strokes. ❌ No test. | Medium — Crayon preset uses it, which silently falls back. |
| `material.family: 'acrylic'` | ✅ Type + demo presets exist. ❌ No material simulation logic. | Medium — Acrylic presets render as plain stamps, no paint behavior. |
| `material.family: 'oil'` | ✅ Type exists. ❌ No simulation. ❌ No demo presets. | Low — placeholder for future. |
| `material.family: 'smudge'` | ✅ Type exists. ❌ No simulation. ❌ No demo presets. | Low — placeholder for future. |
| `composite.stampBlendMode` | ✅ Type field. ❌ Not used in any demo preset. ❌ Untested. | Low — per-stamp blend mode slot. |
| `effects.policies` on BrushDefinition | ✅ Type field. ❌ No engine integration for stroke-time brush effects. ❌ Untested. | Medium — brush-level effects pipeline incomplete. |
| `RasterConstraint kind: 'alpha-lock'` | ⚠️ Reserved — returns `unsupported_feature` at resolve. ❌ Untested. | Low — forward-compat placeholder. |
| `WetKeyframe` (undo/redo snapshots) | ⚠️ Type + stub. `data` is empty Uint8Array. ❌ Untested. | Low — Phase 3 forward-compat. |
| `createEffectsModule()` | ✅ Implemented, supports 6 types. ❌ Not imported in demo main.ts. | Medium — effects module is dead code without demo wiring. |
| `createTwoColorStripeProceduralPaint()` | ✅ Implemented. ❌ Untested. ❌ Not in demo. | Low — alternative API for candy stripe. |
| `ProceduralPatternKind: 'stars'` | ✅ Sampler exists. ❌ Untested. ❌ Not in demo. | Low — star pattern. |
| `ProceduralPatternKind: 'paper-grain'` | ✅ Sampler exists. ❌ Untested. ❌ Not in demo pattern selector. | Low — paper grain as fill pattern. |

### Features defined but with limited test coverage

| Feature | Test Coverage | Notes |
|---------|--------------|-------|
| PaintSource (solid, linear, radial, rainbow, procedural-pattern, image-pattern) | ✅ Good | `paint-source.test.ts` (791 lines) covers all kinds. |
| Dynamic paint source presets | ✅ Good | `dynamic-paint-source-presets.test.ts` (353 lines) covers all 9. |
| Brush stroke coverage + brush assets | ✅ Good | `stroke-coverage.test.ts` + `stroke-coverage-brush-assets.test.ts` (991 lines total). |
| Fill presets + gradient fill | ✅ Good | `fill-presets-and-fixture.test.ts` + `fill-gradient.test.ts` (895 lines). |
| Region fill | ✅ Good | `region-fill.test.ts` (624 lines). |
| Watercolor integration (Phase 1/2/2B/3/4) | ✅ Good | `watercolor-paint-source.test.ts` (1190 lines), `watercolor-paper-texture.test.ts` (549 lines), `watercolor-polish-phase4.test.ts` (354 lines). |
| K-M math + pigment presets | ✅ Good | `kubelka-munk.test.ts` (201 lines). |
| Constraint evaluator + resolver | ✅ Good | `constraint-evaluator.test.ts` (230 lines). |
| FX bubble spawner | ✅ Good | `bubble-spawner.test.ts` (97 lines). |
| Stroke dynamics (pressure, speed, jitter, curves) | ⚠️ Partial | Coverage tested via StrokeCoverageCache. Dynamic curve evaluation lightly tested. |
| PaintSource stroke integration | ✅ Good | `paint-source-stroke-render.test.ts` (286 lines). |
| Brush texture procedural samplers | ⚠️ Partial | `sampleProceduralTextureAlpha` tested. Individual texture kinds (chalk, weave, etc.) NOT tested by name. |

### Documentation gaps

| Document | Covers | Missing |
|----------|--------|---------|
| `docs/paint-application-pipeline.md` (1200 lines) | Complete canonical model | N/A — comprehensive. |
| `docs/paint-source-strokes.md` (1051 lines) | Stroke-specific API + migration | Complete. |
| `docs/paint-source-qa.md` (372 lines) | QA harness guide | Complete. |
| `docs/fill-operations.md` (663 lines) | Fill system | Complete. |
| `docs/constraints.md` (264 lines) | Constraint system | Complete, but alpha-lock marked as stub. |
| `docs/brush-authoring.md` (167 lines) | Watercolor params reference | Only covers watercolor. No acrylic/oil/smudge docs. No dynamics/curves documentation. |
| `docs/brush-evaluation.md` (250 lines) | Eval system | Complete. |
| `docs/watercolor-parity.md` (251 lines) | Parity swatches | Complete. |
| `docs/watercolor-visual-tests.md` (292 lines) | Visual test expectations | Complete. |
| `docs/region-maps.md` | Region maps | Not audited here — assumed complete. |
| Brush texture kinds (procedural) | ✅ Documented in brush.ts JSDoc | 13 kinds documented inline. |
| Per-TextureKind visual reference | ❌ | No doc showing what each texture kind looks like. |

---

## Key Findings

1. **Core pipeline is solid**: PaintSource, fill, constraint, and watercolor systems are well-implemented, tested, documented, and wired in the demo.

2. **Texture variety is untested**: 9 of 13 `BrushTextureKind` values have procedural samplers but zero dedicated tests. Only `grain` and `paper-grain` are used in demo presets.

3. **Material families beyond watercolor are stubs**: `acrylic`, `oil`, `smudge` families are type-only — no simulation logic exists. Acrylic demo presets render as plain stamps.

4. **Effects module exists but unused**: `createEffectsModule()` supports 6 effect types but is never imported in the demo. Brush-level `effects.policies` on `BrushDefinition` has no engine integration.

5. **Alpha-lock constraint is a reserved stub**: Forward-compat placeholder returning `unsupported_feature`.

6. **Rolling texture mapping is known-broken**: Explicitly rejected for PaintSource strokes. The `crayonPreset` uses it, which means crayon may not work correctly with non-solid paint.

7. **Demo covers most features well**: Watercolor family has 11 presets. Sketch family has 2. Eraser is standalone. PaintSource stroke panel, bucket tool, mask demo, coloring-page mode, and FX overlay all wired.
