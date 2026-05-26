# 04 — Stroke Contact Provider

## Problem Summary

Three material routes compute the same geometric and texture-mapping data independently,
with duplicated code and divergent bug surfaces:

| Data | `StrokeCoverageCache` (PaintSource raster) | `stampsToWetSplats` (watercolor) | `LiveMaterialStrokeRuntime` (acrylic/oil) |
|------|---------------------------------------------|-----------------------------------|-------------------------------------------|
| cumulativeStrokeDistance | `recordStampMetadata()` | `WatercolorStampPathState` / `WatercolorPaintSourceState` | Implicit via `StrokeCoverageCache` |
| tangent | `recordStampMetadata()` | Same per-stamp loop in `stampsToWetSplats` | Implicit (via cache) |
| Per-pixel coverage/contact alpha | `rasterizeStamp()` → hardnessFalloff + shapeAlpha + textureAlpha | Shader does it (duplicate GLSL) | `applyStrokePixel` → `incoming.a` (derived from cache) |
| Brush texture mapping UV | `sampleTextureAlpha()` | `bc_textureUv()` in GLSL | N/A (delegates to cache) |
| Procedural texture alpha | `sampleProceduralTextureAlpha()` | `bc_proceduralAlpha()` in GLSL | N/A |
| Stamp pose (position, size, rotation, aspect) | Inline per pixel | Vertex shader `a_position` etc. | Via `colored` tile pixels from cache |

**Total duplicated lines of logic:** ~1200 across 3 CPU modules and 1 GLSL shader chunk.

## Design: `StrokeContactProvider`

A two-part abstraction — a **stateless evaluator** (computes coverage from a stamp and a
document pixel, no mutable state) and a **stateful accumulator** (tracks the stroke's
path history, dirty tiles, and emits stamp metadata). The two are separable: the evaluator
is the mathematical kernel; the accumulator is an engine-level orchestration wrapper.

```
StrokeContactProvider (interface)
├── StatefulAccumulator (class, per-stroke)
│   ├── appendStamps(stamps): StampMetadata[]
│   ├── drainDirtyTiles(): TileCoord[]
│   ├── getTiles(): CoverageTile[]
│   └── clear()
│
└── StatelessEvaluator (pure function bundle)
    ├── evalContactAlpha(config, stampMeta, docX, docY): number
    ├── evalTextureAlpha(config, stampMeta, lx, ly, docX, docY): number
    ├── evalPaintSourceUv(config, stampMeta, docX, docY): { u, v }
    └── evalHardnessFalloff(dist, hardness): number
```

### Key Principle

The **stateless evaluator** is the source of truth. The **stateful accumulator** records
what the evaluator needs (cumulative distance, tangent, stamp metadata) and caches what
the evaluator produces (coverage tiles). Any consumer — CPU rasterizer, watercolor
deposit, live material — uses the evaluator directly. The accumulator is an engine-level
convenience, not a required dependency.

---

## Part 1: Stateless Evaluator

### Interface

