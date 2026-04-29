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

> **Phase 1 + Phase 2 + Phase 2B of making watercolor first-class.**
> This section documents the contract that landed when watercolor
> began consuming PaintSource as the initial pigment deposit (Phase
> 1), when brush texture / custom-tip began modulating wet deposit
> mass (Phase 2), and when PaintSource pigment K became evaluable
> per pixel inside a stamp footprint (Phase 2B). Paper / document
> texture absorbency stays explicitly deferred — see *Phase 3* below.

**Phase 2 / 2B in one sentence.** Watercolor lets brush texture /
custom-tip modulate deposition AND PaintSource pigment vary per
pixel across a stamp footprint. PaintSource defines the initial
pigment color. Brush texture / custom-tip defines deposit coverage
/ mass. Watercolor material defines bleed / diffusion / mixing /
drying behavior.

**Phase 2 / 2B support matrix:**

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
| paper / document absorbency texture    | no — Phase 3       |

Phase 3 will let paper / document texture affect absorbency / spread.
Phase 2 / 2B only affect deposit coverage / mass and source pigment
evaluation.

Capability flags:

- `supportsTexturedWetSplatDeposit` — Phase 2 brush texture / custom-
  tip modulation. The engine refuses textured / custom-tip watercolor
  strokes when missing.
- `supportsPerPixelWetPaintSourceDeposit` — Phase 2B per-pixel
  pigment K. The engine refuses non-solid watercolor strokes with
  `paintSamplingSpace: 'stamp'` when missing — accepting them would
  collapse the footprint to a constant K, the silent fallback the
  spec forbids.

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

* **Paper / document texture does not yet drive absorbency or
  spread.** Existing `paperGrainStrength` / `paperTooth` knobs are
  unchanged; they don't read from a host-supplied paper asset yet.
  That's Phase 3.
* **Watercolor is still not a PaintSource kind.** It is a material
  behaviour, applied after the PaintSource pigment is deposited. The
  PaintSource union remains the canonical color model.
* **`'document'` and `'stroke'` sampling stay per-stamp K.** Per-
  stamp sampling is byte-stable for those modes; per-fragment K
  would only repeat work without changing visible output.

### Roadmap

* **Phase 3** — paper / document texture absorbency: a host-supplied
  paper asset drives wet flow geometry and absorbency at deposit
  time.
* **Phase 4** — watercolor polish: bleed / edge bloom / granulation
  / drying refinements that build on Phases 1–3.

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

