# PaintSource QA harness

> For the canonical paint operation model, see
> [Paint Application Pipeline](./paint-application-pipeline.md). The
> scenarios in this harness exist to validate that pipeline. The
> [Engine Tuning Wizard](./engine-tuning-wizard.md) reuses this
> harness as one of the runners behind its scenario cards.

A confidence pass for the BrushCoverageMask × PaintSource × Composite
stroke pivot. This is **not** a new drawing feature — it is a
deterministic regression suite you can run locally, in vitest, and
through Playwright / Codex via a browser global.

The harness assumes the engine's canonical paint model: every visible
operation takes a `PaintSource`, including the simple solid case
(`{ kind: 'solid', color }`). There is no parallel `color` input to
verify — every scenario constructs paint exclusively through
`PaintSource`.

The harness runs every scenario on an in-memory mock renderer (no
WebGL, no canvas), so:

* every run is byte-deterministic
* no scenario depends on a host file upload or pointer event
* `pnpm --filter @drawtopia/engine-demo test` exercises the same
  scenarios the panel exposes

## What it covers

The harness is split into seven categories. Every category has at least
one scenario; many have several. Each scenario produces:

* a list of pass/fail assertions
* optional metrics (changed-pixel count, fringe score, preview/final
  mismatch count, outside-mask painted pixels)
* an optional thumbnail of the committed layer pixels (for the panel
  UI)

| Category          | Sample scenario ids                                                    |
| ----------------- | ---------------------------------------------------------------------- |
| `stroke-basics`   | `solid-red-stroke`, `rainbow-document-stroke`, `stripes-document-stroke`, `image-texture-document-stroke` |
| `sampling-space`  | `document-vs-stroke-gradient`, `document-vs-stamp-pattern`, `stroke-space-phase-reset`, `stamp-space-repeat-per-dab` |
| `image-texture`   | `image-texture-document`, `image-texture-stroke`, `image-texture-stamp` |
| `selected-region` | `coloring-page-rainbow-region-brush`, `coloring-page-image-region-brush`, `coloring-page-region-boundary-cross` |
| `bucket-fill`     | `bucket-fill-region-lock-on`, `bucket-fill-region-lock-off`, `bucket-fill-outside-region-blocks` |
| `cancel`          | `paint-source-stroke-cancel`, `region-brush-cancel`                    |
| `brush-assets`    | `textured-rainbow-stroke`, `custom-tip-solid-stroke`, `custom-tip-image-texture-stroke`, `textured-region-brush`, `document-texture-rainbow-stroke`, `document-texture-two-stroke-alignment`, `document-texture-region-brush`, `rolling-texture-rejected` |
| `texture-library` | `texture-library-grain`, `texture-library-paper-grain`, `texture-library-chalk`, `texture-library-crayon`, `texture-library-weave`, `texture-library-canvas`, `texture-library-dots`, `texture-library-speckle`, `texture-library-sponge`, `texture-library-hatch`, `texture-library-crosshatch`, `texture-scale-small-vs-large`, `texture-document-alignment`, `texture-per-stroke-divergence`, `texture-per-stroke-direction`, `texture-per-stamp-repeat`, `texture-region-clipping`, `texture-solid-vs-rainbow` |
| `dynamic-paint`   | `dynamic-paint-rainbow-trail`, `dynamic-paint-fire-trail`, `dynamic-paint-ocean-trail`, `dynamic-paint-sunset-trail`, `dynamic-paint-two-tone-marker`, `dynamic-paint-directional-two-tone`, `dynamic-paint-tricolor-crayon`, `dynamic-paint-candy-stripe`, `dynamic-paint-edge-highlight`, `dynamic-paint-sampling-space-comparison` |

The full list comes from `listScenarios()` (or look at
`apps/demo/src/qa/paint-source-scenarios.ts`).

## Running it

### From the demo UI

1. `pnpm install`
2. `pnpm --filter @drawtopia/engine-demo dev` — opens
   `http://localhost:5174`