```typescript
// ----- /packages/core/src/engine/stroke-contact/contact-evaluator.ts -----

/**
 * Per-pixel contact evaluator. Pure functions, no mutable state.
 * Every function is deterministic: same config + same arguments = same result.
 * 
 * "Contact alpha" = the brush's per-pixel coverage at (docX, docY) for a single
 * stamp, factoring in:
 *   - hardness falloff (analytic brush footprint)
 *   - custom shape mask (asset alpha in stamp-local UV)
 *   - brush texture alpha (procedural or custom asset, any mapping mode)
 *   - strokeOpacity × stamp.opacity scalar
 * 
 * Does NOT include PaintSource sampling — that's upstream in the caller.
 * Does NOT include raster constraint — the caller gates on that.
 */
export type ContactConfig = {
  readonly strokeOpacity: number
  readonly hardness: number
  readonly brushCoverage: ResolvedBrushCoverage  // resolved at lock time
}

export type ContactStampMeta = {
  readonly position: { readonly x: number; readonly y: number }
  readonly size: number
  readonly aspect: number
  readonly rotation: number
  readonly opacity: number
  readonly cumulativeStrokeDistance: number
  readonly tangent: { readonly dx: number; readonly dy: number }
}

/**
 * Evaluate brush-contact alpha at a document pixel for one stamp.
 * Returns [0, 1] where 0 = no contact, 1 = full coverage.
 */
export const evalContactAlpha = (
  config: ContactConfig,
  stamp: ContactStampMeta,
  docX: number,
  docY: number,
): number

/**
 * Evaluate brush-texture alpha only (no shape/hardness).
 * Used when the caller already knows the pixel is inside the stamp footprint
 * and just wants the texture modulation — avoids re-computing the falloff.
 */
export const evalTextureAlpha = (
  config: ContactConfig,
  stamp: ContactStampMeta,
  lx: number,   // stamp-local x (post-inverse-rotation, pre-aspect)
  ly: number,   // stamp-local y
  docX: number,
  docY: number,
): number

/**
 * Compute the PaintSource sampling UV for a document pixel under a given
 * stamp, according to the sampling space. Returns (u, v) in whatever
 * coordinate system the PaintSource expects (typically document pixels).
 * 
 * This is the single point of truth for ALL three mapping modes:
 *   - 'document' → (docX, docY)
 *   - 'stroke'   → (cumulativeDistance + projection on tangent, perpendicular)
 *   - 'stamp'    → centered stamp-local (lx, ly)
 */
export const evalPaintSourceUv = (
  samplingSpace: PaintSourceStrokeSamplingSpace,
  stamp: ContactStampMeta,
  docX: number,
  docY: number,
): { readonly u: number; readonly v: number }

/**
 * Evaluate hardness falloff curve alone.
 * normalizedDist = sqrt(lx² + ly²) / radius, inside the unit disk.
 * Returns [0, 1].
 */
export const evalHardnessFalloff = (
  normalizedDist: number,
  hardness: number,
): number
```

### Implementation Strategy

Move the existing private methods from `StrokeCoverageCache` into this module as
standalone exported functions:

1. `evalHardnessFalloff` — extract from the private `hardnessFalloff` function
   (lines 143-160 of stroke-coverage.ts). It's already a pure function.

2. `evalPaintSourceUv` — extract from `sampleAtPixelForStamp` (lines 97-119).
   The PaintSource sampling is separate from the UV computation. Split them:
   the UV computation moves here; the PaintSource sampling stays in
   `paint-source.ts` (callers combine them).

3. `evalTextureAlpha` — extract from `StrokeCoverageCache.sampleTextureAlpha`
   (lines 588-652). This is the most complex piece. The method currently:
   a. Computes UV from mapping mode (document/stroke/stamp)
   b. Applies texture rotation
   c. Samples alpha from asset or procedural sampler

   All of (a)-(c) move here because they depend only on
   `(tex, stamp, docX, docY, lx, ly)`, not on `this`.

4. `evalContactAlpha` — combine `evalHardnessFalloff` × shape-asset alpha ×
   `evalTextureAlpha` × stampOpacity × strokeOpacity.

### Rejection of 'rolling'

`evalTextureAlpha` and `evalPaintSourceUv` both reject `'rolling'` mapping at
the type level — `BrushTextureMapping` includes it but `evalTextureAlpha` only
accepts `'document' | 'per-stroke' | 'per-stamp'`. The lock-time validator in
`brush-coverage-assets.ts` (SUPPORTED_TEXTURE_MAPPINGS) already enforces this.

---

## Part 2: Stateful Accumulator

