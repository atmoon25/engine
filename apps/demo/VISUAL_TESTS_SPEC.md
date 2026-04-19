# Visual Tests — Expected Behavior Spec

For each row in the Visual Tests grid, this document states what the rendered
output **should** look like if the property is working correctly. Use this to
turn "is this output good?" into "does this output match the spec?".

When tuning thresholds, the goal is for each row's 5 tiles to match its
expectation block below. If the renderer can't satisfy the expectation
(genuine engine limitation, not a tuning problem), the row is flagged
**RENDERER LIMITATION** and the spec describes what we'd see *if* the
engine implemented it.

The reference preset for tuning is **Pencil**. Other presets should still
show the same qualitative progression, possibly compressed by their base
opacity / spacing characteristics.

---

## Stamp section

### `00 stamp/size` — values `4, 12, 24, 48, 80px`
A single circular stamp per tile.
- Tile 1: a tiny dot, ~4px diameter (barely visible).
- Tile 5: a large filled disk, ~80px (fills most of the cell vertically).
- Diameter increases monotonically left-to-right.
- Each step approximately doubles in area (since size doubles ~).

### `01 stamp/opacity` — values `0.1, 0.3, 0.5, 0.75, 1.0`
A single ~60px stamp per tile, all the same diameter.
- Tile 1 (10%): a faint ghost.
- Tile 5 (100%): solid dark gray (matches ink color).
- Opacity increases monotonically; each step is perceptually distinct.

---

## Path section

### `02 path/spacing.base` — values `0.03, 0.12, 0.25, 0.42, 0.65`
A horizontal straight stroke at constant pressure with size=22.
- Tile 1 (0.03): solid continuous ribbon, no visible stamp boundaries.
- Tile 3 (0.22): scalloping appears, each stamp distinguishable.
- Tile 5 (0.60): clearly separated discs (dotted line).
- The number of visible stamps decreases monotonically.

### `03 path/spacing.minDistance` — values `0, 6, 16, 32, 64px`
Same straight stroke + size=22.
- Tile 1 (0px): identical to spacing.base baseline — minDistance has no effect.
- Tile 5 (64px): only 1–2 stamps in the cell — minDistance forces a larger gap than the cell can accommodate.
- Stamp count decreases monotonically.

### `04 path/smoothing.mode` — values `none, ema, catmull, bezier, hybrid`
A jagged triangle-wave path (~5 zigzags across the cell) at size=10. Smoothing amount forced to 0.85 in the override.
- Tile 1 (none): preserves the sharp triangle-wave zigzag exactly.
- Tile 2 (ema): heavily smoothed — sweeping curves, corners gone.
- Tile 3 (catmull), Tile 4 (bezier), Tile 5 (hybrid): with 70-sample input that already passes through every corner, these interpolation-based modes have nothing to fill in between widely-spaced control points and so reproduce the path almost exactly — they will visually match `none`. **Known limitation of this test path; not a renderer bug.** Fully distinguishing these modes would require a sparse-control-point input pattern (~6 points instead of 70).
- The reliable assertion this row makes: `ema` smooths visibly; everything else preserves the input. That's the signal we depend on for catching a regression in EMA.

### `05 path/smoothing.amount` — values `0, 0.4, 0.65, 0.85, 0.97`
Same jagged path, mode forced to EMA, size=10.
- Tile 1 (0.0): zigzag unchanged.
- Tile 5 (0.95): nearly straight horizontal line.
- Smoothing increases monotonically; each step visibly tames more of the zigzag.

---

## Shape section

### `06 shape/kind` — values `soft-circle, circle, rectangle, ring, custom`
A single ~70px stamp per tile with hardness fixed at 0.85 (so tile differences read as shape changes, not softness changes).
- Tile 1 (soft-circle): default disk with slight halo at the edge.
- Tile 2 (circle): crisp hard-edged disk (ignores hardness for the silhouette).
- Tile 3 (rectangle): crisp square — the frag shader switches to Chebyshev distance `max(|u|,|v|)` so the quad's corner fragments stay inside.
- Tile 4 (ring): annulus between `r=hardness` and `r=1` with soft inner/outer edges.
- Tile 5 (custom, star): asset-backed silhouette — the panel registers a baked-in 5-point star asset (`demo-star`) via `engine.registerBrushAsset`, the renderer binds it to `TEXTURE1`, and the frag shader samples the asset's alpha as the stamp mask. Confirms the shape-asset path end-to-end without requiring a live user upload.

### `07 shape/hardness` — values `0, 0.25, 0.5, 0.75, 1.0`
A single ~70px stamp per tile.
- Tile 1 (0.0): soft radial gradient — dark center fading smoothly to transparent edge (no clear boundary).
- Tile 5 (1.0): sharp-edged disk — uniform dark with a crisp circular boundary.
- Falloff softness decreases monotonically.

### `08 shape/aspectRatio` — values `0.2, 0.4, 0.6, 0.8, 1.0`
A single ~70px hard-edged stamp per tile.
- Tile 1 (0.2): thin horizontal ellipse (y-squished to 20%).
- Tile 5 (1.0): circle.
- Major-axis-to-minor-axis ratio changes monotonically. Stamp vertex shader applies `a_aspect` as a per-instance y-squish before rotation.

