# Visual Review: Crayon Brush — Iteration 1

**Date:** 2026-05-24
**Reviewer:** Codex Visual Judge (automated)
**Scenario:** `starter-brushes.crayon`
**Verdict:** NOT ACCEPTED

---

## Known Limitations Affecting This Review

1. **All strokes use a fixed dark gray INK color** (r=0.13, g=0.13, b=0.13, saturation=0, hue=0) — not a saturated crayon color. This is a known eval-system limitation that dramatically impacts medium readability scoring, as real crayons are recognizable partly through their waxy, saturated pigment deposit. The grayscale output makes texture assessment the primary remaining signal.
2. **No reference image available** at `references/brushes/crayon/reference.png`. The reference match score is assessed against the written reference prompt description only.
3. **Vision model unavailable** — this review is based on quantitative metrics (`metrics.json`) and the QA configuration. Screenshots could not be visually inspected.

---

## Brush: Crayon (preset-crayon)

**Verdict:** not accepted
**Medium readability score:** 3 / 10
**Reference match score:** 2 / 10
**Usability score:** 3 / 10

### Scores Explained

| Criterion | Score | Rationale |
|-----------|-------|-----------|
| Medium readability | **3/10** | Grayscale output is the dominant problem — strokes read as gray pencil/charcoal, not wax crayon. Even ignoring color, the coverage is too low (~6-7%) and luminance variation (paper tooth indicator) is below threshold (stdDev=0.005 vs min 0.01). The strokes do not currently read as crayon. |
| Reference match | **2/10** | The reference prompt specifies Crayola-style saturated blue, directional wax-streak striation, visible paper tooth, and irregular edges. The engine output is grayscale, low-coverage, and lacks the characteristic wax-streak variance. No meaningful match to the described reference. |
| Usability | **3/10** | In its current state the brush deposits a faint, nearly uniform gray scuff that does not respond meaningfully to pressure or buildup. A user would not reach for this brush. |

### What reads correctly

- The fast stroke tile (tile 4) shows measurably different coverage (0.180 vs ~0.065) from the other tiles, which passes the distinct-from check. This suggests the stroke-spacing / speed variation is working at the rendering level.
- The engine does not crash and renders deterministically. The preset is registered and the QA scenario exists.

### What reads incorrectly

1. **All strokes are grayscale (saturation=0, hue=0).** Crayon is fundamentally a colored medium. Without saturated pigment, the brush cannot read as crayon regardless of texture quality. This is an eval-system limitation (fixed INK color), not a brush tuning issue, but it prevents meaningful readability assessment.

2. **Pressure response is not visible in any metric:**
   - Coverage is nearly identical across tiles 0 (0.071), 1 (0.064), 2 (0.067), 3 (0.067)
   - Mean luminance is practically identical across all tiles (~0.129-0.130)
   - The monotonic coverage check fails (tau=0.200, want ≥0.3)
   - The light-vs-heavy luminance check fails (delta=0.001, want ≥0.05)
   - The light-vs-heavy coverage check fails (delta=0.004, want ≥0.05)
   - **Conclusion:** Pressure variation is not producing visible differences in the output.

3. **Paper tooth is insufficient.** Luminance stdDev for light pressure is 0.005 (want ≥0.01). The stroke coverage is so low overall that the white paper dominates, but the variation within the covered area is too uniform — there's no visible tooth texture or wax-grain variation.

4. **Wax buildup does not occur.** The buildup tile (tile 3, 5x passes) is statistically identical to the medium pressure single-pass tile (tile 1) in both coverage (0.067 vs 0.064) and luminance (both 0.130). The buildup check fails with delta=0.000 (want ≥0.03). Five overlapping strokes produce the same result as one stroke.

5. **Coverage is too low across all pressure tiles.** Tiles 0-3 all fall below the minimum coverage threshold of 0.12. At ~6-7% coverage, the strokes are extremely faint — more like a light pencil scuff than a crayon deposit.

