# Substrate v2 Design Document

## 1. Introduction and Philosophy

A **document substrate** is the receiving surface for paint at the document/layer level. It answers two questions: what does the blank paper look like, and how does the paper surface physically interact with paint?

Three distinct concepts, never conflated:

| Concept | Identifier | Status | Runtime Effect |
|---------|-----------|--------|---------------|
| Legacy watercolor paper | `paperId` | Active | Drives wet shader sampling (deposit grain, capillary flow, granulation) |
| Shared substrate id | `surfaceId` | Future plumbing | Inert metadata; not in WET_PARAM_SWITCH_KEYS |
| Document substrate | (Phase 4+) | Design only | Will replace/expand legacy paper path |

Two independent substrate products:

- **Visual substrate**: What blank paper/canvas looks like before paint. Document background/underlay rendering. Beauty over precision.
- **Interaction substrate**: Sampled physical channels that affect deposit, drag, tooth fill, flow, and height. Precision over beauty.

These may share source data but are independently renderable and independently testable. A brush must be able to query interaction channels without visual substrate rendering enabled. Visual substrate must render beautiful blank paper without any brush consuming interaction channels.

## 2. Channel Model

Four required physical channels, encoded in an RGBA8 texture:

| Channel | Slot | 0.0 means | 1.0 means | Affects |
|---------|------|-----------|-----------|--------|
| `height` | R | Perfectly flat | Extreme micro-peaks/valleys | Watercolor deposit grain, pencil/crayon catch, paint thickness variation |
| `absorbency` | G | Sealed (non-absorbent) | Blotter (highly absorbent) | Watercolor wetness decay, acrylic drying rate, oil soak-in |
| `tooth` | B | Polished/glossy | Coarse sandpaper | Crayon/pencil deposit, bristle drag, dry-media adherence |
| `weave` | A | Isotropic / no direction | Strong directional threads | Canvas stroke texture, paper fiber direction, brush stroke anisotropy |

### Legacy-Height Backward Compatibility

The `legacy-height` encoding (identical value in all four RGBA channels) maps to **height-only** for backward compatibility with existing watercolor paper textures. When detected at registration time, the encode type is set to `legacy-height` and all four channels are treated as identical height data. This allows existing watercolor assets to continue working unchanged.

### Proposed Extension Channels (Future Phases)

| Channel | Purpose |
|---------|---------|
| `directionX`, `directionY` | Explicit anisotropy vectors for surfaces where weave axis varies spatially |
| `tintR/G/B` | Visual-only channels for substrate tinting (not interaction) |
| `scaleHintPx` | Metadata: natural period in document pixels at surfaceScale=1.0 |

## 3. Visual vs Interaction Independence

Four architectural rules:

1. **Visual substrate may prioritize beauty over precision**: Tinting, fibers, lighting, large-scale formation variation are acceptable. The goal is convincing blank paper, not precise per-pixel physical data.

2. **Interaction substrate must prioritize precision over beauty**: Physical channels must produce stable, normalized values in document coordinates. A brush must receive consistent interaction data regardless of which visual rendering mode is active.

3. **Brushes query interaction independently from visuals**: A crayon brush in Phase 6 must be able to sample `tooth` and `height` even when visual substrate rendering is disabled. Interaction is a material pipeline input, not a renderer visual.

4. **Visual substrate renders independently from brushes**: Blank paper must look beautiful before any paint is applied. Visual substrate is a document rendering concern, not a brush concern.

## 4. Strategy Comparison

Three approaches evaluated:

| Criterion | A: Asset-Only Scanned | B: Pure Procedural | C: Hybrid (Selected) |
|-----------|----------------------|-------------------|---------------------|
| Blank-page beauty | Best if high-quality scan | Can look synthetic | Good — assets for beauty, procedural for channels |
| Tiling/seams | Hard to eliminate | Avoidable with doc-scale noise | Asset de-tiled procedurally |
| Physical channels | Need separate generation | Natural from noise | Best — procedural channels independent of visuals |
| Asset storage | Large, licensing risk | None | Small (reference assets + procedural fallback) |
| Determinism | Deterministic per asset | Full determinism | Both paths deterministic |
| Phase 4 feasibility | Needs asset pipeline now | Immediate, all code | Good — procedural fallback ready, assets add later |