### `09 shape/rotation` — values `−90°, −45°, 0°, 45°, 90°`
Row override forces `aspectRatio = 0.35` so there's an orientation to rotate. Single stamp per tile.
- Tile 1 (−90°): vertical tall ellipse.
- Tile 3 (0°): horizontal flat ellipse.
- Tile 5 (+90°): vertical again (symmetric with Tile 1 since ellipses are 180°-periodic).
- Each intermediate tile shows the ellipse tilted to the labelled angle.

---

## Texture section

### `10 texture/kind` — values `none, grain, weave, dots, custom`
A single ~80px hard-edged stamp per tile.
- Tile 1 (none): solid uniform stamp; no texture modulation.
- Tile 2 (grain): fine pixelated noise from a deterministic per-UV hash.
- Tile 3 (weave): crosshatch pattern from `sin(u·π) * sin(v·π)` thresholded.
- Tile 4 (dots): regular grid of soft round dots.
- Tile 5 (custom, asset): samples the uploaded `demo-noise` texture's alpha — visibly speckled.
- Each kind should look visually distinct from the others. The stamp frag shader switches on `u_textureKind`; procedural kinds compute alpha in-shader, asset kinds sample `u_texture`.

### `11 texture/scale` — values `0.25, 0.6, 1.2, 2.0, 3.0`
Single ~80px hard-edged stamp + custom demo-noise texture.
- Tile 1 (0.25): coarse, large-grain noise.
- Tile 5 (3.00): fine, dense noise.
- Pattern frequency increases monotonically. Capped at 3.0 because the demo-noise texture is 128px and higher scales oversample.

### `12 texture/mapping` — values `per-stamp, per-stroke, rolling`
Weave texture, medium size, **two parallel horizontal strokes** per tile. Two strokes are necessary because per-stamp and per-stroke look identical within a single stroke (per-stroke only differs across strokes).
- Tile 1 (per-stamp): both parallel strokes are pixel-identical — every stamp restarts the weave at the same local UV.
- Tile 2 (per-stroke): the two strokes visibly differ in weave phase — each stroke picks a per-stroke seed and offsets its UV, so stamps within one stroke share an alignment that isn't shared with the other stroke.
- Tile 3 (rolling): the weave pattern is stationary in doc space — each stamp samples its UV from its world position, not its local corner. The crosshatch reads as one continuous grid across both strokes rather than a separate pattern per stamp.

---

## Dynamics section

### `13 dynamics/pressure→size` — values `0, 0.25, 0.5, 0.75, 1.0`
S-curve path with pressure ramping `0.2 → 1.0 → 0.2`. Stamp size override 22.
- Tile 1 (0.0): uniform thickness — pressure is ignored.
- Tile 5 (1.0): pronounced narrow-thick-narrow profile — thinning at both ends where pressure is lowest.
- Tapering at the stroke ends increases monotonically.

### `14 dynamics/pressure→opacity` — values `0, 0.25, 0.5, 0.75, 1.0`
S-curve, size=20, wide spacing, strokeOpacity=1.
- Tile 1 (0.0): all stamps uniformly opaque.
- Tile 5 (1.0): end stamps (low pressure) nearly transparent; middle stamps fully opaque.
- Per-stamp alpha variation increases monotonically.

### `15 dynamics/tilt-x→rotation` — values `off, on`
S-curve with tiltX sweeping −1→+1 along the path. Row override forces `aspectRatio=0.35`.
- Tile 1 (off): the stroke's elliptical stamps stay aligned along the path direction — no tilt influence.
- Tile 2 (on): stamps rotate proportional to tilt, producing a visible orientation sweep along the stroke.

### `16 dynamics/jitter.position` — values `0, 0.25, 0.5, 1.0, 2.0`
Straight stroke + size=14.
- Tile 1 (0.0): perfectly clean horizontal ribbon.
- Tile 5 (2.0): visibly fuzzy edges; stamps scatter perpendicular to the path.
- Edge roughness / scatter radius increases monotonically.

### `17 dynamics/jitter.size` — values `0, 0.25, 0.5, 0.75, 1.0`
Straight stroke + size=18.
- Tile 1 (0.0): uniform-thickness ribbon.
- Tile 5 (1.0): individual stamps clearly different sizes — the ribbon edge bumps in and out.
- Size variance increases monotonically.

### `18 dynamics/jitter.opacity` — values `0, 0.25, 0.5, 0.75, 1.0`
Straight stroke, size=18, wide spacing (so individual stamps are visible).
- Tile 1 (0.0): all stamps the same dark gray.
- Tile 5 (1.0): some stamps nearly transparent, some dark; clear per-stamp opacity differences.
- Per-stamp alpha variance increases monotonically.

### `19 dynamics/jitter.rotation` — values `0°, 23°, 45°, 90°, 180°`
Straight stroke, aspectRatio=0.35, widely-spaced stamps so individual rotations are visible.
- Tile 1 (0°): ellipses all aligned with the stroke.
- Tile 5 (180°): each stamp's rotation is fully random within ±180°; stamps point every direction.
- Rotational variance increases monotonically.