6. **Fast stroke behaves counterintuitively.** The fast stroke (tile 4) has *higher* coverage (0.180) than the medium pressure stroke (0.064). The intent says fast stroke should leave a "thinner, more broken deposit" — the metric shows the opposite: the fast stroke covers nearly 3x more area. This suggests the spacing increase may be combined with a size/opacity change that overcompensates, or the spacing widening spreads stamp positions across more pixels, increasing the bounding area counted as "covered."

### Detailed answers to specific questions

#### 1. Do the strokes show directional wax streaks (the cos-based texture)?
**Cannot confirm from metrics alone.** The luminance stdDev of 0.005-0.007 across all tiles is very low — this suggests minimal texture variation. For directional wax streaks to be visible, the luminance stdDev would need to be significantly higher (>0.01 at minimum, ideally >0.02). The metric signal check for luminance variance in tile 0 explicitly fails (stdDev=0.005 < min 0.01). This strongly suggests the texture is either too subtle or not rendering as expected.

#### 2. Are streaks aligned with stroke direction?
**Cannot determine from metrics.** The texture configuration (`texture: { kind: 'crayon', mapping: 'per-stroke', scale: 1.2 }`) with per-stroke mapping should align streaks along the stroke direction (U axis). The cos-based texture with `valueNoise2(u * 3, v * 18)` should produce horizontal streaks. But if the texture strength is too low relative to the base opacity, the streaks may be invisible.

#### 3. Does the texture look like a natural crayon?
**No.** Based on available data: coverage is too low (6-7%), luminance variation is too uniform (stdDev ~0.005), and the output is grayscale. There is no evidence of natural wax-streak character.

#### 4. Is there visible paper tooth in light pressure?
**No.** The luminance stdDev metric (0.005) indicates insufficient luminance variation. The coverage is low (0.071), which means the paper dominates, but the variation across the stroke area is too uniform — there's no toothy "speckle" pattern.

#### 5. Does heavy pressure fill more?
**No.** Coverage is nearly identical: light=0.071, heavy=0.067. In fact, heavy pressure coverage is slightly *lower* than light pressure, which is directionally wrong.

#### 6. Does the 5x buildup tile look darker/more saturated?
**No.** Buildup luminance (0.130) is identical to medium pressure (0.130). Coverage is also nearly identical (0.067 vs 0.064). Five passes produce no additional pigment deposition.

#### 7. Does the fast stroke look different from medium pressure?
**Yes, but in the wrong direction.** The fast stroke has nearly 3x the coverage (0.180 vs 0.064) of the medium pressure stroke. For a fast stroke that should be "thinner and more broken," this is backward. The fast stroke *passes* the distinct-from check but with unexpected polarity.

#### 8. What is the most impactful tuning change?
**Raise base opacity / pigment deposition.** The core issue is that coverage is ~6-7% instead of the 20-40%+ expected for crayon strokes. The opacity values (0.4/0.55/0.85) combined with pressure→opacity influence (0.35/0.35/0.5) are producing very faint marks. The most impactful single change would be to increase the base stamp opacity such that even light pressure deposits visible coverage (>15-20%), and the pressure range produces clearly distinct coverage levels.

### Main visual problems (in priority order)

1. **Grayscale color** — eval system limitation but cripples readability scoring
2. **Severely insufficient coverage** — even heavy pressure deposits only ~6.7% coverage
3. **No pressure response** — light, medium, and heavy pressure are indistinguishable
4. **No wax buildup** — 5 passes = 1 pass
5. **No paper tooth variance** — luminance stdDev too low
6. **Fast stroke polarity is inverted** — faster = more coverage
7. **Texture may be too subtle** — based on low luminance stdDev across all tiles

### Recommended tuning changes

