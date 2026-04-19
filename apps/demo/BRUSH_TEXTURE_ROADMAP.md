# Brush Texture & Shape Roadmap

Extends the stamp pipeline from "soft circle + optional noise overlay" to
a proper shape × texture system with user-uploadable PNG assets.

## Current state (honest)

- **Shape**: `brush.shape.kind` ∈ `{circle, soft-circle, ring, rectangle, custom}` is on the type but **never reaches the renderer**. The stamp fragment shader always draws a soft circle (`smoothstep(hardness, 1, r)`). All five kinds render identically.
- **Texture**: `brush.texture.kind` ∈ `{none, grain, weave, dots, custom}`. Only `custom` works (samples the asset at `texture.assetRef`). `grain/weave/dots` have no `assetRef` so the shader skips the texture path — they render identically to `none`.
- **Mapping**: `brush.texture.mapping` ∈ `{rolling, per-stroke, per-stamp}` — currently ignored; the shader always uses per-stamp local UVs.
- **Asset registry**: `packages/core/src/registry/asset-registry.ts` already supports `kind: 'shape'|'texture'|'effect'|'other'` with manifest round-trip. `engine.registerBrushTexture(ref, source)` uploads to the GPU but doesn't currently register with the AssetRegistry — small gap to close.
- **aspectRatio**: works end-to-end (just landed).

## Target architecture

A stamp is composed of two orthogonal layers:

1. **Shape** — defines the silhouette (binary or soft alpha mask).
   - Procedural kinds: `soft-circle` (current default), `circle` (hard), `square`, `ring`.
   - Asset kind: `custom` with `shape.assetRef` → sample a user-uploaded PNG's alpha channel as the mask.
   - `hardness`, `aspectRatio`, `rotation` modulate the shape.

2. **Texture** — modulates the shape's alpha (multiplicative).
   - `none` — texture layer disabled.
   - Procedural kinds: `grain`, `weave`, `dots`.
   - Asset kind: `custom` with `texture.assetRef` → sample a PNG.
   - `mapping` decides how UVs are derived per stamp (see below).
   - `scale`, `rotation`, `randomRotation` modulate the pattern.

**Composition rule**: `finalAlpha = shapeAlpha * textureAlpha * stampColor.a * stampOpacity`. Shape and texture are independent — any shape kind combines with any texture kind.

**Asset reuse**: uploaded PNGs register once in `AssetRegistry` with `kind: 'shape' | 'texture'`. The demo's brush-settings panel exposes a single "Upload PNG…" button and the uploaded asset appears in **both** the shape picker and the texture picker. Assets are identified by stable refs and survive document export/import via the existing manifest.

## Mapping modes

All three modes sample the same `u_texture` (or procedural pattern) — they differ in how UVs are computed per stamp.

| Mode | UV source | Visual effect |
|---|---|---|
| `per-stamp` | Each stamp uses its own local (-1..1) corner, mapped to (0..1). | Every stamp gets the same pattern repeating within its footprint. Current behavior. |
| `per-stroke` | Same as per-stamp but UVs are offset / rotated by a **per-stroke random seed** shared across all stamps in the stroke. | Stamps within one stroke share a common pattern offset, making the stroke feel like one consistent material, while different strokes look varied. |
| `rolling` | UVs are the stamp's **document-space position** (mod pattern size). | Pattern is stationary in document space; stamps "reveal" it as they pass over. Feels like painting paper texture. |

Needs one new per-stamp constant (per-stroke seed) and one new per-stamp varying (doc-space position, actually already have `a_position`). Minimal.

## Phased implementation

Each phase is self-contained and ships its own visual-tests row(s) to lock in the behavior.

### Phase 1 — Procedural texture kinds (this PR)
- Pass `u_textureKind` uniform to the stamp frag shader (enum `0=sampler,1=grain,2=weave,3=dots,4=none`).
- Fragment shader computes procedural alpha when kind ∈ grain/weave/dots:
  - `grain` — hash-based pseudo-random noise, deterministic per UV.
  - `weave` — `sin(u * n) * sin(v * n)` thresholded, gives a fabric-like cross-hatch.
  - `dots` — grid of soft circles via `fract` + `smoothstep`.
- Drop the `(stub)` labels on rows 9 and 10.
- Update `VISUAL_TESTS_SPEC.md`.
- **No core/type changes** — `texture.kind` is already declared; we're just making the renderer respect it.