### Selected: Option C — Hybrid Asset + Procedural Physical Channels

**Justification**: Hybrid gives the best path for both visual quality and physical channel precision. Procedural interaction channels are built now; the visual substrate has a serious beauty strategy from Phase 4, not deferred.

**Critical — Phase 4 visual beauty requirement**: Phase 4 must produce beautiful blank paper. The visual substrate strategy may use:
- Asset-backed rendering (scanned/created reference textures, document-scale)
- Asset-like document-scale procedural generation (multi-octave with jitter, not small repeated tiles)
- Hybrid: procedural base + asset-driven variation

**Explicitly rejected as a Phase 4 acceptance path**:
- Small repeated procedural beauty textures tiled across the document (the PR 108/109 approach)
- "Procedural-only repeated visual tiles" passed off as production substrate
- Any approach that relies on hiding tile seams or repetition artifacts behind paint strokes

Visual quality is gated on blank-page pass with no paint strokes present. The procedural interaction channels (height, absorbency, tooth, weave) may be purely procedural; the *visual* substrate must look like real paper, not noise.

### Asset Provenance and Licensing

All visual substrate assets must have documented provenance. Acceptable sources:

| Source | Requirements |
|--------|-------------|
| **Self-created/generated assets** | Record generation tool, parameters, seed. Artifacts must be reproducible. |
| **CC0 / public-domain assets** | Record source URL, license deed URL, and asset hash. Append to a project LICENSE-ASSETS.md if redistributed. |
| **User-owned scans or photos** | Not redistributed in the repo. Referenced by path or inline data URI for the user's own instance only. |
| **Document-scale generated assets from project tools** | Preferred path. Fully deterministic, no external files, no licensing questions. Source code is the license. |

Unacceptable sources:

| Source | Reason |
|--------|--------|
| Random web textures without a recorded license | Cannot prove redistribution rights. |
| Opaque / unredistributable vendor assets | Blocks open-source distribution and CI reproducibility. |
| Assets where the license permits personal use only | Prevents the project from being built by other contributors. |

Rule: if a visual asset is checked into the repo, it must have a CC0, public-domain, or project-originated license recorded in LICENSE-ASSETS.md. Procedural generators do not need this — their source code is their license.

## 5. Anti-Grid Design Rules

Seven concrete rules. Violating any of these is grounds for rejection in QA review:

1. **Do NOT render a single small repeated tile at large document scale.** Use document-scale generation or multi-tile jittered synthesis. A 256×256 procedural tile repeated across a 2000×2000 document will have visible seams — reject.

2. **Do NOT align noise octaves on identical tile boundaries.** Each octave must have a jittered UV origin so periodic structures do not reinforce across scales.

3. **Do NOT use nearest/point sampling for visual substrate.** Always use bilinear or smoother interpolation. Nearest sampling on any visual channel produces jagged artifacts.

4. **Do NOT map the same R channel to all four physical meanings** (except for explicit `legacy-height` backward compatibility). Each interaction channel must be independently generated. Height ≠ absorbency ≠ tooth ≠ weave.

5. **Do NOT use CSS backgrounds or `image-rendering: pixelated` as production substrate.** Substrate rendering must go through the same compositing pipeline as paint.

6. **Do NOT generate substrate at a fixed low resolution and upscale.** Generation resolution must match or exceed the device pixel density to avoid blur.

7. **Do NOT hide tile seams or grid artifacts behind paint strokes.** Blank-page beauty must pass QA without any strokes.

## 6. Scale and Sampling Semantics

- **`surfaceScale`**: Layer/document coordinate multiplier. 1.0 = texture tile covers the same physical span as its native pixel dimensions. Larger = finer grain (texture repeats more).