3. Click the **PaintSource QA** tab.
4. Click **Run all** (or pick a scenario in the sidebar and click
   **Run scenario**).
5. Click **Texture library** to run every `texture-library`-category
   scenario back-to-back and render the results as a thumbnail grid.
   Use this for a quick visual review of every built-in procedural
   texture without hunting through the brush settings panel.

The summary in the sidebar shows passed/failed counts. Each scenario
in the list shows a check / cross badge once it has run.

### From vitest

```sh
pnpm --filter @drawtopia/engine-demo test
```

Runs `paint-source-assertions.test.ts` (assertion helpers in
isolation) and `paint-source-scenarios.test.ts` (registry + a
sampling of scenarios end-to-end). The full registry runs through
`runAll()` in the registry test and the entire suite finishes in
under a second.

### From Codex / Playwright

Once the dev server is running, the harness exposes a global on
`window`:

```ts
type PaintSourceQAGlobal = {
  runAll(): Promise<PaintSourceQAReport>
  runScenario(id: string): Promise<PaintSourceQAScenarioResult>
  listScenarios(): readonly PaintSourceQAScenarioMeta[]
}

(window as any).__PAINT_SOURCE_QA__: PaintSourceQAGlobal
```

Example Playwright snippet:

```ts
const report = await page.evaluate(() => window.__PAINT_SOURCE_QA__.runAll())
expect(report.passed).toBe(true)
```

The global is installed as soon as `main.ts` finishes booting — it
does not require the QA tab to be open.

## Manual visual QA checklist

Some things are not deterministically checkable from a mock renderer
(real shader output, GPU rounding, the line-art compositor). Run
through this list manually after a refactor of the PaintSource path:

1. **PaintSource Stroke: Rainbow Document** — no pen-up pop. Mid-stroke
   preview matches what's left on the canvas at pen-up.
2. **PaintSource Stroke: Image Texture** — same property, but for
   image-pattern paints.
3. **Sampling spaces** — rainbow-gradient on a long single stroke
   looks distinct between document / stroke / stamp.
4. **Coloring page: region brush crossing boundary** — pick a region,
   sweep across a black line into the next region. Paint stays inside
   the picked region.
5. **Coloring page: black line art on top** — paint may tuck under the
   black outline (expanded mask) but the outline always stays visible.
6. **Bucket fill with brush lock OFF** — toggle the coloring-page
   brush lock off, then bucket-fill. Fill is still constrained to the
   region; the page does not flood.
7. **Cancel stroke** — start a stroke, drag, then press `Esc`. Preview
   disappears and nothing commits.
8. **Undo / redo** — round-trips one stroke, then a second stroke,
   without crashing. The committed pixels are byte-stable.
9. **Textured / custom-tip stroke** — pick a brush with `texture.kind`
   = `grain`/`weave`/`dots` or `shape.kind` = `custom`. Draw with
   PaintSource Stroke ON and a non-solid PaintSource (Rainbow / Image
   Texture). Confirm the texture/tip alpha shapes the stroke (grainy
   holes, custom outline) while the PaintSource still supplies the
   color. No pen-up pop. Then turn on **Brush only inside selected
   region** and brush across a region boundary — paint stays inside
   the region even with the texture.
10. **Document brush texture (scratch-off feel)** — pick a brush
    with a texture (e.g. `weave` or `Custom (demo-noise)`) and set
    its mapping to **Document (scratch-off)** in the brush settings
    panel. Turn PaintSource Stroke ON. Paint two separate strokes
    that overlap, then a third stroke far from them. Confirm the
    grain/weave pattern lines up across all three strokes (same
    canvas pixel ⇒ same texture cell). Switch the mapping to
    **Per-stroke** and confirm the texture follows the stroke path:
    pattern phase resets at each pen-down, the stripes/streaks
    rotate with the stroke direction, and adjacent strokes no longer
    share a canvas-fixed texture grid. Switch to **Per-stamp** and
    confirm the texture re-anchors at each dab — separate stamps
    visibly repeat the local pattern.
