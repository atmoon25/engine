# Visual Review Protocol

## Purpose

This protocol defines how Codex Visual Judge sessions inspect, score, and report on brush QA screenshots. The goal is consistent, actionable reviews that drive brush tuning iteratively.

## Judge Session Flow

1. **Receive batch**: Hermes provides the batch of brush IDs, screenshot paths, and reference image paths.
2. **Load reference**: View the reference image first (if available) to establish the visual target.
3. **Load QA board**: View the engine-generated QA screenshot for each brush.
4. **Score**: Assign scores on three axes (medium readability, reference match, usability).
5. **Document**: Write structured report to `docs/brush-qa/reviews/YYYY-MM-DD-<brush-family>-review-<number>.md`.
6. **Exit**: Judge session terminates after writing the report.

## Image Viewing Budget

- Maximum 30 image views per Codex/Kimi 2.6 session.
- Each QA board counts as ~1 view (may be a composite).
- Dry media batch: 4 brushes × 1 QA board = 4 views + 4 reference = 8 views.
- Watercolor batch: 2 brushes × 1 QA board = 2 views + 2 reference = 4 views.
- Ink/marker batch: 2 brushes × 1 QA board = 2 views + 2 reference = 4 views.
- Digital basics batch: 3 brushes × 1 QA board = 3 views + 3 reference = 6 views.
- Total for full review: ~22 views (within the 30-view limit).

## Report Template

Every visual judge session must write a markdown report to:

```
docs/brush-qa/reviews/YYYY-MM-DD-<brush-family>-review-<number>.md
```

Each brush review block:

```markdown
## Brush: <name>

**Verdict:** accepted / close / not accepted
**Medium readability score:** 1–10
**Reference match score:** 1–10
**Usability score:** 1–10

### What reads correctly
- ...

### What reads incorrectly
- ...

### Main visual problems
- ...

### Recommended tuning changes
- ...

### Must fix before next review
- ...

### Nice to have later
- ...
```

## Scoring Rubric

### Medium Readability (1–10)

| Score | Meaning |
|-------|---------|
| 10 | Unmistakably the medium. No ambiguity. |
| 8–9 | Clearly the medium. Minor imperfections but identity is obvious. |
| 6–7 | Recognizable but has a notable quality that dilutes the identity. |
| 4–5 | Ambiguous. Could be confused with another medium. |
| 1–3 | Unreadable. Does not read as the intended medium. |

### Reference Match (1–10)

| Score | Meaning |
|-------|---------|
| 10 | Pixel-perfect match to reference. |
| 8–9 | Close match. Small differences in texture density, edge character, or color. |
| 6–7 | Moderate match. Same overall character but notable differences. |
| 4–5 | Weak match. Same medium family but wrong texture/edge/density. |
| 1–3 | No meaningful match to reference. |

### Usability (1–10)

| Score | Meaning |
|-------|---------|
| 10 | Pleasurable to use. Would reach for this brush. |
| 8–9 | Good. Slight roughness but functional. |
| 6–7 | Adequate. Gets the job done with some frustration. |
| 4–5 | Rough. Noticeable artifacts or missing behavior. |
| 1–3 | Broken. Would not use in its current state. |

## Review Rules

1. **Be precise**: "Edge is too smooth" is better than "doesn't look right." Include what you'd change (texture frequency, pressure curve, grain strength).
2. **Prioritize**: Must-fix items block acceptance. Nice-to-haves are deferred.
3. **Compare to reference**: The reference image is the visual target. State how and where the engine output differs.
4. **Don't review what isn't there**: If a feature doesn't exist (e.g., wet-paint simulation for dry media), don't deduct for it. Score what is present.
5. **One QA board per brush**: Optimize boards to capture all relevant behaviors in a single composite view.

## When to Stop Iterating

- **Accepted**: Scores ≥ 7 and no must-fix items. Move to next brush.
- **Stuck**: After 3 iterations with no meaningful improvement, escalate to Hermes with analysis of root cause (engine limitation vs. tuning issue vs. missing primitive).
- **Partial**: If a brush cannot fully match its reference due to engine capability gaps, document the gaps and accept the brush as "scaffolded" with notes.