- **Natural period metadata** (design only, not implemented): `physicalPeriodPx` describes the real-world period of the dominant texture feature (canvas thread spacing ~150px, paper fiber formation ~100px, smooth paper ~50px at 72dpi).

- **Sampling formula**: 
  ```
  samplePoint = rotate(translate(documentPoint, -anchor), rotation) * surfaceScale
  ```

- **Coordinate system**: Document pixels, not normalized UV. A surface with `physicalPeriodPx=200` at `surfaceScale=1.0` repeats its dominant feature every 200 document pixels.

- **Repeat-free strategy**: Prefer document-scale generated data. When using tiled assets (future Phase 4+), apply de-tiling via jittered multi-octave blending at tile boundaries.

## 7. Target Surface Profiles (Phase 4 Reference)

Three surfaces for the Phase 4 prototype. Channel ranges are design targets, not hard constraints:

### Smooth Drawing Paper

| Aspect | Value |
|--------|-------|
| Visual | Fine, uniform, low-contrast formation, subtle warm-white tint |
| Height | 0.05 – 0.20 (very fine texture, near flat) |
| Absorbency | 0.40 – 0.55 (moderate, even across surface) |
| Tooth | 0.05 – 0.20 (very low mechanical grip) |
| Weave | 0.00 – 0.15 (near isotropic) |
| Natural period | ~50px at 72dpi |

### Cold Press Watercolor Paper

| Aspect | Value |
|--------|-------|
| Visual | Irregular formation, visible fiber clumps, valleys, warm off-white, granulation support |
| Height | 0.30 – 0.65 (moderate, irregular valleys and peaks) |
| Absorbency | 0.50 – 0.75 (moderate to high, varies with formation) |
| Tooth | 0.30 – 0.60 (moderate grip, varies) |
| Weave | 0.05 – 0.30 (slight directionality from paper making process) |
| Natural period | ~100px at 72dpi |

### Fine Canvas

| Aspect | Value |
|--------|-------|
| Visual | Clear but not overpowering weave, slight linen/yellow tint, thread texture visible |
| Height | 0.20 – 0.45 (thread relief, not extreme) |
| Absorbency | 0.20 – 0.40 (lower than paper, sized canvas) |
| Tooth | 0.45 – 0.75 (high mechanical grip for oil/acrylic) |
| Weave | 0.45 – 0.85 (strong directionality from woven threads) |
| Natural period | ~150px at 72dpi (thread spacing) |

## 8. Non-Runtime Type Proposal

These types are design proposals for Phase 4+ implementation. Do not implement in Phase 2 or 3.

```typescript
/** Complete substrate definition — visual + physical profiles. */
interface SubstrateDefinition {
  id: SurfaceId
  name: string
  visualProfile?: SubstrateVisualProfile
  physicalProfile: SubstratePhysicalProfile
}

/** Visual rendering profile — beauty over precision. */
interface SubstrateVisualProfile {
  /** Base tint color (applied as multiply or overlay) */
  tint: { r: number; g: number; b: number }
  /** Fiber visibility / contrast (0=invisible, 1=strong fibers) */
  fiberStrength: number
  /** Large-scale formation variation amplitude */
  formationVariation: number
  /** Anti-tiling strategy */
  antiTileStrategy: 'jittered' | 'multi-scale' | 'hybrid'
}

/** Physical interaction profile — precision over beauty. */
interface SubstratePhysicalProfile {
  heightRange: { min: number; max: number }
  absorbencyRange: { min: number; max: number }
  toothRange: { min: number; max: number }
  weaveRange: { min: number; max: number }
}

/** Single-point channel sample (CPU-side). */
interface SubstrateSample {
  readonly height: number
  readonly absorbency: number
  readonly tooth: number
  readonly weave: number
}

/** Document-coordinate channel sampler interface. */
interface SubstrateSampler {
  /** Sample all 4 channels at a document-space coordinate. */
  sample(docX: number, docY: number): SubstrateSample
  /** Sample an individual channel. */
  sampleChannel(docX: number, docY: number, channel: SubstrateDebugChannel): number
}

/** Debug visualization channel selector. */
type SubstrateDebugChannel =
  | 'height' | 'absorbency' | 'tooth' | 'weave'
  | 'beauty' | 'exaggerated-beauty'
```