### Phase 2 — Mapping modes
- Extend `StampCommand` with `texStrokeSeed: number` (same value for all stamps in a stroke; generated once in the stamp generator).
- Add `u_textureMapping` uniform.
- Fragment shader branches on mapping:
  - `per-stamp`: current `fract(v_uv * scale)` path.
  - `per-stroke`: `fract((v_uv + strokeSeed) * scale)`.
  - `rolling`: `fract(stampDocPos * scale / REFERENCE_SIZE)` using `a_position` as varying → `v_docPos`.
- Add a visual-tests row `texture/mapping` with three tiles (each mode), drawn with a short S-curve so the "rolling continuity" effect reads vs. the "per-stamp repetition" effect.
- Spec entry.

### Phase 3 — Shape kinds
- Add `u_shapeKind` uniform (enum `0=soft-circle,1=circle,2=square,3=ring,4=asset`).
- Fragment shader switches the silhouette math:
  - `soft-circle`: `smoothstep(hardness, 1, r)` (current).
  - `circle`: `step(r, 1)` — hard edge.
  - `square`: `step(max(|u|,|v|), 1)`.
  - `ring`: two smoothsteps for inner + outer radius.
  - `asset`: sample `u_shapeAsset` (a second texture unit) and use `.a`.
- Second texture unit bound at `TEXTURE1` for the shape asset. Same "always bind null when unused" rule as the recent feedback-loop fix.
- Add visual-tests row `shape/kind` with 5 tiles covering each procedural kind (asset kind tested in Phase 4).
- Spec entry.

### Phase 4 — PNG upload + shape/texture asset kinds
- `engine.registerBrushTexture` → rename / alias to `engine.registerBrushAsset({ ref, kind: 'shape'|'texture', source })`. Wraps `AssetRegistry.register(kind, source: 'embedded', data)` AND uploads to GPU via the existing `BrushTextureStore`. Keep `registerBrushTexture` as a thin alias so existing callers don't break.
- Demo UI: add a "Upload PNG…" button in the brush-settings panel. File → `createImageBitmap` → `engine.registerBrushAsset({...})`. Uploaded refs populate a shared asset dropdown visible in both shape picker and texture picker.
- Visual-tests tile addition: `shape/kind` gets a sixth tile `custom (user PNG)` that uses a baked-in demo asset (a star shape or similar), proving the sample path works without a live upload. A second visible-in-demo test: manually upload your own PNG via the panel and draw a stroke.
- Spec entry + acceptance criteria: uploaded PNG shows up in both shape and texture dropdowns; round-trips through export/import (future — AssetRegistry already supports this).

### Phase 5 — Overlay blend mode (explicitly deferred per user)
Needs a custom composite shader (blendFuncSeparate can't express overlay's
piecewise math). Skipped for now; `overlay` stays labelled `(stub)`.

## Files touched by each phase

| Phase | core types | core emit | renderer shader | renderer program | demo panel | spec |
|---|---|---|---|---|---|---|
| 1 | — | — | STAMP_FRAG | stamp-program (uniform) | drop `(stub)` labels | row 9 notes |
| 2 | `StampCommand.texStrokeSeed` | stamp-generator seeds | STAMP_VERT (varying), STAMP_FRAG (branches) | stamp-program (attribute + uniform) | new `texture/mapping` row | new entry |
| 3 | — | — | STAMP_FRAG | stamp-program (uniform + TEX1) | new `shape/kind` row | new entry |
| 4 | `registerBrushAsset` on engine interface | — | STAMP_FRAG (asset path for shape) | stamp-program (TEX1 bind) | upload UI; asset picker | new entry |
| 5 | *deferred* | | | | | |

## Scaling hygiene

- **One shader, uniform branches** (not a matrix of compiled variants). The branches are a few lines each; the dynamic uniform cost is negligible compared to the stamp-instance overhead already in the pipeline. If the frag ever grows beyond ~100 LOC we can reconsider.
- **Unify on AssetRegistry.** All user-uploaded PNGs flow through `AssetRegistry` with the right `kind`. The GPU-side `BrushTextureStore` stays an internal caching layer.
- **One asset source type (`BrushTextureSource`) for both shape and texture.** No separate "ShapeSource". A PNG is RGBA pixels either way; the role is decided by the brush definition (shape.assetRef vs texture.assetRef), not by the asset's type.
- **Visual-tests row per new feature.** Nothing ships without a grid tile proving it works, per the existing spec pattern.
