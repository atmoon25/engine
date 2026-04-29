# Paint Application Pipeline

This is the canonical architecture document for every operation in the
engine that applies visible paint to a layer. Brush strokes, bucket
fills, region fills, and selected-region brushing all share one model;
future work — selections, alpha lock, stencils, blend modes, GPU
backends — slot into the same model without redefining it.

## 1. Purpose

The engine ships one unifying model for every paint operation:

```
Paint Operation = Coverage × PaintSource × Constraint × Composite × History
```

Every operation that puts visible pixels into a layer answers the same
five questions:

* **Coverage** — *where* and *how strongly* does this operation touch
  the document?
* **PaintSource** — *what* visible content (color / gradient / pattern
  / image) appears through that coverage?
* **Constraint** — *where is this operation allowed* to apply?
* **Composite** — *how* does the source paint combine with the
  existing layer pixels?
* **History** — *what changed*, and how do undo / redo restore it?

Plus one cross-cutting rule:

* **Preview = Final.** Whatever the user sees mid-operation is what
  commits at finalize, byte-for-byte.

This single model covers:

* brush strokes (`docs/paint-source-strokes.md`)
* bucket / flood fills (`docs/fill-operations.md`)
* region fills (`docs/region-maps.md`)
* selected-region / coloring-page brushing
  (`docs/coloring-page-region-demo.md`)
* future selections / alpha lock / stencil constraints
* future blend modes, material composites, GPU sampling backends

If a feature can't be expressed as `Coverage × PaintSource × Constraint
× Composite × History`, it doesn't belong in the paint pipeline.

## 2. Core model

### Coverage

> Where, and how strongly, does the operation touch the document?

Coverage is a per-pixel alpha / strength field. It carries no color.

Examples:

* brush stamp / raster coverage (analytic disc, hardness falloff)
* custom tip / shape alpha (`shape.kind: 'custom'`)
* brush texture alpha (`texture.kind: 'grain' | 'paper-grain' | 'chalk'
  | 'crayon' | 'weave' | 'canvas' | 'dots' | 'speckle' | 'sponge' |
  'hatch' | 'crosshatch' | 'custom'`)
* flood-fill traversal area (`fillAtPoint`)
* region mask coverage (`fillRegion`, `fillRegionAtPoint`)
* future selection masks
* future alpha-lock masks

**Coverage carries alpha / strength, not color.** Custom tips and
brush textures fold into per-pixel coverage before the PaintSource is
sampled. Fills generate coverage from a traversal algorithm or a
region map instead of from a brush.

### PaintSource

> What visible content appears through the coverage?

PaintSource owns visible color and content. It is the single canonical
input for "what color is this paint?" — there is no parallel `color`
input on any operation.

Variants in the live engine (`packages/core/src/types/fill.ts`):

* `{ kind: 'solid', color }`
* `{ kind: 'linear-gradient', from, to, stops, … }`
* `{ kind: 'radial-gradient', center, radius, stops, … }`
* `{ kind: 'rainbow-gradient', from, to, … }`
* `{ kind: 'procedural-pattern', pattern, foreground, … }`
* `{ kind: 'image-pattern', imageId, … }`

**A plain picked color is `PaintSource.kind = 'solid'`.** The host's
color-picker UI is fine; the host wraps the selected color into a
solid PaintSource at the engine boundary. PaintSource is not an
"advanced" alternative to color — it is the only color input the
engine accepts.

#### Dynamic PaintSource brushes

The same canonical PaintSource primitives express **stroke-time color
dynamics** when paired with a `paintSamplingSpace`:

* `paintSamplingSpace: 'document'` — sample at the document-space
  pixel position (canvas-fixed paint).
* `paintSamplingSpace: 'stroke'` — sample at stroke-local
  `(cumulativeDistance + tangentProj, perpendicularProj)`. Pattern
  flows along the stroke.
* `paintSamplingSpace: 'stamp'` — sample at stamp-local
  `(pixel - stampCenter)`. Pattern repeats centered on every dab.

This is how the engine builds presets like *Rainbow Trail* (rainbow
PaintSource + stroke sampling), *Two-Tone Marker* (left/right
gradient + stamp sampling), *Edge Highlight* (radial gradient +
stamp sampling), and *Candy Stripe* (repeating linear gradient +
stroke or stamp sampling). They are PaintSource configurations, not
new kinds — see `docs/paint-source-strokes.md` § *Dynamic
PaintSource brushes* for the full preset catalogue and authoring
guidance.

### Constraint

> Where is this operation allowed to apply?

Constraint clips or gates the operation. It is **not** the same as
coverage:

* Coverage answers *did the operation touch this pixel?*
* Constraint answers *is the operation allowed to write to this
  pixel?*

Variants in the live engine (`packages/core/src/types/constraint.ts`):

* `{ kind: 'none' }` — identity / fast path
* `{ kind: 'mask-inline', source, mode }` — host-supplied buffer,
  copy-owned by the engine on resolve
* `{ kind: 'mask-ref', maskId, mode }` — engine-registered
  `MaskAsset` referenced by id
* `{ kind: 'alpha-lock' }` — reserved; resolves to
  `unsupported_feature` in v1
* selected coloring-page region (constraint flavour of region maps)
* future selections, stencils

`mode: 'inside' | 'outside'` flips whether mask-allowed pixels or
mask-blocked pixels are writable. See `docs/constraints.md` for the
full surface.

### Composite

> How does source paint combine with existing layer pixels?

Composite turns *masked source paint* into *new layer pixels*.

Currently supported:

* `source-over` (the default for every PaintSource operation; the
  layer keeps its existing alpha math)
* `destination-out` for erase strokes (coverage-only, no PaintSource)
* the renderer's optimized GPU stamp shader for solid paint on plain
  analytic brushes — same semantic result as the CPU path

Future-compatible (not implemented today; do not depend on them):

* additional blend modes (multiply, screen, …)
* explicit `destination-out` exposed as a generic composite mode
* material simulation hooks (acrylic / oil / smudge)
* watercolor PaintSource integration (Phase 1 + Phase 2 + Phase 2B
  shipped: every resolved PaintSource kind — solid, linear / radial /
  rainbow gradient, procedural / image pattern — is consumed as the
  initial pigment deposit by the wet pipeline; per-stamp K is
  back-solved from the sampled color via single-constant K-M when the
  paint is non-solid. Phase 2 lets brush textures / custom-tip
  modulate deposit mass per pixel across the splat footprint, gated
  on `supportsTexturedWetSplatDeposit`. Phase 2B unlocks
  `paintSamplingSpace: 'stamp'` for non-solid PaintSource via a
  per-stamp pigment footprint sampled per fragment in the wet-deposit
  shader, gated on `supportsPerPixelWetPaintSourceDeposit`. Phase 3
  will add paper / document texture absorbency. See *Watercolor as a
  Material* below.)

### Preview

> What does the user see before commit / finalize?

**Preview and final must share the same semantic pixels.** This is a
hard rule, not a goal.

Concretely for PaintSource strokes (`packages/core/src/engine/operations/paint-source-stroke.ts`):

* the engine rasterizes coverage on the CPU, samples the resolved
  PaintSource through it, and stores **colored preview tiles**
  (RGBA8, tile-grid-aligned to the engine's 128×128 history tile
  size);
* the renderer's `previewPaintSourceStrokeTiles(strokeId, tiles)`
  receives those exact bytes for live overlay;
* `finalizeStroke` commits the **same** colored bytes into the layer
  via `writeLayerTile`.

There is no second compute path. There is no per-stamp "approximate"
preview that gets recolored at pen-up. If preview and final ever
diverge, the implementation is wrong.

Fills do not need a separate preview — they commit synchronously in
one operation — but the same parity rule applies to any future
preview surface.

### History

> What changed, and how can it be undone / redone?

Every operation produces at most **one** history entry, written as
tile-local before/after deltas:

* strokes: tile-local read-before / source-over / write-after at
  finalize, comparing AFTER vs BEFORE byte-for-byte and dropping the
  entry if no tile changed;
* fills: a single `paint_raster_tile_delta` entry covering the
  affected tiles within the dirty bounds; gradient / pattern / image
  fills use a post-fill tile-equality check to suppress no-op entries
  rather than the cheap solid seed-color short-circuit.

Undo restores the captured BEFORE pixels for the affected tiles; redo
restores AFTER. There is no full-document layer read at any stage.

## 3. Operation flows

### Brush stroke

```
brush shape / custom tip / brush texture
    → BrushCoverageMask
    × PaintSource
    × Constraint
    × Composite (source-over)
    → colored preview tiles (RGBA8)
    → commit / history tiles