---

## Composite section

### `20 composite/strokeOpacity` — values `0.1, 0.3, 0.5, 0.75, 1.0`
S-curve, size=16. The stroke's whole-pass alpha multiplier.
- Tile 1 (0.1): barely visible faint stroke.
- Tile 5 (1.0): solid dark stroke.
- Opacity increases monotonically.

### `21 composite/blendMode` — values `source-over, multiply, screen, overlay (stub), destination-out`
Each tile draws a thicker warm-orange underlay, then a darker variant stroke on top using the named blend mode.
- Tile 1 (source-over): dark variant covers the underlay completely along its path; orange visible only where the underlay extends past the variant.
- Tile 2 (multiply): dark × orange = dark brown along the stroke path.
- Tile 3 (screen): dark stroke screened against orange ≈ orange (screen with near-black is identity), so the stroke region appears similar to the underlay color.
- Tile 4 (overlay): **RENDERER STUB** — the composite program's blend-mode switch (`packages/renderer-webgl/src/programs/composite-program.ts:setBlendForMode`) has no `overlay` case, so it falls through to `normal`. Should look identical to source-over. Label flagged `(stub)`.
- Tile 5 (destination-out): the variant erases the underlay where they overlap; the underlay's halo (where it extends past the variant) remains visible.

---

## Cross-preset check

Switch the base preset dropdown through Pencil → Marker → Acrylic Round →
Acrylic Flat → Watercolor Soft → Watercolor Wash. **Every row should still
show the same qualitative progression** (e.g. opacity tiles still go faint
→ dark; smoothing.amount still goes jagged → smooth). Some presets dampen
overall (Watercolor Wash has `strokeOpacity: 0.35`, so everything is
faint), but the *spread within each row* should remain readable.

---

## Evaluation results — Pencil capture

Last evaluated against `screenshots/visual-tests/preset-pencil/` after
the threshold-tuning pass. Re-run `pnpm capture:visual-tests` to refresh
and re-check this table.

| # | Row | Status | Notes |
|---|-----|--------|-------|
| 00 | stamp/size | ✅ PASS | Tiny dot → big disk; areas roughly geometric. |
| 01 | stamp/opacity | ✅ PASS | Even perceptual steps from faint to solid. |
| 02 | path/spacing.base | ✅ PASS | Solid → scalloped → discrete dots. |
| 03 | path/spacing.minDistance | ✅ PASS | Solid → ribbon-of-discs → 1-2 stamps. |
| 04 | path/smoothing.mode | ⚠️ PARTIAL | EMA visibly smooths; catmull/bezier/hybrid are indistinguishable from `none` on a dense triangle-wave input — see row spec for known limitation. |
| 05 | path/smoothing.amount | ✅ PASS | Sharp zigzag → nearly straight. |
| 06 | shape/kind | ✅ PASS | All 5 kinds render distinctly. `custom` samples a baked-in star shape asset via TEXTURE1. |
| 07 | shape/hardness | ✅ PASS | Soft halo → crisp disk. |
| 08 | shape/aspectRatio | ✅ PASS | Thin ellipse → circle. |
| 09 | shape/rotation | ✅ PASS | Elliptical stamp tilts through −90°..+90°. |
| 10 | texture/kind | ✅ PASS | All 5 kinds visually distinct. |
| 11 | texture/scale | ✅ PASS | Coarse → fine; capped at 3.0 since the demo-noise texture is 128px. |
| 12 | texture/mapping | ✅ PASS | per-stamp = identical parallel strokes; per-stroke = phase-shifted across strokes; rolling = continuous doc-space grid. |
| 13 | dynamics/pressure→size | ✅ PASS | Uniform → narrow-thick-narrow taper. |
| 14 | dynamics/pressure→opacity | ✅ PASS | End stamps progressively fade as influence rises. |
| 15 | dynamics/tilt-x→rotation | ✅ PASS | Off: uniform; on: stamps twist as tilt sweeps −1→+1. |
| 16 | dynamics/jitter.position | ✅ PASS | Clean line → fuzzy edges. |
| 17 | dynamics/jitter.size | ✅ PASS | Uniform → bumpy-ribbon. |
| 18 | dynamics/jitter.opacity | ✅ PASS | Uniform stamps → mixed opaque + transparent stamps. |
| 19 | dynamics/jitter.rotation | ✅ PASS | Aligned → fully scattered ellipse orientations. |
| 20 | composite/strokeOpacity | ✅ PASS | Faint → solid stroke. |
| 21 | composite/blendMode | ✅ PASS | source-over covers, multiply darkens, screen lightens, overlay falls through to source-over (labelled stub), destination-out cuts a hole through the underlay's halo. |

**Summary:** 21 / 22 PASS, 1 PARTIAL (smoothing.mode — known input-density
limitation), plus `overlay` as a single stubbed tile in row 21.
Remaining engine gap: `overlay` blend mode (deferred — needs a custom
composite shader, not a blend-func change).