## 9. QA Metrics Design

Three classes of automated metrics plus subjective visual review:

### 9.1 Seam-Energy Test

Sample per-pixel gradient magnitude across tile boundaries (both horizontal and vertical seams). Compare to within-tile gradient magnitude at the same offset. **Pass** if ratio ≤ 1.5×. **Fail** if ratio > 2.0× (seam perceptible).

Implementation approach: Render a full document-sized substrate. Compute horizontal edge map at tile boundaries, vertical edge map at tile boundaries. Compare mean edge magnitude to within-tile mean.

### 9.2 Autocorrelation Grid Detection

Compute 2D autocorrelation of the substrate image. Detect secondary peaks (other than the central peak) on horizontal and vertical axes. **Pass** if all secondary peaks ≤ 30% of central peak magnitude. **Fail** if any secondary peak > 50%.

### 9.3 Channel Histogram Validation

Per channel, verify:

| Check | Condition |
|-------|-----------|
| min | Within target range min |
| max | Within target range max |
| mean | Within target mid-range (±25%) |
| stddev | Sufficiently > 0 (texture exists, is not flat) |
| Channel uniqueness | No channel identical to another (except `legacy-height` mode) |

### 9.4 Blank-Page Visual Review

Subjective criteria documented for reviewers:

- **Grid**: No visible grid or repeating pattern across a 2000px viewport at 100% zoom
- **Paper quality**: Paper looks like paper (fibers, not noise; formation, not static)
- **Canvas quality**: Canvas looks like woven threads, not a checkerboard grid
- **Smooth paper**: Looks smooth but not flat white; subtle texture present

## 10. Migration Guard from Legacy Paper

- `paperId` path stays **active and unchanged** until Phase 7 bridge proves parity with before/after screenshots.
- `surfaceId` is **inert** — does not drive sampling, does not appear in WET_PARAM_SWITCH_KEYS (test from Phase 0 guards this).
- Phase 4 prototype (substrate v2) must **not change watercolor paper behavior**.
- Phase 5 interaction API must **not require visual substrate rendering**.
- Phase 6 (crayon) will be the **first consumer** of the interaction API — proving substrate matters without wet simulation.
- Phase 7 will **bridge watercolor** with parity tests only after crayon proves the system.

## 11. Phase-Gated Review Checklists

### Before Phase 3 (QA Harness) Begins

- [ ] Interaction channels can be debug-rendered independently from beauty
- [ ] A brush can disable substrate response without hiding visual substrate rendering
- [ ] All 7 anti-grid rules are verifiable via QA metrics
- [ ] Seam-energy metric design is actionable (pass/fail thresholds defined)
- [ ] Autocorrelation grid detection metric design is actionable
- [ ] Channel histogram validation metric design is actionable
- [ ] Substrate sampling is document-space stable (same coordinate = same sample)

### Before Phase 4 (Substrate Prototype) Is Approved

- [ ] Blank paper looks beautiful without any paint strokes across a 2000px viewport
- [ ] No visible tile seams or grid/repetition artifacts
- [ ] Smooth paper looks smooth but not flat white; subtle texture present
- [ ] Cold press has believable irregular formation and fiber character
- [ ] Canvas has believable woven character, not a checkerboard grid
- [ ] Channel ranges match target profiles for all 3 surfaces
- [ ] Watercolor still works with its legacy `paperId` path (unchanged, zero regressions)
- [ ] Crayon (Phase 6) can query tooth/height without wet simulation
- [ ] Channel ranges are backward-compatible with `legacy-height` encoding