```

* Brush texture and custom tip alpha modify **coverage only**. They
  never supply RGB.
* PaintSource supplies color. Solid PaintSource may take the
  optimized GPU stamp shader; non-solid PaintSource and
  coverage-affecting brush features (custom tip / texture) route
  through the masked-source CPU path.
* Texture mapping (`document` / `per-stroke` / `per-stamp`) affects
  coverage **sampling coordinates only**. It does not touch color.
* Preview / final parity is required. The same colored tiles flow to
  the renderer's preview API and into the layer at finalize.

### Bucket / flood fill

```
flood-fill traversal (FillTuning, gap-close / edge-expand /
                      speckle-cleanup polish passes)
    → FillCoverage (set of selected pixels)
    × PaintSource
    × Constraint  (FillConstraint, normalized to RasterConstraint)
    × Composite (source-over)
    → commit / history tiles
```

* A "color bucket" is a solid PaintSource fill. A gradient / pattern /
  image bucket is the same pipeline with a non-solid PaintSource.
* Polish passes (gap closing, edge expansion, speckle cleanup)
  reshape coverage. They do not change PaintSource semantics.
* The same `RasterConstraint` shape strokes use clips fills too —
  legacy `alpha-mask` / `binary-mask` constraint shapes are
  normalized to `mask-inline` at the public boundary.

### Region fill

```
RegionMap (uint8 / uint16) → selected region id
    → RegionCoverage (when fill drives off the region map)
       OR
    → Constraint     (when a stroke / fill is gated to a region)
    × PaintSource
    × Composite (source-over)
    → commit / history tiles
```

Region systems are dual-use:

* `engine.fillRegion({ regionMapId, regionId, paint })` and
  `engine.fillRegionAtPoint({ regionMapId, point, paint })` use the
  region map **as the coverage** — every pixel matching `regionId`
  receives the PaintSource sample.
* Coloring-page brushing uses the region map's selected region (or an
  expanded mask derived from it) **as the constraint** — the brush's
  own coverage stamps in, but only within the selected region.

### Coloring page / selected-region brush

```
BrushCoverageMask
    × PaintSource
    × SelectedRegionConstraint (mask-ref to a host-cached expanded
                                 mask of the picked region)
    × Composite (source-over)
    → preview / commit
```

* The black line-art overlay is a **demo / host concern** — it sits
  above the engine stage as an HTML canvas and never enters the
  paint layer. The engine does not know about "the line art."
* Region lock is a **constraint**. Strokes route through
  `getStrokeConstraint()`; bucket fills route through `getConstraint()`
  so toggling the brush lock off does not free bucket fills to flood
  the document. See `docs/paint-source-strokes.md` and
  `docs/paint-source-qa.md` for the regression tests guarding this
  split.

## 4. PaintSource vs brush texture

Two of the most-confused stages of the pipeline live in different
slots and have different jobs:

```
PaintSource    = what visible color / gradient / pattern / image appears
brush texture  = how the coverage is broken up (alpha only)
```

Examples:

```
solid red + weave        = red PaintSource through weave coverage
rainbow + chalk          = rainbow PaintSource through chalk coverage
image pattern + sponge   = image PaintSource through sponge coverage
solid red + custom tip   = red PaintSource through a custom-shape coverage
```

Engine rules:

* **Brush texture is coverage-only.** It modulates per-pixel alpha; it
  never supplies RGB.
* **Custom tip / shape alpha is coverage-only.** RGB channels in a
  custom-tip RGBA asset are ignored — color always comes from the
  PaintSource.
* **PaintSource owns color.** There is no operation-level `color`
  parallel to PaintSource. Solid color is `PaintSource.kind = 'solid'`.

Hosts may combine PaintSource and brush texture into product-facing
presets like "Chalky Rainbow", "Galaxy Sponge", or "Crayon Stripes."
The engine keeps the two concerns separate so hosts can build either
simple presets or fine-grained controls.

The full per-pixel coverage formula (from
`docs/paint-source-strokes.md`):

```
coverage = geometricCoverage   // hardness × aspect × rotation
         × shapeAlpha          // custom tip / shape mask, if any
         × textureAlpha        // brush grain / texture, if any
         × stampOpacity
         × strokeOpacity