```typescript
// ----- /packages/core/src/engine/stroke-contact/contact-accumulator.ts -----

/**
 * Per-stroke stateful accumulator. Tracks:
 *   - Stamp metadata list (cumulative distance, tangent, pose)
 *   - Cumulative stroke distance (incremental from stamp positions)
 *   - Sparse coverage tiles (128×128 grid, max-alpha per pixel)
 *   - Dirty tile set for incremental consumption
 * 
 * The accumulator owns no brush-config or PaintSource state — it tracks
 * ONLY path + coverage geometry. Callers supply the stateless evaluator
 * (or evaluate coverage themselves) and write into the accumulator's tiles.
 */
export class ContactAccumulator {
  constructor(
    private readonly documentSize: Size,
    private readonly tileSize: number,
  ) {}

  /** Append stamps, update path state, return metadata for each. */
  appendStamps(stamps: readonly StampCommand[]): ContactStampMeta[] { ... }

  /** Read the computed metadata list. */
  getStampMetadata(): readonly ContactStampMeta[] { ... }

  /**
   * Record a coverage alpha byte at a tile pixel.
   * Callers call this per stamp-pixel after evaluating contact alpha
   * via the stateless evaluator.
   * Returns true if the tile was modified.
   */
  recordCoverage(tileX: number, tileY: number, localIdx: number, alphaByte: number): boolean { ... }

  /** Get the coverage tile at (tileX, tileY), creating if absent. */
  obtainTile(tileX: number, tileY: number): MutableCoverageTile { ... }

  /** Iterate all non-empty tiles. */
  getTiles(): readonly CoverageTile[] { ... }

  /** Get the single tile or null. */
  getTile(tileX: number, tileY: number): CoverageTile | null { ... }

  /** Pull the dirty set since last drain. */
  drainDirtyTiles(): readonly TileCoord[] { ... }

  /** Clear everything (stroke cancel). */
  clear(): void { ... }
}

export type CoverageTile = {
  readonly tileX: number
  readonly tileY: number
  readonly tileSize: number
  readonly alpha: Uint8Array  // [0, 255] per pixel, y-up
}

export type MutableCoverageTile = CoverageTile & { alpha: Uint8Array }
```

### How the Accumulator replaces `StrokeCoverageCache`

`StrokeCoverageCache` currently DOES THREE THINGS:
1. Tracks cumulative distance/tangent (path state)
2. Rasterizes stamps into coverage tiles (coverage)
3. Optionally samples PaintSource and composites inline (color)

Under the new design:
- (1) moves to `ContactAccumulator.appendStamps()` (pure path tracking)
- (2) moves to `ContactAccumulator.obtainTile()` / `recordCoverage()` (storage)
- (3) stays as a **higher-level wrapper** that composes `ContactAccumulator` +
  `ContactEvaluator` + `PaintSource`

The old `StrokeCoverageCache` is **replaced** by:
```typescript
// In stroke-coverage.ts — now a thin orchestration layer

export class PaintSourceCoverageCache {
  private readonly contact = new ContactAccumulator(docSize, tileSize)
  private readonly evaluator: ContactEvaluator  // stateless
  private readonly paint: ResolvedPaintSource
  private readonly samplingSpace: PaintSourceStrokeSamplingSpace
  private readonly constraint: ResolvedRasterConstraint

  addStamps(stamps: readonly StampCommand[]): TileCoord[] {
    const metas = this.contact.appendStamps(stamps)
    for (const stamp of metas) {
      this.rasterizeStampUsingEvaluator(stamp)  // ← uses evalContactAlpha + evalPaintSourceUv
    }
    return this.contact.drainDirtyTiles()
  }

  getColoredTiles(): ColoredStrokeTileRO[] { ... }
  // etc.
}
```

---

## Part 3: How Each Consumer Uses It

### PaintSource Raster (CPU)

**Before:** `StrokeCoverageCache.rasterizeStamp()` — 150 lines of inlined math.

**After:** Loops over pixels, calls `evalContactAlpha()` for coverage, calls
`evalPaintSourceUv()` + `sampleResolvedPaintSourceAtPoint()` for color.

```
for each pixel in stamp bbox:
  coverage = evalContactAlpha(config, stampMeta, docX, docY)
  if coverage <= 0 continue
  uv = evalPaintSourceUv(samplingSpace, stampMeta, docX, docY)
  paintColor = samplePaintSource(paint, uv)
  composite(paintColor * coverage) onto tile
```

