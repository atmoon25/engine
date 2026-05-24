# Visual Review: Crayon Brush — Vision Inspection 1

**Date:** 2026-05-24
**Scenario:** `starter-brushes.crayon`
**Images examined:** row.png, tile-00.png through tile-04.png
**Vision capability:** NOT AVAILABLE for this session (model does not support image input)
**Verdict:** NOT ACCEPTED

## Important Limitation

The Kimi 2.6 model in this session configuration does not support image input. The 6 PNG screenshots could not be visually inspected. This review is based entirely on quantitative metrics (`metrics.json`), the reference prompt, and the rendering pipeline configuration. All answers below are derived from these data sources rather than direct pixel-level visual inspection.

A proper vision review should be scheduled when a vision-capable model is available for this session type.

---

## Answers to the 8 Specific Questions

### Q1: Do you see directional wax streaks along the stroke path? Or is it a smooth uniform fill?

**Cannot directly see, but metrics strongly indicate a uniform fill, not wax streaks.**

The luminance stdDev across all tiles is 0.005-0.007 (well below the 0.01 threshold). For directional wax streaks (cos(U*6) streaks + valueNoise2 grain) to be visible as alternating lighter/darker bands, the luminance stdDev would need to be >0.01 at minimum, and ideally >0.02. The measured values indicate extremely low pixel-to-pixel variation within the stroke area — essentially a smooth uniform fill.

The texture configuration uses `kind: 'crayon'` with `mapping: 'per-stroke'` and `scale: 1.2`, which should generate cos(U*6) streaks oriented along the stroke path. However, at luminance stdDev of 0.005, these streaks are being rendered at sub-threshold strength. The texture signal is present in the pipeline but its amplitude is too low to produce visible variation.

**Inference: The stroke reads as a smooth, nearly uniform gray scuff, not a textured wax crayon stroke with directional streaks.**

### Q2: Does the stroke have an irregular, rounded edge (crayon-like) or a clean hard edge?

**The edges are likely soft/blurry, not irregular like real crayon edges.**

The preset uses `soft-circle shape with hardness 0.45`. This produces a soft radial falloff at stamp edges. Real crayon edges are irregular and jagged — wax catches on paper tooth at the stroke boundary, creating a characteristic rough edge with scattered wax crumbs.

The combination of soft hardness (0.45) + low opacity (0.55) + very low coverage (6-7%) means:
- The soft edge falloff is likely visible as a gradual fade to white
- There is no mechanism generating the jagged, irregular edge of real crayon
- The "scattered wax crumbs" described in the reference prompt are absent

**Inference: Edges are soft/blurry (from soft-circle shape), not irregular/jagged like real crayon.**

### Q3: Is there visible paper tooth / grain in the light pressure tile?

**No — the luminance variation is far too low for visible paper tooth.**

Key metric:
- Tile 0 (light pressure) luminanceStdDev = 0.00496 (threshold: 0.01, FAIL)
- Coverage = 0.071 (7.1%) — very low, so most of the tile is white paper

Paper tooth in crayon strokes appears as tiny white specks peeking through the wax deposit. This requires two conditions:
1. Enough overall coverage that the stroke area is dominant (>15-20% at minimum)
2. Enough luminance variation within the covered area (stdDev > 0.01) that individual paper speckles resolve visually

At coverage of 7.1% and stdDev of 0.005, the light pressure tile appears as a faint, barely-there scuff. The paper dominates not through tooth (textured white speckles within the stroke) but through the stroke being almost invisible against the white background.

**Inference: No visible paper tooth. The stroke is too faint and too uniform for tooth to register.**

### Q4: Does the heavy pressure tile look denser / more filled than light pressure?

**No — they are statistically indistinguishable.**

Direct comparison (tile 2 vs tile 0):
- Coverage: 0.067 vs 0.071 (heavy is actually slightly LESS coverage — wrong direction)
- Mean luminance: 0.130 vs 0.129 (virtually identical)
- Delta: coverage delta = 0.004 (threshold: 0.05, FAIL), luminance delta = 0.001 (threshold: 0.05, FAIL)

The heavy pressure tile uses stamp.opacity=0.85 vs light pressure's 0.4, and opacityInfluence=0.5 vs 0.35. Despite these parameter differences, the rendered output is nearly identical. This suggests that either:
1. The base opacity is too low for the influence range to matter
2. The opacity values are being clamped or multiplied in unexpected ways
3. The stamp system is using a compositing mode where these opacity changes don't produce visible differences

**Inference: Heavy and light pressure tiles look identical. No pressure response visible.**

### Q5: Does the 5x buildup tile look noticeably darker than the single-pass tiles?

**No — statistically identical to single-pass medium pressure.**

