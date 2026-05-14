# Oil vs Acrylic Blank Canvas

## Reference ID

`oil_vs_acrylic_blank`

## Metadata

- **Family**: comparison
- **Category**: comparison
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for side-by-side oil vs acrylic on blank canvas. The material family should be the only variable.

## Expected Visual Behavior

Side by side: oil stroke (left) looks creamier, has softer edges, and shows internal buttery streaks. Acrylic stroke (right) looks more direct, opaque, and graphic with cleaner edges. Both use the same color, same stroke length, same canvas, and same approximate brush width.

## What To Look For

1. Oil: creamy and soft
2. Acrylic: direct and graphic
3. Same color and stroke dimensions
4. Material is the only variable

## Failure Signs

1. Oil and acrylic strokes look identical
2. Different stroke widths or colors
3. Background differs between sides
4. One side is clearly a different brush size

## Related QA / Production Scenarios

- `oil-vs-acrylic-blank`

## Review Checklist

- [ ] Oil is creamier than acrylic
- [ ] Acrylic is more direct than oil
- [ ] Same color and dimensions
- [ ] Only material differs

## Approval Criteria

- [ ] Oil and acrylic are clearly distinguishable
- [ ] Oil has creamier body and softer edges
- [ ] Acrylic has more direct opaque coverage
- [ ] All other variables are controlled
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/oil_vs_acrylic_blank.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/oil_vs_acrylic_blank/`.
- Rejected images go to `generated/rejected/oil_vs_acrylic_blank/` with notes.