### Watercolor Deposit (CPU → GPU)

**Before:** `stampsToWetSplats()` computes tangent+distance, then the GPU shader
re-computes texture UV from scratch.

**After:** 
1. `ContactAccumulator.appendStamps()` produces `ContactStampMeta[]` with
   correct `cumulativeStrokeDistance` and `tangent`.
2. `evalPaintSourceUv()` used for per-stamp PaintSource sampling (stroke/stamp
   mapping).
3. `WetSplatCommand.cumulativeStrokeDistance` / `.tangent` are sourced from
   the accumulator's metadata — no more `WatercolorStampPathState`.

**WatercolorPaintSourceState eliminated.** Its `prevPosition` + `cumulativeDistance`
are exactly what `ContactAccumulator.appendStamps()` already tracks. The watercolor
deposit module creates a `ContactAccumulator` per stroke instead.

```typescript
// Before:
export type WatercolorPaintSourceState = {
  paint, samplingSpace, prevPosition, cumulativeDistance, emitFootprint?
}

// After:
type WatercolorStrokeState = {
  paint: ResolvedPaintSource
  samplingSpace: PaintSourceStrokeSamplingSpace
  contacts: ContactAccumulator  // ← single source of path truth
  emitFootprint?: boolean
}
```

### Live Material (CPU)

**Before:** `LiveMaterialStrokeRuntime` wraps `StrokeCoverageCache`, then
`applyStrokePixel` calls `nearestStamp()` and `strokeProgressAt()` to re-derive
stamp metadata from the cache.

**After:** `LiveMaterialStrokeRuntime` wraps `ContactAccumulator` directly. The
accumulator's `getStampMetadata()` provides the ordered stamp list with correct
cumulative distance. `applyStrokePixel` reads `ContactStampMeta` from the
accumulator's list directly instead of calling `nearestStamp()` — it knows
which stamp wrote this pixel because the accumulator emits metadata per stamp
batch, and the caller processes stamps in order.

The `incoming.a` value in `applyStrokePixel` IS the contact alpha — it comes
from the PaintSource cache's colored tiles, which used `evalContactAlpha()` to
compute coverage. Both ends converge.

### Renderer WebGL (GPU)

**Before:** The renderer snapshots brush coverage assets at `beginActiveStroke`,
then passes bespoke uniform bundles to the deposit shader.

**After:** The `LockedStrokeConfig` carries `resolvedBrushCoverage` for ALL
routes (already does). The renderer uploads the same bundle. The key insight
is that the **stateless evaluator is also the contract for the GPU** — the GLSL
shader in `wet-sources.ts` should be generated from or validated against the
CPU evaluator.

---

## Part 4: GPU/GLSL Shared Definition Source

### Problem

The GLSL in `wet-sources.ts` (`bc_textureUv`, `bc_proceduralAlpha`, `bc_fbm2`,
`bc_valueNoise`, `bc_hash01`, etc.) is a hand-maintained port of the CPU code
in `brush-coverage-assets.ts` and `stroke-coverage.ts`. They must stay in sync.

### Solution: GLSL Code Generation

Introduce a **shared definition source** — the TypeScript implementations in
`brush-coverage-assets.ts` (`sampleProceduralTextureAlpha`, `hash2i`, `fbm2`,
etc.) are marked as the Canonical Source. GLSL is generated from them via a
thin build-time codegen script.

```
packages/core/src/engine/stroke-contact/
  contact-evaluator.ts     ← TypeScript, canonical
  contact-accumulator.ts   ← TypeScript

packages/renderer-webgl/src/shaders/
  contact-shared.glsl.ts   ← generated/synced from contact-evaluator.ts
  wet-sources.ts           ← imports from contact-shared.glsl.ts
  stamp-shader.glsl.ts     ← also imports from contact-shared.glsl.ts
```

The codegen strategy:

```typescript
// packages/renderer-webgl/scripts/gen-contact-glsl.ts
// 
// Reads the TypeScript evaluator functions in contact-evaluator.ts,
// extracts the pure math kernels (hash01, fbm2, smoothstep, fade5,
// valueNoise2, hardnessFalloff, textureUv*), and emits equivalent GLSL.
//
// For procedural texture alpha functions specifically, the codegen
// inlines the switch body from sampleProceduralTextureAlpha into a
// GLSL function bc_proceduralAlpha(int kind, vec2 uv).
//
// This is a one-pass string extraction + GLSL template substitution:
// no full TypeScript AST parse needed. The functions are small and
// self-contained — regex-based extraction of the function body is
// sufficient.  The build script prints a diff warning when the
// generated GLSL changes.

// --- contact-shared.glsl.ts ---
export const CONTACT_SHARED_GLSL = /* glsl */`
// AUTO-GENERATED from packages/core/src/engine/stroke-contact/contact-evaluator.ts
// DO NOT EDIT BY HAND — run 'npm run gen-contact-glsl' to regenerate.

float ce_hash01(vec2 ip) { ... }
float ce_smoothstep(float e0, float e1, float x) { ... }
float ce_fade5(float t) { ... }
float ce_valueNoise(vec2 p) { ... }
float ce_fbm2(vec2 p) { ... }

float ce_hardnessFalloff(float d, float hardness) { ... }
float ce_proceduralAlpha(int kind, vec2 uv) { ... }
vec2 ce_textureUv(int mapping, vec2 docPos, vec2 stampCenter, float strokeDistance, vec2 tangent, vec2 stampLocal, float stampSize, float naturalPeriod, float scale) { ... }
float ce_contactAlpha(vec2 docPos, vec2 stampCenter, float stampSize, float aspect, float rotation, float hardness, float strokeOpacity, float stampOpacity, int shapeKind, sampler2D shapeAsset, int textureKind, int textureMapping, float textureScale, float textureRotation, float textureOpacity, sampler2D textureAsset) { ... }
`
```

The `wet-sources.ts` fragment shader removes its 300-line inline port and
references `ce_textureUv()`, `ce_proceduralAlpha()`, `ce_contactAlpha()` from
the shared GLSL module. The classic stamp shader does the same.

**Verification:** A `compareProceduralAlpha` test that runs the CPU version and
the GPU version over a grid of (kind, u, v) inputs and asserts byte-identical
output (within GPU float precision, ≤ 1/255 difference).

---

## Part 5: Texture Mapping Coordinate Computation

Currently computed in three places:
1. `StrokeCoverageCache.sampleTextureAlpha()` — CPU
2. `bc_textureUv()` in wet-sources.ts (GLSL) — GPU
3. `sampleAtPixelForStamp()` in stroke-coverage.ts (PaintSource, not texture)

Under the new design, all three collapse to one canonical function:

```typescript
// contact-evaluator.ts

/**
 * Compute texture-mapping UV for a brush texture or PaintSource.
 * 
 * This is the single canonical implementation. The GLSL version is
 * generated from this function.
 * 
 * Returns (u, v) in texture-local coordinates (before rotation).
 * The caller applies texture rotation and samples the alpha.
 */
export const evalTextureMappingUv = (
  mapping: 'document' | 'per-stroke' | 'per-stamp',
  stamp: ContactStampMeta,
  docX: number,
  docY: number,
  lx: number,    // stamp-local x (post-inverse-rotation)
  ly: number,    // stamp-local y
  period: number, // natural period × scale
): { readonly u: number; readonly v: number } => {
  switch (mapping) {
    case 'document': {
      const p = Math.max(1e-6, period)
      return { u: docX / p, v: docY / p }
    }
    case 'per-stroke': {
      const p = Math.max(1e-6, period)
      const dx = docX - stamp.position.x
      const dy = docY - stamp.position.y
      const along = stamp.cumulativeStrokeDistance +
        (dx * stamp.tangent.dx + dy * stamp.tangent.dy)
      const perp = -dx * stamp.tangent.dy + dy * stamp.tangent.dx
      return { u: along / p, v: perp / p }
    }
    case 'per-stamp': {
      const p = Math.max(1e-6, period * Math.max(1, stamp.size))
      return { u: lx / p + 0.5, v: ly / p + 0.5 }
    }
  }
}
```