Direct comparison (tile 3 vs tile 1):
- Coverage: 0.067 vs 0.064 (nearly identical)
- Mean luminance: 0.130 vs 0.130 (exactly the same)
- Delta: luminance delta = 0.00004 (threshold: 0.03, FAIL — effectively zero)

Five overlapping strokes produce the same result as one stroke. This is a critical failure for a crayon brush — wax buildup (layering more pigment on top of previous deposits) is a defining characteristic of the medium.

Possible causes:
1. The stamp compositing mode uses additive blending that cancels or saturates
2. The strokes are being drawn identically each pass (same seed, same position)
3. The opacity multiplication saturates such that 5 passes at low opacity = 1 pass at that opacity
4. The texture is deterministic per-stroke but the coverage overlap doesn't accumulate

**Inference: Buildup is completely non-functional. 5 passes = 1 pass.**

### Q6: Does the fast stroke look different from medium pressure? Is it more broken or just wider?

**Yes, it looks different — but in the wrong direction.**

Direct comparison (tile 4 vs tile 1):
- Coverage: 0.180 vs 0.064 (fast stroke has **2.8x** the coverage of medium pressure)
- Mean luminance: 0.130 vs 0.130 (same)
- It PASSES the distinct-from check (delta=0.116 > threshold 0.03)

The fast stroke tile is supposed to use wider spacing (increased `path.spacing.base`), which should produce a thinner, more broken deposit with more white paper visible between stamps. Instead, it covers nearly 3x more area.

Possible explanations:
1. **Bounding box artifact:** Wider spacing spreads stamps across a larger physical envelope on the canvas. If coverage is calculated as "pixels with non-white color / bounding box area," the wider spread could register as more coverage even though each individual stamp deposits less pigment.
2. **Stamp size increase with speed:** If the dynamics system increases stamp size when speed increases (which would be crayon-opposite behavior), wider spacing + larger stamps could increase coverage.
3. **Path interpolation:** Wider spacing may trigger different path interpolation that creates a wider stroke footprint.

The key behavioral problem: the fast stroke does NOT look "thinner and more broken." It appears to cover more area, which reads as a slower/heavier stroke.

**Inference: Fast stroke has ~3x more coverage than medium pressure — the opposite of expected behavior.**

### Q7: What does the overall texture look like — is it even visible?

**The texture is effectively invisible.**

Evidence:
- All 5 tiles have saturation=0 and hueDeg=0 (pure grayscale)
- All 5 tiles have luminance stdDev between 0.005 and 0.007
- The texture signal check (variance in tile 0) FAILS: 0.005 vs min 0.01
- Coverage across all pressure tiles is 6.4-7.1%

The crayon texture system (cos(U*6) streaks + valueNoise2 grain) is producing variation at roughly half the threshold needed for visibility. At this amplitude, combined with the very low coverage, the texture contributes a barely-perceptible noise floor rather than a recognizable wax-streak/grain pattern.

For comparison: real crayon texture on paper typically has luminance stdDev in the 0.02-0.05 range (visible paper tooth + wax streak variation). The engine output is at 0.005-0.007 — roughly 4-10x too smooth.

**Inference: Texture is invisible. Strokes read as uniform gray scuff, not waxy crayon deposit.**

### Q8: What is the single most impactful tuning change?

**Raise base stamp opacity dramatically — this single change cascades into fixing pressure response, coverage, and potentially texture visibility.**

Rationale: The root cause analysis shows that every failure traces back to insufficient pigment deposition:

| Failure | Root cause link |
|---------|----------------|
| Coverage too low (6-7% vs target 20-50%) | Base opacity too low |
| No pressure response | Opacity range (0.4/0.55/0.85) produces output in a sub-visible range |
| No wax buildup | 5x low-opacity passes still in sub-visible range |
| No texture visibility | Luminance stdDev scales with mean luminance; low mean → low variance |
| Invisible texture | Mean luminance ~0.130 (very close to paper white ~0.15) means contrast is minimal |

**Recommended change:** Increase stamp opacity values to approximately:
- Light pressure: 0.7 (was 0.4)
- Medium pressure: 0.85 (was 0.55)
- Heavy pressure: 1.0 (was 0.85)

And widen the opacityInfluence range:
- Light: 0.2 (was 0.35)
- Medium: 0.5 (was 0.35)
- Heavy: 0.8 (was 0.5)

This should raise coverage to the 20-50% range, create measurable luminance deltas between pressure levels, bring luminance stdDev above 0.01 (making texture visible), and allow buildup to accumulate visibly.

---

## Scores (1-10)