| # | Change | Target | Priority |
|---|--------|--------|----------|
| 1 | Increase base stamp opacity (e.g., 0.7/0.85/1.0 instead of 0.4/0.55/0.85) | Raise coverage to 20-50% range across pressure sweep | Critical |
| 2 | Widen pressure→opacity influence range (e.g., 0.2/0.5/0.8 instead of 0.35/0.35/0.5) | Create measurable luminance and coverage differences between pressure levels | Critical |
| 3 | Increase crayon texture strength or reduce texture scale | Boost luminance stdDev above 0.01 for paper tooth visibility | High |
| 4 | Fix buildup: ensure repeated strokes accumulate pigment (check stamp compositing mode) | Buildup coverage should be 2-3x single pass | Critical |
| 5 | Investigate fast stroke: ensure wider spacing actually reduces coverage, not increases it | Fast stroke coverage should be lower than medium, not higher | High |
| 6 | When eval allows, use a saturated color (e.g., blue #2255CC) instead of dark gray | Enable medium readability assessment | Medium |

### Must fix before next review

1. Base opacity must be raised so that even light pressure deposits ≥15% coverage
2. Pressure response must produce measurable differences: light/medium/heavy coverage should be monotonic and distinguishable
3. Wax buildup must work: 5 passes should produce visibly more coverage than 1 pass
4. Fast stroke coverage must be lower than medium pressure coverage

### Nice to have later

- Saturated crayon color in eval renders
- Fine-tune texture scale/strength for more natural wax-streak appearance
- Add wax-crumb / loose-pigment scatter near stroke edges (per reference prompt)

---

## Per-Tile Breakdown

### Tile 0 — Light Pressure (stamp.opacity=0.4, opacityInfluence=0.35)
- Coverage: 0.071 (FAIL: below min 0.12)
- Mean luminance: 0.129
- Luminance stdDev: 0.005 (FAIL: below min 0.01)
- Expected: broken coverage, high paper tooth, lighter overall value
- Status: coverage is broken but only because it's too faint overall. No paper tooth visible in variance metric.

### Tile 1 — Medium Pressure (stamp.opacity=0.55, opacityInfluence=0.35)
- Coverage: 0.064 (FAIL)
- Mean luminance: 0.130
- Expected: moderate coverage, directional wax streaks, good saturation
- Status: indistinguishable from tiles 0, 2, 3. No directional streaks detectable in metrics.

### Tile 2 — Heavy Pressure (stamp.opacity=0.85, opacityInfluence=0.5)
- Coverage: 0.067 (FAIL)
- Mean luminance: 0.130
- Expected: near-solid fill, faint streaks still visible
- Status: nearly identical to light pressure. Coverage should be 3-5x higher than current.

### Tile 3 — Buildup 5x (strokesPerTile=5)
- Coverage: 0.067 (FAIL: should be 2-3x tile 1 coverage)
- Mean luminance: 0.130 (FAIL: should be darker than tile 1)
- Expected: repeated passes increase saturation and fill coverage
- Status: identical to single-pass tiles. Buildup not functioning.

### Tile 4 — Fast Stroke (path.spacing.base increased)
- Coverage: 0.180 (PASSES coverage check, PASSES distinct-from tile 1 check)
- Mean luminance: 0.130
- Expected: thinner, more broken deposit than medium pressure
- Status: coverage is 3x medium pressure — inverted behavior. The wider spacing may be expanding the stroke's bounding footprint.

---

## Scoring Summary

| Criterion | Minimum | Actual | Status |
|-----------|---------|--------|--------|
| Medium readability | ≥ 7 | 3 | FAIL |
| Reference match | ≥ 7 | 2 | FAIL |
| Usability | ≥ 7 | 3 | FAIL |
| Deterministic | must pass | pass | OK |
| No crash | must pass | pass | OK |
| Registered | must pass | pass | OK |
| Documented | must pass | pass | OK |
| QA-capable | must pass | pass | OK |
| Backward compatible | must pass | assumed pass | OK |

**Overall verdict: Not accepted.** Scores are well below the ≥7 threshold. The brush needs tuning on opacity, pressure response, wax buildup, and fast-stroke behavior before the next review.

---

## Next Steps

1. Implement tuning changes #1-5 from the recommended changes table above
2. Re-run eval to generate new screenshots and metrics
3. Schedule review 2 with vision-capable model to inspect actual screenshot imagery