sampledColor = sample(PaintSource, samplePoint)
finalPreviewPixel = sampledColor × coverage
```

## 4a. Watercolor as a Material

> **Phase 1 + Phase 2 + Phase 2B + Phase 3 of making watercolor
> first-class.**
> This section documents the contract that landed when watercolor
> began consuming PaintSource as the initial pigment deposit (Phase
> 1), when brush texture / custom-tip began modulating wet deposit
> mass (Phase 2), when PaintSource pigment K became evaluable per
> pixel inside a stamp footprint (Phase 2B), and when paper /
> surface texture became a first-class material input that decides
> how the canvas receives and moves pigment after deposit (Phase 3).

**Phase 1 / 2 / 2B / 3 in one sentence.** Watercolor lets brush
texture / custom-tip modulate deposition AND PaintSource pigment
vary per pixel across a stamp footprint AND a host-registered
paper / surface texture decide how the canvas receives, holds,
resists, and moves the resulting pigment / water. PaintSource
defines the initial pigment color. Brush texture / custom-tip
defines deposit coverage / mass through the brush. Paper texture
defines how the surface receives and moves pigment / water.
Watercolor material defines bleed / diffusion / mixing / drying.

**Phase 1 / 2 / 2B / 3 support matrix:**

| Feature                                | Watercolor support |
| -------------------------------------- | ------------------ |
| solid PaintSource                      | yes                |
| document PaintSource sampling          | yes                |
| stroke PaintSource sampling            | yes                |
| stamp PaintSource sampling             | yes — per-pixel K via the wet-deposit shader sampling a per-stamp pigment atlas. Two-tone / tri-color / rainbow inside one footprint, edge-highlight pigment. Gated on `RendererCapabilities.supportsPerPixelWetPaintSourceDeposit`. |
| procedural brush texture (`grain` / `chalk` / `weave` / `canvas` / `dots` / …) | yes — per-pixel mass modulation across the splat footprint |
| custom RGBA tip mask (`shape.kind === 'custom'`) | yes — alpha sampled into stamp-local UV |
| custom RGBA texture asset (`texture.kind === 'custom'`) | yes — alpha sampled with the texture's mapping |
| rolling texture mapping                | no — the renderer's rolling sampler is bound to classic stamps and would diverge from the wet deposit's UV space |
| asset-backed paper / surface texture   | yes — host registers an RGBA height-map via `engine.registerPaperTexture`; layer references it via `materialParams.paperId`; sampled in document coordinates by the wet-sim shaders. Gated on `RendererCapabilities.supportsWatercolorPaperTexture`. |
| procedural paper texture               | yes — current paper assets in the demo are deterministic procedural value-noise; the registry is asset-backed (RGBA bytes), so a host can supply procedural-or-photographic source equally. |
| paper affects initial deposit          | yes — `paperGrainStrength` in the wet-deposit shader multiplies paper height into per-pixel deposit mass (rough paper → broken / toothy deposits, smooth paper → flat). |
| paper affects diffusion / spread       | yes — `paperTooth` contrast-stretches the paper height in the capillary shader so peaks resist flow and troughs channel water + pigment. |
| paper affects granulation              | yes — `granulation` (per-brush) sediments pigment in paper troughs at the wet front, on top of the per-pigment-preset baseline. |
| paper affects wetness seed             | no — the wet seed pass reads pigment-mass deltas only; paper-fixed wetness seeding is Phase 4 polish. |

Capability flags:

- `supportsTexturedWetSplatDeposit` — Phase 2 brush texture / custom-
  tip modulation. The engine refuses textured / custom-tip watercolor
  strokes when missing.
- `supportsPerPixelWetPaintSourceDeposit` — Phase 2B per-pixel
  pigment K. The engine refuses non-solid watercolor strokes with
  `paintSamplingSpace: 'stamp'` when missing — accepting them would
  collapse the footprint to a constant K, the silent fallback the
  spec forbids.
- `supportsWatercolorPaperTexture` — Phase 3 paper / surface texture.
  The engine refuses watercolor strokes whose layer requests a
  registered paper id with non-zero `paperGrainStrength` when
  missing. Paper-disabled watercolor (the sentinel `paperId: 'none'`
  OR `paperGrainStrength === 0` OR a `paperId` the host never
  registered) never requires the capability and behaves exactly
  like the Phase 1/2/2B baseline regardless of renderer support.

Watercolor is a material behavior, not a PaintSource.

PaintSource defines the initial pigment distribution:

* solid pigment
* linear / radial / rainbow gradient pigment
* procedural / image pattern pigment where supported

Watercolor consumes that pigment deposit and applies watercolor
behavior — bleed, diffusion, edge pooling, granulation, drying —
according to the current material implementation (the wet-simulation
module + the renderer's K-M deposit and tick passes).

The mental model:

```
Coverage × PaintSource × Constraint
  → Initial pigment / water deposit
  → Watercolor material behavior
  → Composite / history