The `period` for brush textures is:
- Asset textures: `alpha.width` (the natural pixel dimension)
- Procedural textures: `PROCEDURAL_TEXTURE_NATURAL_PERIOD` (64 doc pixels, constant)

For PaintSource sampling, the `period` doesn't apply — `evalPaintSourceUv` returns
raw document/stroke/stamp coordinates that the PaintSource samples directly.

---

## Part 6: cumulativeStrokeDistance / Tangent Tracking

### Current duplication

| Module | Class/Type | Fields |
|--------|-----------|--------|
| stroke-coverage.ts | `StrokeCoverageCache` | `cumulativeDistance`, `lastEmittedPosition` |
| watercolor-deposit.ts | `WatercolorPaintSourceState` | `prevPosition`, `cumulativeDistance` |
| watercolor-deposit.ts | `WatercolorStampPathState` | `prevPosition`, `cumulativeDistance` |

### Unification

`ContactAccumulator.appendStamps()` is the single path tracker. Both watercolor
states are eliminated:

```typescript
// Before (watercolor-deposit.ts):
const paintSourceState = {
  paint, samplingSpace, prevPosition, cumulativeDistance, emitFootprint?
}
const stampPathState = {
  prevPosition, cumulativeDistance
}

// After (watercolor-deposit.ts):
const contacts = new ContactAccumulator(documentSize, TILE_SIZE)
// ... on each stamp batch:
const metas = contacts.appendStamps(stamps)
// metas[i].cumulativeStrokeDistance and metas[i].tangent are
// already correct — use them directly.
```

The `ContactStampMeta` returned by `appendStamps` carries `cumulativeStrokeDistance`
and `tangent` — the exact values the watercolor deposit puts into `WetSplatCommand`.

### Tangent derivation rule (unchanged)

```
first stamp of stroke:  tangent = (1, 0), cumulativeDistance = 0
subsequent stamps:      tangent = normalize(current - previous),
                        cumulativeDistance = prevDistance + |current - previous|
```

Moved from `StrokeCoverageCache.recordStampMetadata()` into
`ContactAccumulator.appendStamps()` as-is.

---

## Part 7: Relationship with StrokeCoverageCache

### Keep or Replace?

**Replace.** The old `StrokeCoverageCache` class becomes a thin orchestration
wrapper over `ContactAccumulator` + stateless evaluator + PaintSource. The
external interface (`addStamps`, `getColoredTiles`, `drainDirty`, etc.) stays
the same — the engine's callers don't change. The internal implementation
delegates to the shared evaluator.

### Migration Path

```
Phase 0 (this plan):  Define ContactAccumulator + ContactEvaluator interfaces.
                       Implement them by extracting from StrokeCoverageCache.
                       No behavior change.

Phase 1:              Refactor StrokeCoverageCache to delegate to
                       ContactAccumulator + ContactEvaluator.
                       StrokeCoverageCache becomes PaintSourceCoverageCache.

Phase 2:              Refactor watercolor-deposit.ts to use ContactAccumulator
                       directly instead of WatercolorPaintSourceState/
                       WatercolorStampPathState.

Phase 3:              Refactor live-material-stroke.ts to use
                       ContactAccumulator.getStampMetadata() directly.

Phase 4:              Codegen GLSL from contact-evaluator.ts.
                       Replace bc_* functions in wet-sources.ts with
                       generated contact-shared.glsl.ts.

Phase 5:              Delete the duplicated GLSL and the old state types.
```

---

## Part 8: Tile Output Format

The accumulator's tile format stays identical to the current `StrokeCoverageTile`
— 128×128 `Uint8Array` rows in y-up order (row 0 = bottom of tile). The
renderer's `previewPaintSourceStrokeTiles` and `writeLayerTile` both already
expect this format. No renderer changes needed.

The `ContactAccumulator` tile interface:

```typescript
export const COVERAGE_TILE_SIZE = 128

export type CoverageTileRO = {
  readonly tileX: number
  readonly tileY: number
  readonly tileSize: number
  readonly alpha: Uint8Array  // [0, 255] per pixel, y-up
}

export type TileCoord = {
  readonly tileX: number
  readonly tileY: number
}
```

---

## Part 9: File Layout

```
packages/core/src/engine/stroke-contact/
  contact-evaluator.ts       ← pure functions (canonical math)
  contact-accumulator.ts     ← path tracking + tile storage
  coverage-tile.ts           ← tile types
  index.ts                   ← re-exports

packages/core/src/engine/operations/
  stroke-coverage.ts         ← becomes PaintSourceCoverageCache (thin wrapper)
  watercolor-deposit.ts      ← uses ContactAccumulator directly
  brush-coverage-assets.ts   ← unchanged (resolves assets at lock time)

packages/renderer-webgl/src/shaders/
  contact-shared.glsl.ts     ← generated from contact-evaluator.ts
  wet-sources.ts             ← imports contact-shared.glsl.ts
  stamp-shader.glsl.ts       ← imports contact-shared.glsl.ts (future)

packages/renderer-webgl/scripts/
  gen-contact-glsl.ts        ← build-time codegen script
```

---

## Part 10: Lock-Time Resolution (already done)

`resolvedBrushCoverage` on `LockedStrokeConfig` is already populated for all
routes (PaintSource, watercolor, live material). The contact evaluator receives
this bundle directly — it never re-resolves assets. Asset resolution stays in
`brush-coverage-assets.ts` as-is.

The `ContactConfig` type takes `ResolvedBrushCoverage`:

```typescript
export type ContactConfig = {
  readonly strokeOpacity: number
  readonly hardness: number
  readonly brushCoverage: ResolvedBrushCoverage
}
```

No lock-time changes needed.

---

## Part 11: Test Strategy

1. **evalContactAlpha** — parameterized test over a grid of (stamp config, doc
   pixels). Assert output matches the current `StrokeCoverageCache.rasterizeStamp`
   output for the same inputs. This is the behavioral equivalence test.

2. **evalTextureMappingUv** — per-mapping-mode assert that UV values match
   the current `sampleTextureAlpha` UV computation for random (stamp, docX, docY).

3. **ContactAccumulator** — assert that `appendStamps` produces the same
   `cumulativeStrokeDistance` and `tangent` values as `StrokeCoverageCache.recordStampMetadata`.

4. **GLSL codegen** — run both CPU and GPU procedural alpha samplers over a
   64×64 grid for every texture kind; assert per-pixel difference ≤ 1/255.

5. **Integration** — the existing `watercolor-paint-source.test.ts` and
   `watercolor-deposit.test.ts` already exercise the full pipeline. Run them
   before and after the refactor; assert byte-identical output for the same
   stamp inputs.

---

## Summary of Opinionated Decisions

| Decision | Rationale |
|----------|-----------|
| Stateless evaluator first, accumulator second | The math kernel is the canonical source; state tracking is orchestration. This lets GPU and CPU share the kernel. |
| Replace StrokeCoverageCache entirely | Wrapping it leads to double-dispatch confusion. Better to extract the pure kernel and rebuild the orchestration. |
| WatercolorPaintSourceState eliminated | Its path tracking is exactly what ContactAccumulator does. Removing it eliminates the duplication at root. |
| GLSL codegen from TypeScript | Hand-maintained GLSL ports are a known failure mode. The codegen is a one-time build step that eliminates divergence. |
| evalTextureMappingUv is the single UV function | Currently there are THREE UV-computation functions (CPU texture, CPU paint-source, GPU texture). One function for all mapping modes, shared by both texture and paint-source callers. |
| Tile format unchanged (128×128 Uint8, y-up) | The renderer already consumes this format. Changing it would cascade across 5+ modules. Zero benefit. |
| Rolling mapping still rejected at lock time | Already correct. The evaluator doesn't even accept rolling in its type signature — it's excluded at validation time. |