11. **Rolling rejection** — switch the texture mapping to **Rolling
    (PaintSource: unsupported)** while PaintSource Stroke is ON.
    Click to start a stroke. Confirm the status bar surfaces
    "Rolling brush texture is not supported for PaintSource strokes
    yet. Use Document, Per-stroke, or Per-stamp." rather than
    silently dropping the stroke. With PaintSource Stroke OFF, the
    rolling renderer-side path keeps working unchanged.
12. **Dynamic PaintSource presets** — pick **Rainbow Trail (stroke)**
    in the PaintSource style dropdown. Sweep a long horizontal
    stroke; confirm the hue cycles through the rainbow and the
    cycle follows path distance (not the canvas grid). Switch to
    **Fire Trail / Ocean Trail / Sunset Trail** and verify each
    moves through its palette along the stroke. Switch to
    **Two-Tone Marker (stamp)** and confirm the brush footprint
    splits left/right between the two colors and that the split
    travels with each dab. Switch to **Tri-Color Crayon (stamp)**
    and confirm three flat color bands across the brush footprint.
    Switch to **Candy Stripe (stroke)** and confirm repeating
    stripes along the stroke. Switch to **Edge Highlight (stamp)**
    and confirm a center-vs-rim contrast within each dab. For each
    preset: pen-up shows no pop, undo/redo round-trips cleanly, and
    a textured brush still applies its coverage texture without
    recoloring.

## How the bucket lock-off regression is caught

The PR-#51 regression was **wiring**, not engine-side: the demo
shared one `getConstraint()` between strokes and bucket fills, so
toggling the brush-lock off let bucket fills receive `undefined` and
flood the whole page. The harness guards against this in two layers:

1. `resolveColoringPageWiring` (`apps/demo/src/coloring-page/region-brush-lock.ts`)
   is a pure helper that, given a press point + lock toggle state,
   returns `{ strokeConstraint, fillConstraint }`. Its unit tests
   cover the four-case truth table:
   - lock OFF + region found → `stroke=free`, `fill=region-paint`
   - lock OFF + no region    → `stroke=free`, `fill=region-block`
   - lock ON  + region found → both `region-paint`
   - lock ON  + no region    → both `region-block`
2. The QA scenarios `bucket-fill-region-lock-on` /
   `bucket-fill-region-lock-off` /
   `bucket-fill-outside-region-blocks` all derive their engine
   constraint from `resolveColoringPageWiring` rather than handing
   the engine a pre-built constraint. If a future refactor merges
   the two paths back into a unified `getConstraint()`, the
   `region-paint` expectation flips to `free` for the lock-off
   variant and the scenario fails — same regression class, two
   independent test surfaces.

## Determinism notes

* The harness's mock renderer is in
  `apps/demo/src/qa/paint-source-mock-renderer.ts`. It implements the
  same `DrawingRenderer` surface as the WebGL renderer but stores
  tiles in an in-memory `Map`.
* Document size is `512 × 256` for stroke / sampling scenarios, and
  `64 × 32` for region / bucket scenarios. Both are small enough that
  every scenario fits in a single 128 × 128 history tile so reads
  back through `readLayerTile(layerId, 0, 0, 128)`.
* The brush is a circle with hardness 0.6, fixed size 12, no
  smoothing, no jitter (`QA_BRUSH` in `paint-source-qa-harness.ts`).
* Image-texture scenarios use a generated 16 × 16 RGBA8 cyan/magenta
  checker — never a host upload.
* Region scenarios use a generated two-region line art (white
  rectangles separated by a 2-pixel-wide black bar) — never a host
  upload.

## Known limitations

* The harness exercises the engine through a mock renderer; it does
  not catch shader-level regressions in the WebGL renderer (e.g.
  texture-format rounding). The manual checklist above is the
  intended counterpart.
* Sampling-space comparisons assert "bytes differ" rather than a
  specific byte pattern; that's enough to catch silent fall-back to
  document sampling but not enough to nail down the exact pattern of
  any given mode.