```

PaintSource = starting pigment / color distribution.
Watercolor material = how that pigment moves, bleeds, mixes, dries,
and settles. PaintSource does not replace watercolor; PaintSource
*feeds* watercolor.

### How watercolor strokes route

A stroke is treated as watercolor when **both** conditions hold:

* the brush declares `material.family === 'watercolor'`, and
* the target layer is a `material_raster` layer with
  `materialFamily === 'watercolor'`.

Either side missing → the stroke falls back to the regular
stamp / masked-source pipeline. (A watercolor brush on a non-
watercolor layer with **non-solid** PaintSource rejects with
`unsupported_feature` — without the wet pipeline the non-solid
PaintSource would silently collapse to a single-color stamp, and
the engine doesn't do silent fallbacks.)

### How PaintSource is consumed at deposit time

The wet pipeline does not run on the masked-source CPU coverage
path. Instead, `engine/operations/watercolor-deposit.ts` converts
each `StampCommand` into a `WetSplatCommand` and:

* **Solid PaintSource** uses the per-stroke K/S derived from the
  brush's `pigmentKS` preset (calibrated presets like `'ultramarine'`
  keep their authored K/S; `'custom-rgb'` derives K/S from the
  resolved paint's representative color). The K/S is pre-divided by
  S so the renderer's S=1 deposit shader reproduces the calibrated
  reflectance. This is byte-stable with the previous solid-paint
  behaviour.
* **Non-solid PaintSource** samples the resolved PaintSource at each
  stamp's deposit position (per `paintSamplingSpace`) and
  back-solves K from the sampled sRGB color via single-constant
  Kubelka–Munk (`ksFromReflectance(srgbToLinearTriplet(sampled))`).
  The per-stamp K replaces the per-stroke K; staining and
  granulation from the brush's `pigmentKS` preset still apply per
  stroke. The result is a wet splat stream where each splat carries
  per-stamp K — gradient / rainbow / pattern PaintSources reach the
  wet pipeline as varying absorption, not as a single representative
  color. Sampled alpha is folded into per-stamp coverage weight so
  partially transparent PaintSource samples deposit proportionally
  less mass.

### Sampling spaces

| `paintSamplingSpace` | Watercolor support | Behaviour                                                                    |
| -------------------- | ------------------ | ---------------------------------------------------------------------------- |
| `document`           | ✓                  | Sample the resolved paint at the stamp's document-space position. Per-stamp K. |
| `stroke`             | ✓                  | Sample at `(cumulativeStrokeDistance, 0)` so the pattern walks along the path. Per-stamp K. |
| `stamp`              | ✓ (Phase 2B)       | Per-pixel K. Engine pre-rasterizes a per-stamp pigment footprint (32×32 RGBA8 in stamp-local UV); renderer atlases the footprints and the wet-deposit shader samples per fragment. Two-tone / tri-color / rainbow inside one footprint, edge-highlight pigment. Gated on `supportsPerPixelWetPaintSourceDeposit` — the engine rejects non-solid + `'stamp'` when the renderer cannot honour it. |

Solid PaintSource accepts every sampling space (the result is
spatially constant — sampling space is moot).

### Constraints

For Phase 1, constraint behaviour for watercolor is:

* **Initial deposit is clipped by the constraint.** The renderer's
  wet-deposit shader multiplies the mask into pigment mass at
  deposit time (advertised via
  `RendererCapabilities.supportsConstrainedWetStrokes`), so no
  pigment lands outside the mask on the deposit pass. The engine
  refuses to begin a constrained watercolor stroke if the renderer
  does not advertise this capability.
* **Diffusion behaviour after deposit is unchanged.** Whether
  capillary spread, edge bloom, or backruns honour the constraint
  is the renderer's call — Phase 1 does not change existing
  watercolor diffusion semantics.

### Preview / final / history

* The wet pipeline owns the visible deposit; there is no
  `previewPaintSourceStrokeTiles` overlay for watercolor strokes
  (those are the masked-source CPU path's signal that preview ==
  final). Watercolor preview is whatever the renderer's wet
  display surface shows.
* `finalizeStroke` does not bake pigment into the layer texture in
  Phase 1 — pigment continues accumulating in the renderer's
  pigmentA texture so subsequent strokes mix via Kubelka–Munk
  across stroke boundaries.
* History entries for wet strokes are tile-delta no-ops in Phase 1;
  proper wet keyframe undo is gated on Phase 3 of the watercolor
  polish work and is unrelated to PaintSource integration.
* Cancel discards wet state for the layer.

### Examples

```ts
// Rainbow watercolor trail — pigment color walks along the stroke.
engine.beginStroke({
  brushId: watercolorBrushId,
  toolMode: 'draw',
  layerId,
  paint: {
    kind: 'rainbow-gradient',
    from: { x: 0, y: 0 },
    to: { x: 256, y: 0 },
    repeat: 'repeat',
    alpha: 1,
  },
  paintSamplingSpace: 'stroke',
}, beginEvent)

// Two-tone watercolor — gradient sampled in document space; each
// stamp picks up the colour at its document position before the wet
// material decides how it bleeds.
engine.beginStroke({
  brushId: watercolorBrushId,
  toolMode: 'draw',
  layerId,
  paint: {
    kind: 'linear-gradient',
    from: { x: 0, y: 0 },
    to: { x: 256, y: 0 },
    stops: [
      { offset: 0, color: blue },
      { offset: 1, color: pink },
    ],
  },
  paintSamplingSpace: 'document',
}, beginEvent)
```

### Phase 2 — brush texture / custom-tip deposit

Phase 2 lets the brush's coverage shape modulate watercolor deposit
mass per pixel inside each splat footprint. Procedural textures
(`grain`, `paper-grain`, `chalk`, `crayon`, `weave`, `canvas`,
`dots`, `speckle`, `sponge`, `hatch`, `crosshatch`) and custom RGBA
tip / texture assets are honored by the renderer's wet-deposit
shader using the same mapping math the masked-source CPU rasterizer
applies for paint_raster strokes — so a brush feels the same on a
watercolor layer as on a paint_raster layer.

Coverage-only contract: brush texture / custom tip affects deposit
**mass**, not RGB. PaintSource is still the canonical color model.

The effective per-pixel deposit mass is, conceptually:

```
mass = stampOpacity
     × analyticFalloff (hardness)
     × paperHeight (paper grain)
     × brushShapeAlpha (custom tip silhouette, if any)
     × brushTextureAlpha (procedural / custom texture, if any)
     × PaintSourceAlpha (per-stamp, or per-pixel under Phase 2B)
     × flow
     × pigmentLoad
     × depositRate
     × maskAmount (raster constraint, if any)
```

`brushShapeAlpha` and `brushTextureAlpha` are gated on
`RendererCapabilities.supportsTexturedWetSplatDeposit`. Mappings
`'document'`, `'per-stroke'`, and `'per-stamp'` are accepted;
`'rolling'` rejects at lock time, same as the masked-source PaintSource
path. Each `WetSplatCommand` carries a `cumulativeStrokeDistance`
and unit `tangent` so `'per-stroke'` UVs flow continuously along the
path even across `appendInput` batches.

### Phase 2B — per-pixel PaintSource pigment

Phase 2B unlocks `paintSamplingSpace: 'stamp'` for non-solid
PaintSource by letting the wet-deposit shader evaluate pigment at
each fragment instead of once per stamp.

Mechanism:

1. The engine, at lock time, decides whether the stroke needs per-
   pixel pigment — `paintSamplingSpace === 'stamp'` AND non-solid
   resolved PaintSource AND
   `supportsPerPixelWetPaintSourceDeposit`.
2. For every emitted `WetSplatCommand`, the engine pre-rasterizes a
   `32×32` RGBA8 buffer (`PIGMENT_FOOTPRINT_RESOLUTION`) carrying
   the resolved PaintSource sampled at every pixel of the stamp
   footprint, in stamp-local UV. The CPU sampler used is the same
   `sampleResolvedPaintSourceAtPoint` the masked-source path uses
   — preview / final / wet stay byte-coherent.
3. The renderer packs all footprints in a batch into a single tall
   RGBA8 atlas (`tile × tile × splats.length` rows) and uploads it
   to a transient texture.
4. The wet-deposit fragment shader, when the atlas is bound, samples
   it at `(stamp-local UV.x, (splatIdx + UV.y) / batchCount)` and
   back-solves K per fragment via single-constant Kubelka–Munk
   (`K = (1 - R)² / 2R` after sRGB → linear conversion). Per-fragment
   sampled alpha multiplies the per-stamp mass.
5. Solid PaintSource never gets a footprint — its per-stamp K is
   spatially constant and the existing fast path through `kmColor`
   is byte-stable and cheaper. Phase 2B narrows footprint emission
   to `paintSamplingSpace === 'stamp'` so `'document'` and
   `'stroke'` strokes don't pay CPU rasterization cost they don't
   need.

Brush texture / custom-tip (Phase 2) and per-pixel pigment (Phase
2B) compose: the shader multiplies per-pixel coverage alpha into
per-pixel mass and uses per-pixel K. A "two-tone watercolor on
toothy paper" preset combines both.

### What Phase 2 / 2B explicitly do NOT change

* **Watercolor is still not a PaintSource kind.** It is a material
  behaviour, applied after the PaintSource pigment is deposited. The
  PaintSource union remains the canonical color model.
* **`'document'` and `'stroke'` sampling stay per-stamp K.** Per-
  stamp sampling is byte-stable for those modes; per-fragment K
  would only repeat work without changing visible output.

### Phase 3 — paper / surface texture

Paper texture is a **material / surface** input. It is **not**
PaintSource. It is **not** brush texture.

```
PaintSource    = pigment color (the brush deposits pigment;
                 PaintSource decides which pigment).