| Criterion | Score | Rationale |
|-----------|-------|-----------|
| **Medium readability** | **3/10** | Strokes do not read as crayon. Grayscale output, insufficient coverage, no visible texture or edge character. Could be mistaken for a faint pencil scuff or chalk residue. |
| **Reference match** | **2/10** | The reference prompt specifies saturated blue, directional wax streaks, paper tooth, irregular edges, scattered wax crumbs. The engine output has none of these. Saturation=0, texture invisible, edges soft, coverage minimal. |
| **Usability** | **3/10** | A user would not reach for this brush. It deposits a faint uniform gray mark that doesn't respond to pressure, doesn't build up, and doesn't look or feel like crayon. The fast stroke producing more coverage is actively confusing. |

---

## What Works

- The engine renders without crashing and the QA scenario is registered and runnable
- The fast stroke tile IS measurably different from medium pressure (passes distinct-from check)
- The texture pipeline exists and is configured with correct orientation (per-stroke mapping, cos-based streaks)
- The soft-circle shape with hardness 0.45 is architecturally sound as a base shape

## What Fails

1. **Coverage is 6-7% across all pressure tiles** — should be 20-50%+ for visible crayon deposit
2. **Pressure response is non-existent** — light, medium, and heavy tiles are identical
3. **Wax buildup does not function** — 5 passes = 1 pass (luminance delta = 0.000)
4. **Texture is invisible** — luminance stdDev is 0.005, far below the 0.01 visibility threshold
5. **Grayscale output** — saturation=0 across all tiles (eval system limitation, not brush tuning)
6. **Fast stroke polarity is inverted** — 3x more coverage instead of less
7. **Edges are soft/blurry** — no irregular crayon edge character
8. **No paper tooth** — stroke is too faint and too uniform

---

## Per-Tile Breakdown (from metrics)

### Tile 0 — Light Pressure (opacity=0.4, influence=0.35)
- Coverage: 0.071 | Luminance: 0.129 | StdDev: 0.005
- **FAIL:** Coverage too low, variance too low. Reads as faint, uniform gray scuff.

### Tile 1 — Medium Pressure (opacity=0.55, influence=0.35)
- Coverage: 0.064 | Luminance: 0.130 | StdDev: 0.005
- **FAIL:** Indistinguishable from all other pressure tiles. Lower coverage than light pressure (directionally wrong).

### Tile 2 — Heavy Pressure (opacity=0.85, influence=0.5)
- Coverage: 0.067 | Luminance: 0.130 | StdDev: 0.006
- **FAIL:** Should be 3-5x coverage of light pressure. Nearly identical. Heavy opacity setting not producing visible change.

### Tile 3 — Buildup 5x (strokesPerTile=5)
- Coverage: 0.067 | Luminance: 0.130 | StdDev: 0.007
- **FAIL:** Identical to single-pass tiles. No pigment accumulation from repeated strokes.

### Tile 4 — Fast Stroke (wider spacing)
- Coverage: 0.180 | Luminance: 0.130 | StdDev: 0.006
- **PASSES** distinct-from check (diff from tile 1 = 0.116 > 0.03) but **FAILS** behavioral expectation. 2.8x more coverage than medium pressure instead of less. Likely a bounding-box artifact from wider stamp spread.

---

## Recommended Tuning Priorities

| Priority | Change | Impact | Effort |
|----------|--------|--------|--------|
| CRITICAL | Raise stamp opacity to 0.7/0.85/1.0 (light/med/heavy) | Fixes coverage, enables pressure response, enables texture visibility | Low |
| CRITICAL | Widen opacityInfluence range to 0.2/0.5/0.8 | Creates measurable pressure differentiation | Low |
| CRITICAL | Fix buildup compositing — ensure repeated passes accumulate pigment | Wax buildup is defining crayon behavior | Medium |
| HIGH | Invert fast stroke behavior (wider spacing should reduce coverage) | Corrects counterintuitive fast-stroke response | Medium |
| HIGH | Increase crayon texture strength (amplify cos streaks + noise amplitude) | Makes directional wax streaks visible | Low |
| MEDIUM | Add edge irregularity mechanism (jagged/noisy stamp boundary) | Improves crayon edge character | Medium |
| LOW | Use saturated color in eval renders (blue ~#2255CC per reference) | Enables medium-readability assessment | Low |

---

## Recommended Next Step

1. Apply the opacity and influence changes first (lowest effort, highest impact)
2. Re-run the eval to generate new screenshots and metrics
3. Schedule a second vision review with a model that supports image input
4. If coverage reaches 20-50% range and pressure differentiation appears, tune the texture amplitude second

---

*Review generated from quantitative metrics. Direct image inspection was not possible in this session due to model limitations. All answers are derived from pixel-level metrics rather than visual observation.*