* Wet / watercolor strokes are deliberately out of scope of this
  PaintSource QA harness, which targets the masked-source CPU
  coverage path. The watercolor + PaintSource Phase 1 + Phase 2 +
  Phase 2B contract (per-stamp K from sampled color, brush texture /
  custom-tip modulating wet deposit mass, per-pixel pigment K from
  per-stamp footprints, sampling-space and capability rejections,
  brush+layer mismatch rejection) is covered by
  `packages/core/test/integration/watercolor-paint-source.test.ts`
  and the unit tests in
  `packages/core/test/engine/operations/watercolor-deposit.test.ts`.
  Phase 2 / Phase 2B specifically assert:

    - `watercolor-textured-solid-grain` — solid PaintSource through a
      procedural grain texture is accepted when the renderer
      advertises `supportsTexturedWetSplatDeposit`, splats carry
      stroke-axis metadata.
    - `watercolor-textured-rainbow-grain` — non-solid PaintSource
      reaches the wet pipeline as varying K alongside the brush
      texture; brush texture does NOT collapse the gradient.
    - `watercolor-custom-tip-solid` / `-gradient` — registered RGBA
      tip mask is honored; gradient pigment still varies per stamp.
    - `watercolor-textured-region-constraint` — constrained textured
      watercolor still emits splats when both
      `supportsConstrainedWetStrokes` and
      `supportsTexturedWetSplatDeposit` are advertised.
    - `watercolor-stamp-two-tone-pigment` — Phase 2B accepts
      `paintSamplingSpace: 'stamp'` with non-solid PaintSource
      when the renderer advertises
      `supportsPerPixelWetPaintSourceDeposit`. Splats carry a
      per-stamp pigment footprint that varies across the footprint
      (left edge / right edge demonstrably distinct).
    - rejection paths: missing capability, missing custom-tip asset,
      `texture.mapping === 'rolling'` all return
      `unsupported_feature` / `missing_target` clearly.

  See *Watercolor as a Material* in
  [`paint-application-pipeline.md`](./paint-application-pipeline.md)
  for the deposit-time semantics, the support matrix, and the
  Phase 4 roadmap.

  **Phase 3 — paper / surface texture.** Paper texture is a
  document/layer-fixed material input, distinct from PaintSource and
  brush texture. Hosts register a paper height-map via
  `engine.registerPaperTexture(paperId, source)` and reference it
  from a watercolor layer's `materialParams.paperId`; the wet-sim
  shaders sample the paper in document coordinates so two strokes
  overlapping on the canvas see the same paper grain. The Phase 3
  scenarios are integration tests under
  `apps/demo/src/qa/watercolor-paper-qa.test.ts`:

    - `watercolor-paper-none` — sentinel `'none'` paperId (Phase
      1/2/2B baseline preserved).
    - `watercolor-paper-rough` / `watercolor-paper-smooth` /
      `watercolor-paper-granulating` / `watercolor-paper-synthetic-smooth-baseline`
      — each registers a paper asset, draws a watercolor stroke,
      and confirms the renderer received the resolved
      `paperId` / `paperScale` / `paperGrainStrength` / `granulation`
      on every emitted splat.
    - `watercolor-paper-with-rainbow-paintsource` — paper composes
      with non-solid PaintSource (Phase 1) and per-stamp K still
      varies across stamps.
    - `watercolor-paper-with-brush-texture` — paper texture and
      brush texture remain architecturally distinct: paper
      registrations don't show up in the brush-texture call log,
      paper params stay stable across brush texture mapping
      changes.
    - `watercolor-paper-region-constraint` — raster constraint
      clipping still applies on top of paper-aware deposit.

  The engine-level Phase 3 contract (registry routing, capability
  gate, document-fixed sampling, regression on Phase 1 / 2 / 2B) is
  pinned by
  `packages/core/test/integration/watercolor-paper-texture.test.ts`.

  **Phase 4 — visual polish.** Phase 4 is the watercolor
  believability pass: bleed, edge bloom, granulation, and drying
  refinements that build on the Phase 1–3 architecture without
  changing it. PaintSource still defines pigment, brush texture
  still defines deposit mass, paper texture still defines surface
  response — Phase 4 only promotes two formerly-no-op resolver
  fields (`WatercolorLayerParams.absorbency`,
  `WatercolorParams.dilution`) into real shader inputs and ships
  four new "flavour" presets (Soft Wash, Granulating Wash, Dry
  Brush, Edge Bloom). The Phase 4 scenarios are integration tests
  under `apps/demo/src/qa/watercolor-polish-phase4-qa.test.ts`:

    - `watercolor-polish-soft-wash` — high `dilution` forwards
      verbatim to the renderer, exercising the Phase 4 dilution →
      drying coupling.
    - `watercolor-polish-edge-bloom` — `edgeDarkening` and
      `rimWidth` reach the wet-edge-deposit pass for narrow rim
      vs. soft halo authoring.
    - `watercolor-polish-granulation-rough-paper` /
      `watercolor-polish-granulation-smooth-paper` —
      same brush, different paper; the smooth scenario serves as
      the near-flat A/B control and the rough scenario as the
      heavy-granulation showcase.
    - `watercolor-polish-paper-comparison` — rough vs synthetic-
      smooth diverge in `granulation` / `paperTooth` while sharing
      wiring shape; document-fixed sampling preserves alignment.
    - `watercolor-polish-dry-brush` — low-flow + low-dilution +
      paper-grain texture forwards as a dry-brush deposit (paper-
      forward, minimal water in the system).
    - `watercolor-polish-bleed-low-vs-high` — low-bleed brush
      stays contained, high-bleed brush spreads further; both
      hit the same wet-diffuse / capillary pipeline.
    - `watercolor-polish-drying-settle` — drawing stroke 2
      elsewhere on the canvas does NOT perturb stroke 1's
      previously-recorded resolved params (cross-stroke isolation).
    - `watercolor-polish-rainbow-wash` /
      `watercolor-polish-two-tone-dab` — non-solid PaintSource
      still varies K per stamp under the new wiring; Phase 1 and
      Phase 2B contracts intact.
    - `watercolor-polish-absorbency` — a thirsty layer
      (`absorbency: 0.85`) and a beading layer (`absorbency: 0.15`)
      deliver distinct absorbency values to the renderer.

  The engine-level Phase 4 contract (resolver wiring for absorbency
  and dilution, regression on Phase 1 / 2 / 2B / 3, CPU-side
  quiescence pump tracking the new dilution-coupled decay) is
  pinned by
  `packages/core/test/integration/watercolor-polish-phase4.test.ts`.
  The shader-source assertions
  (`u_absorbency` on `WET_SEED_FRAG`,
  `u_dilution` and `mix(1.0, 0.5, dilution)` on
  `WET_EVAPORATE_FRAG`) live in
  `packages/renderer-webgl/test/wet-polish-phase4-shader.test.ts`.
* Brush texture / custom shape coverage is exercised through the
  `brush-assets` category — `textured-rainbow-stroke` (procedural
  grain), `custom-tip-solid-stroke` (custom shape mask),
  `custom-tip-image-texture-stroke` (custom shape × image-pattern
  paint, preview/final parity), and `textured-region-brush` (texture
  inside a selected-region constraint, undo/redo stable). Test-only
  brushes (`qa-custom-tip-brush`, `qa-grain-brush`,
  `qa-custom-tex-brush`) and assets (`qa-left-half-tip`,
  `qa-checker-tex`) are registered ad-hoc per scenario; they don't
  appear in the demo's user-visible brush list.
* The harness does not screenshot-diff. Adding a screenshot diff
  pipeline is possible (Playwright already runs in
  `scripts/capture-visual-tests.mts`) but not done here.
* Each `runAll()` is sequential; the suite is fast enough that this
  hasn't been an issue, but a larger suite might want a worker.