Brush texture  = how that pigment is deposited through the brush
                 (coverage / mass per pixel, dabs vs grain vs chalk).
Paper texture  = how the surface receives, holds, resists, and
                 moves that pigment after deposit (deposit mass
                 modulation, capillary channelisation, granulation).
Watercolor     = bleed / diffusion / mixing / pooling / drying that
                 acts on the deposited pigment + water under the
                 paper's influence.
```

#### Engine model

Paper texture lives at **layer / surface scope**, never on the brush:

* `WatercolorLayerParams.paperId: string` — the host-registered
  paper key, or the sentinel `'none'` (`WATERCOLOR_PAPER_NONE`) to
  opt out.
* `WatercolorLayerParams.paperScale: number` — frequency multiplier
  on the paper-texture sampling UV.
* `WatercolorLayerParams.absorbency: number` — sheet-scope absorbency
  knob (existing field; documented in this section for completeness).

Brush-side knobs continue to control how strongly the brush
*responds* to the layer's paper:

* `WatercolorParams.paperGrainStrength: number (0..1)` — deposit
  mass × paper height contribution. 0 disables paper modulation
  entirely (Phase 1/2/2B baseline preserved).
* `WatercolorParams.paperTooth: number (0..1)` — capillary flow
  channelisation: peaks resist, troughs channel.
* `WatercolorParams.granulation: number (0..1)` — sedimenting
  deposit at the wet front, where pigment falls out of suspension
  into paper valleys.

A watercolor layer with `paperId: 'cold-press-140'` is "cold press
paper"; another layer with `paperId: 'rough-300'` is rough paper.
The layer owns the paper identity; brushes carry their own
response curve.

#### Registry

Paper textures live in a **dedicated** engine registry, distinct
from brush textures, because paper is a property of the surface:

```ts
engine.registerPaperTexture(paperId, source)   // upsert
engine.releasePaperTexture(paperId)
```

`source` is a `BrushTextureSource` (RGBA pixels / ImageBitmap /
ImageData; the R channel carries the height field, 0 = valley,
1 = peak). The engine takes a defensive copy of RGBA pixel buffers
at register time so host mutation after the call doesn't reach the
GPU. The renderer mirror is `DrawingRenderer.registerPaperTexture`
/ `releasePaperTexture` (optional methods; renderers that don't
implement paper texture should also not advertise the capability).

Registering the sentinel `'none'` is rejected — that key means
"no paper", and the engine refuses to let it shadow a real height-
map.

#### Document-fixed sampling

Paper texture is sampled in **document coordinates**, with REPEAT
wrap, in every wet-sim shader that reads it (`wet-deposit`,
`wet-capillary`, `km-composite`, `km-bake`):

```glsl
vec2 puv = v_docPos * u_paperScale / PAPER_PITCH_PX;
float h = texture(u_paperTexture, puv).r;
```

This means:

* two strokes that overlap on the canvas see the **same paper
  cells** — paper grain remains aligned regardless of stroke order
  or stamp position;
* changing the brush's texture mapping (`per-stamp`, `per-stroke`,
  `document`) **does not** change paper-texture UVs;
* moving the same stroke to a different document coordinate
  reveals a different patch of paper. Paper is fixed to the
  canvas, not to the brush.

No full-document paper buffer is precomputed; sampling is lazy at
the GPU and matches the canonical contract from § 5 *Texture
mapping semantics* (`document` mapping) — same UV math, distinct
sampler.

#### Capability gating

`RendererCapabilities.supportsWatercolorPaperTexture` advertises
that the wet-sim shaders honour paper texture. Paper height is read
by THREE shader paths — `wet-deposit-frag` (deposit grain via
`paperGrainStrength`), `wet-capillary-frag` (channelisation via
`paperTooth`), `wet-edge-deposit-frag` (sedimentation via
`granulation`) — so the engine refuses to begin a watercolor stroke
when ANY of those knobs is active on a registered paper:

```
resolved.paperId !== 'none'
  AND the host has registered that paperId
  AND ANY of:
        resolved.paperGrainStrength > 0
        resolved.paperTooth         > 0
        resolved.granulation        > 0
  AND the renderer does NOT advertise supportsWatercolorPaperTexture.
