# Crayon — Acceptance Criteria

## Universal Quality Bar (all must pass)

- [ ] **Readability:** The engine stroke reads as a waxy crayon on toothy
  paper. A casual user correctly identifies it as "crayon".
- [ ] **Deterministic:** QA screenshots are byte-identical across runs with
  `?deterministic=1`.
- [ ] **No crash:** The crayon preset never causes a runtime error in the
  demo, eval system, or screenshot capture scripts.
- [ ] **Registered:** The crayon preset `preset-crayon` is registered in the
  engine and appears in the demo Sketch brush family.
- [ ] **Documented:** Reference prompt and acceptance criteria exist in
  `references/brushes/crayon/`.
- [ ] **QA-capable:** A deterministic QA board scenario exists at
  `apps/demo/src/qa/starter-brushes/crayon.ts` and is registered in the eval
  intent registry.
- [ ] **Backward compatible:** Adding the crayon preset does not change
  behaviour of any existing brush.

## Crayon-Specific Quality Criteria

### Texture (highest priority)

- [ ] The stroke shows **directional wax-streak striation**: visible parallel
  lighter/darker bands running along the stroke direction (U axis under
  per-stroke mapping).
- [ ] The streaks are **not perfectly ruled lines** — they have subtle
  cross-axis noise that breaks up regularity (the existing `crayon` texture
  kind provides this via `valueNoise2(u * 3, v * 18)`).
- [ ] **Paper tooth** is visible: small white gaps in the coverage where the
  paper surface shows through.
- [ ] The texture does NOT look like chalk (chunky dropout), grain (bristly
  speckle), or paper-grain (dense fractal noise).

### Edge character

- [ ] Edges are moderately irregular — not perfectly smooth/aliased, not
  heavily scattered.
- [ ] Under light pressure the stroke edges are more broken and reveal more
  paper.
- [ ] Under heavy pressure the edges tighten and the stroke interior fills
  more solidly.

### Pressure response

- [ ] **Light pressure** (~0.3): broken coverage, high tooth visibility,
  lighter overall value.
- [ ] **Medium pressure** (~0.6): moderate coverage, visible directional
  streaks, good colour saturation.
- [ ] **Heavy pressure** (~0.95): near-solid fill, streaks still faintly
  visible, maximum colour density.

### Build-up behaviour

- [ ] **Repeated passes** over the same area increase saturation and fill
  coverage (crayon wax builds up).
- [ ] After 4–5 passes the area should approach solid coverage with slightly
  darker pooled wax.

### Stroke feel

- [ ] The stroke reads as **dry media** — no watercolour bloom, no bleeding,
  no wet edge darkening.
- [ ] The stroke reads as **wax** (crayon) — not graphite, not chalk, not
  marker, not airbrush.

### Visual comparison to reference

- [ ] The engine output matches the reference image in:
  - Directional streak character (present and oriented along stroke direction)
  - Tooth density (paper peeks through at similar frequency)
  - Edge irregularity (moderate breakup, not perfectly clean)
  - Overall saturation and chalky-wax feel
- [ ] Differences are documented — any gaps are understood as engine
  capability limits, not tuning errors.

## Scoring Thresholds

| Criterion | Minimum score | Status |
|-----------|--------------|--------|
| Medium readability | ≥ 7 / 10 | |
| Reference match | ≥ 7 / 10 | |
| Usability | ≥ 7 / 10 | |

## Acceptance Verdict

All universal checks pass AND all three scores ≥ 7 AND no must-fix issues
outstanding: **Accepted**.

Otherwise, document remaining gaps and iterate.