```

The rejection is `unsupported_feature` with a clear message — the
engine does not silently downgrade a paper-aware watercolor stroke
into a flat one, and it does not silently drop `paperTooth` /
`granulation` when only `paperGrainStrength` is zero. A host that
explicitly opts out (`paperId: 'none'`, OR all three paper knobs at
zero) bypasses the gate and runs against any renderer.

#### Behaviour summary

Paper texture in Phase 3 affects:

* **Initial deposit.** `paperGrainStrength` × paper height is
  multiplied into per-pixel deposit mass in `wet-deposit-frag`.
  Rough paper (high height contrast) breaks deposit into toothy
  spots; smooth paper (low contrast) leaves uniform pigment.
* **Diffusion / spread.** `paperTooth` contrast-stretches the paper
  height in the capillary shader so the wet front channels through
  troughs and resists peaks. At `paperTooth: 0` the front is
  circular (Phase 2 baseline); at `paperTooth: 1` it fingers and
  scallops along paper grain.
* **Granulation.** At the wet-front deposition pass, where
  wetness is receding AND paper is in a trough, an extra
  sedimentation contribution accumulates — modeling heavy pigment
  falling out of suspension into the paper valley.

Phase 3 **does not** affect:

* **Wetness seed.** Paper-fixed wetness seeding (absorbent paper
  drinks more water on initial deposit) is Phase 4 polish.
* **Live fluid interactivity.** No real-time particle simulation;
  Phase 3 is shader-side material response, not a pluggable fluid
  solver.
* **PaintSource sampling.** Paper texture never carries pigment
  color — it modulates surface response only.

### Phase 4 — watercolor polish (visual believability)

## Watercolor as a Material — Phase 4 visual polish

Phase 4 improves watercolor material behavior. It does not change the architecture:
- PaintSource still defines pigment.
- Brush texture/custom-tip still defines deposit mass.
- Paper texture still defines document/layer-fixed surface response.
- Watercolor material behavior controls bleed, edge bloom, granulation, and drying.

Phase 4 promotes two formerly-no-op resolver fields
(`WatercolorLayerParams.absorbency`, `WatercolorParams.dilution`) into
real shader inputs and ships four new "flavour" presets that exercise
the resulting behaviour. No new params, no new architecture, no GPU
rewrite. The earlier Phase 1/2/2B/3 contracts are byte-stable.

#### Implemented effects

| Effect | Implemented behavior | Controlled by |
| --- | --- | --- |
| Edge bloom | Front-coupled deposit pass (`wet-edge-deposit-frag`) accumulates pigment mass at the receding wet front, gated on a wetness-gradient smoothstep band so the rim is a narrow boundary, not a hard outline. Per-tick mass boost is capped at `0.10 × rimIntensity` and only fires at genuine wet→dry transitions (the `wetOnDryGate` neighbour check); two adjacent wet pools never produce a phantom rim. | `edgeDarkening` (intensity), `rimIntensity` (per-tick ceiling), `rimWidth` (smoothstep band — narrow = crisp rim, wide = soft halo) |
| Granulation | Same front-coupled deposit pass adds a per-tick additive mass term where wetness is receding AND the paper height sample is in a trough (`(1 - h)²`). Additive-only so it can't compound a wash to alpha = 1; bounded by per-tick rate × drying-window length. Granulation goes to zero on smooth paper because `(1 - h)²` collapses there; rough paper produces visible speckle that respects document-fixed paper sampling, so two strokes overlapping on the canvas reveal aligned grain. | `granulation` (per-brush deposit knob), `paperGrainStrength` (deposit-time mass × paper modulation), `paperTooth` (capillary channelisation that drives the front into the troughs) |
| Drying / evaporation | `wet-evaporate-frag` decays R (standing water) and G (paper-held moisture) per tick. Phase 4 multiplies the per-tick decay by `mix(1.0, 0.5, dilution)` so a wetter wash visibly takes ~10s to settle instead of ~5s — the legacy curve is recovered byte-for-byte at `dilution = 0`. The wet-simulation module mirrors the same `mix(1.0, 0.5, dilution)` in its CPU-side quiescence pump so the rAF loop stops when the GPU stops, never mid-drying. The wet-seed pass stays scoped to mass-delta texels (Phase 2 invariant), so drawing stroke 2 elsewhere on the canvas does NOT re-wet stroke 1's dried pigment. | `dryingRate` (per-frame decay), `dilution` (slows the decay, brush-scope), `edgeDarkening` (subordinate ×0.6 evaporate-side rim drying bias — the dedicated deposit pass owns the rim look) |
| Bleed / diffusion | `wet-diffuse-frag` runs N Jacobi iterations per tick, with `diffuseRate = bleed` and `wetGate = smoothstep(0.002, 0.08, wetness)` so the spread saturates as soon as the paper is reliably wet, and capillary `wet-capillary-frag` consumes paper-tooth-shaped gradients (channels through troughs, resists peaks) plus a backrun term and an outward water-spread term that share the per-tick transport budget so common presets don't drift into centre-pooling. Surface tension damps the wet front in proportion to its curvature so high-tooth presets can develop an irregular silhouette without running away into incoherent fingers. | `bleed`, `capillaryRadius`, `backrunStrength`, `paperTooth`, `surfaceTension`, `cellMode` / `cellThreshold` / `cellSoftness` / `cellScale` / `cellDepth` |
| Paper interaction | Three shader paths read paper height in document coordinates: `wet-deposit-frag` (deposit mass × paper height via `paperGrainStrength`), `wet-capillary-frag` (channelisation via `paperTooth`), `wet-edge-deposit-frag` (sedimentation via `granulation`). Paper sampling is document-fixed so two strokes overlapping on the canvas reveal aligned grain, and the same paper sample feeds the K-M compositor's final alpha modulation so paper texture remains visible through heavy washes. Phase 4 wires `WatercolorLayerParams.absorbency` into the `wet-seed-frag` pass, biasing the R (standing water) vs G (paper-held moisture) channels symmetrically around 0.5 — high absorbency drinks water into the paper, low absorbency leaves water beading on top. The default 0.5 reproduces the prior baseline exactly. | `paperGrainStrength`, `paperTooth`, `granulation`, `paperId`, `paperScale`, `absorbency` |

#### Phase 4 does NOT implement

Phase 4 does not implement:
- physically complete watercolor simulation
- live interactive fluid regions
- acrylic/impasto height
- blend modes
- full paper fiber simulation

It also does NOT add new params or capability flags. The wiring uses
existing resolver fields (`absorbency`, `dilution`) that previously
landed in `ResolvedWatercolorParams` without ever reaching a shader.

#### Param wiring (what Phase 4 changes at the shader interface)

```
wet-seed-frag        — gains  uniform float u_absorbency
                       biases R (standing water) vs G (paper moisture)
                       symmetrically around 0.5; legacy at 0.5.

wet-evaporate-frag   — gains  uniform float u_dilution
                       slows per-tick decay by mix(1.0, 0.5, dilution);
                       legacy at dilution = 0.

wet-edge-deposit-frag — unchanged shader, more aggressive presets.
wet-capillary-frag   — unchanged shader, more aggressive presets.
wet-deposit-frag     — unchanged.
km-composite-frag    — unchanged.
```

Both new uniforms have legacy-compatible defaults so a layer / brush
that omits the field reads identical to the Phase 3 behaviour.

#### Phase 4 presets

Four "flavour" presets ship in `apps/demo/src/brushes/families.ts` so
the polish behaviour is immediately visible in the demo. Each preset
emphasises ONE material property; they all share `watercolorBaselineParams`
and override only the knobs that define their character:

* **Soft Wash** — high `dilution` (0.6) → halved evaporate decay,
  wide soft rim (`rimWidth: 0.28`), low `granulation`/`paperTooth`.
  Demonstrates the dilution → drying coupling.
* **Granulating Wash** — high `granulation` (0.7) + high `paperTooth`
  (0.5). Pair with `paperId: 'rough-300'` at the layer; the
  capillary front fingers along grain and pigment sediments into
  paper valleys at the wet front.
* **Dry Brush** — low `flow` (0.4) / `dilution` (0.05) plus a brush-
  side `texture: paper-grain` and high `paperGrainStrength` (0.55).
  The deposit reads as a toothy scrape, not a wash.
* **Edge Bloom** — high `edgeDarkening` (0.95), narrow `rimWidth`
  (0.12), bumped `rimIntensity` (1.3). The wet front leaves a crisp,
  richer rim than the cauliflower-oriented `Bloom` preset, which
  prioritises backrun spread instead.

#### Manual QA flow (matches the visual QA scenarios)

The deterministic QA scenarios in
`apps/demo/src/qa/watercolor-polish-phase4-qa.test.ts` mirror the
manual demo workflow so a reviewer can map a code-level test to a
visible preset. Scenarios:

```
watercolor-polish-soft-wash
watercolor-polish-edge-bloom
watercolor-polish-granulation-rough-paper
watercolor-polish-granulation-smooth-paper
watercolor-polish-dry-brush
watercolor-polish-rainbow-wash
watercolor-polish-two-tone-dab
watercolor-polish-bleed-low-vs-high
watercolor-polish-drying-settle
watercolor-polish-paper-comparison
watercolor-polish-absorbency
```

### Roadmap

* **Phase 5+** — selectable pigment library / two-pigment K-M mixing,
  smudge tool sharing the wet-sim transport, watercolor-on-acrylic
  cross-material composition.
* **Later** — acrylic / impasto material layer, oil / smudge
  material families.

## 5. Texture mapping semantics

Brush texture / custom-tip alpha is sampled in one of three coordinate
spaces today; one is iceboxed.

| `texture.mapping` | Meaning                                  | Best for                                            |
| ----------------- | ---------------------------------------- | --------------------------------------------------- |
| `document`        | canvas-fixed / scratch-off               | paper grain, canvas tooth, texture reveal           |
| `per-stroke`      | stroke-local, follows stroke path        | crayon streaks, hatch along stroke                  |
| `per-stamp`       | dab-local, re-anchors per stamp          | sponge, stampy marks                                |
| `rolling`         | iceboxed for PaintSource strokes         | true roller / brush-wheel behavior (future work)    |

**Texture mapping is a coverage concern.** It controls where alpha
is sampled. It does not touch color. PaintSource sampling has its own
sampling-space axis (`paintSamplingSpace: 'document' | 'stroke' |
'stamp'`) which is independent and chosen separately.

### `document`

> Same doc coordinate + same texture settings ⇒ same alpha.

The texture / alpha field is conceptually fixed to the document, and
the brush reveals that fixed field through its coverage. Two separate
strokes that overlap on the canvas line up to the same underlying
texture cells.

**No full-document texture buffer is required.** The implementation
is lazy document-coordinate sampling:

```
textureAlpha = sampleBrushTexture(docX, docY, textureSettings)
```

The UV is computed at sample time as `(docX, docY) / period` (no
precompute, no allocation outside the touched coverage tiles). A
future implementation may add an on-demand tile cache or GPU
acceleration without changing visible behavior.

### `per-stroke`

* `U` follows cumulative stroke distance plus the projection of the
  pixel onto the current stamp's tangent.
* `V` is perpendicular to the tangent.
* Pattern phase resets at every `beginStroke`.
* Not document-fixed: separate strokes on different paths see
  different stroke-local origins.

### `per-stamp`

* Texture re-anchors on every dab.
* One full texture revolution per stamp footprint.
* The pattern repeats centered on each dab regardless of stroke
  length.

### `rolling`

* **Unsupported for PaintSource strokes.** Rejected with
  `unsupported_feature` and an error message that lists the supported
  modes (`document`, `per-stroke`, `per-stamp`).
* Not silently approximated. Rolling requires true
  stroke-distance / roller semantics; faking it as `document` would
  silently change visible behavior at a performance-degraded tier.
* The renderer's stamp shader continues to honor `rolling` for
  non-PaintSource strokes; that pre-existing GPU path is unaffected
  and will route to a CPU rolling sampler when one lands.

## 6. Core engine vs demo / host responsibilities

The engine is reusable. The demo (`apps/demo`) is a smoke-test host
that exercises the engine through its public package exports. The
split is deliberate.

### Core engine owns

* `PaintSource` types, validation, and resolution (solid / linear /
  radial / rainbow / procedural-pattern / image-pattern)
* brush coverage rasterization and the brush definition surface
* brush texture / custom-tip coverage assets and procedural samplers
* raster constraints and the `MaskAsset` / `MaskAssetRegistry`
  lifecycle
* fill / region operations (`fillAtPoint`, `fillRegion`,
  `fillRegionAtPoint`)
* tile-local preview / final / commit contracts
* undo / redo history (single-entry, byte-stable, no-op suppressed)
* asset registries — paint images, brush coverage assets, raster
  masks, region maps
* the **CPU PaintSource coverage path** as the semantic reference
  implementation

### Demo / host owns

* palette / color picker UI and the conversion of a selected color
  into `{ kind: 'solid', color }` at the engine boundary
* PaintSource picker UI (gradients, patterns, image-pattern uploads)
* brush preset UI and brush-settings panels
* coloring-page upload, line-art display (HTML overlay above the
  engine stage), and selected-region toggle UX
* PaintSource QA panel UI and the `__PAINT_SOURCE_QA__` browser
  global wiring
* product-facing combined presets like "Chalky Rainbow"
* host-side LRU mask caches, document-load re-registration, and
  similar lifecycle plumbing

The demo can expose "color" to users; the engine receives
PaintSource. The demo can expose "Chalky Rainbow"; the engine sees a
PaintSource and a brush texture independently.

## 7. CPU, GPU, and future render backends

> The CPU PaintSource coverage path is the semantic reference.

The CPU rasterizer in
`packages/core/src/engine/operations/paint-source-stroke.ts` (plus
`stroke-coverage.ts`, `brush-coverage-assets.ts`, and `paint-source.ts`)
defines the meaning of every paint operation. GPU and other backends
are allowed to **accelerate** that meaning, but they must not redefine
it.

### Preview / final parity rule

If GPU preview and CPU final ever differ for the same operation
inputs, the implementation is wrong or incomplete. The fix lives in
the backend, not in the semantic model.

The same rule extends across backends: any future GPU PaintSource
sampler, GPU coverage provider, tile cache, or worker-based
rasterizer must produce the same per-pixel result as the CPU
reference for the same inputs.

### What backends must preserve

A new backend (GPU sampler, worker pool, tile cache, alternative
renderer) is welcome to optimize the pipeline as long as it
preserves:

* coverage semantics (analytic + custom tip + brush texture, all
  three texture mappings, per-stamp / per-stroke / document)
* PaintSource sampling semantics (every variant, every sampling
  space)
* constraint behavior (`mask-inline`, `mask-ref`, `inside`/`outside`
  modes, no-op detection at finalize)
* composite semantics (source-over today, more later)
* preview / final byte parity

### What backends may legitimately differ on

* the optimized GPU stamp shader for solid PaintSource on plain
  analytic brushes — it produces the same result by a different
  path, and the engine routes to it for that narrow case;
* legacy renderer-side handling of `rolling` for non-PaintSource
  strokes (kept as-is until a CPU rolling sampler lands);
* performance-tier renderer-only stripping of texture on the **erase**
  path (no PaintSource is involved; the CPU coverage path is not in
  play).

These are explicit, bounded exceptions — not licenses to invent new
semantics in a backend.

## 8. Current intentional limitations / roadmap categories

The pipeline is stable. The items below are **roadmap items, not
architecture pivots.** Each is categorized by where the work lands
when it does.

### Architecture-compatible implementation gaps

These slot into existing pipeline stages without changing the model:

* `rolling` brush texture mapping for PaintSource strokes (rejected
  today with `unsupported_feature`)
* additional PaintSource kinds beyond the current six
* additional brush texture kinds / settings
* pattern / image transform handles in the demo

### Composite / material future work

These are new behaviors at the **Composite** stage:

* additional blend modes (multiply, screen, …)
* explicit `destination-out` exposed as a generic composite mode
* watercolor pipeline polish — Phase 1 (PaintSource as initial pigment
  deposit), Phase 2 (brush texture modulates the watercolor deposit
  at sub-stamp resolution), and Phase 2B (`paintSamplingSpace: 'stamp'`
  with per-stamp pigment footprints sampled per fragment) have all
  shipped. Phase 3 (paper / document texture influences absorbency and
  spread) and Phase 4 (bleed / edge bloom / granulation / drying
  refinements) are future work. See *Watercolor as a Material* in
  this doc.
* acrylic / oil / smudge material simulation

### Performance optimizations

These are pure backend work; semantics do not change:

* GPU coverage backend for masked-source strokes
* GPU PaintSource sampling
* lazy tile caches for `document`-mapped textures
* worker-based texture / coverage computation

### Serialization / document model work

These extend the engine's document and asset model:

* persistent `PaintImage` assets in rich document exports
* persistent `MaskAsset` / `RegionMap` assets across save / reload
* host re-registration flows for runtime-only assets

### Demo / product work

These live in `apps/demo` or downstream hosts, never in the engine:

* better brush preset browser
* texture preview / preset polish
* manual region merge / split UI
* product-facing combined "paint style" presets

## 9. Checklist for adding a new paint feature

Every new paint feature must answer:

1. **Coverage** — what produces the per-pixel alpha / strength field?
2. **PaintSource** — what visible content appears through it? Solid
   color is `{ kind: 'solid', color }`; gradient / pattern / image
   are existing variants; a new visual content type means a new
   `PaintSource` variant, not a new operation-level color slot.
3. **Constraint** — where is the operation allowed to write? Reuse
   `RasterConstraint` shapes; do not invent a parallel mask system.
4. **Composite** — how do source pixels combine with existing layer
   pixels? Default is `source-over`; new blend modes are explicit
   composite work.
5. **Preview / Final parity** — how are mid-operation pixels and
   committed pixels guaranteed identical?
6. **History** — what tile-local before / after delta is recorded?
   Is no-op suppression in place?
7. **Backend story** — is the CPU path the reference, and does any
   GPU / worker / cache backend produce the same result?
8. **Rejection surface** — what is unsupported, and how does it
   reject *visibly* rather than silently approximating?

Quick decision rules:

* Does it decide *where paint appears?* → **Coverage**
* Does it decide *what appears?* → **PaintSource**
* Does it decide *where it is allowed?* → **Constraint**
* Does it decide *how pixels combine?* → **Composite**
* Does it make it faster? → **Backend / optimization**
* Does it make it easier for users? → **Demo / host / product layer**

## 10. Glossary

* **PaintSource** — the canonical "what visible content appears"
  input. Discriminated union: `solid`, `linear-gradient`,
  `radial-gradient`, `rainbow-gradient`, `procedural-pattern`,
  `image-pattern`. See `packages/core/src/types/fill.ts`.
* **Solid PaintSource** — `{ kind: 'solid', color }`. The simplest
  PaintSource; the engine has no parallel `color` input.
* **BrushCoverageMask** — per-pixel coverage produced by a brush
  stamp's geometric shape, custom tip, brush texture, hardness, and
  opacity. Carries alpha only.
* **Brush texture** — alpha-only coverage modifier sampled from a
  procedural kind (`grain`, `paper-grain`, `chalk`, `crayon`, `weave`,
  `canvas`, `dots`, `speckle`, `sponge`, `hatch`, `crosshatch`) or a
  registered RGBA asset (`custom`).
* **Custom tip / custom shape alpha** — coverage modifier sampled
  from a host-registered RGBA asset via `shape.kind: 'custom'`. RGB
  is ignored.
* **Constraint** — a `RasterConstraint` value that gates which pixels
  the operation may write. Variants: `none`, `mask-inline`,
  `mask-ref`, plus reserved `alpha-lock`. `mode: 'inside' | 'outside'`.
* **RegionMap** — engine-owned multi-region mask (uint8 / uint16). Can
  drive coverage (region fills) or constraint (selected-region brush).
* **MaskAsset** — engine-registered binary mask referenced from
  operations via `{ kind: 'mask-ref', maskId }`.
* **PaintImage** — engine-registered RGBA8 image referenced from
  `image-pattern` PaintSources via `imageId`.
* **Preview tile** — RGBA8 tile (128×128) of colored pixels pushed to
  the renderer's `previewPaintSourceStrokeTiles` mid-stroke.
* **Commit tile** — the same RGBA8 tile data written into the layer
  at finalize via `writeLayerTile`.
* **Composite** — the per-pixel rule that turns masked source paint
  into new layer pixels. Default `source-over`.
* **CPU reference path** — the canonical implementation in
  `packages/core/src/engine/operations/paint-source-stroke.ts`. Defines
  the semantics every backend must match.
* **GPU backend** — accelerated rendering path (today: the optimized
  stamp shader for solid PaintSource on plain analytic brushes).
  Allowed to be faster, required to be byte-identical for the cases
  it covers.
* **Host / demo** — code outside the engine packages that drives the
  engine through its public API: `apps/demo` and downstream
  applications.

