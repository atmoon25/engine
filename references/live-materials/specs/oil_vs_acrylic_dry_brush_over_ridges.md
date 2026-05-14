# Oil vs Acrylic Dry Brush Over Ridges

## Reference ID

`oil_vs_acrylic_dry_brush_over_ridges`

## Metadata

- **Family**: comparison
- **Category**: comparison
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for oil vs acrylic dry brush over dry thick ridged paint.

## Expected Visual Behavior

Side by side: oil dry brush (left) may partially rework and disturb the old paint, with some smear visible. Acrylic dry brush (right) catches ONLY ridge tops with zero disturbance of old paint. Valleys remain untouched. The difference in material stability is stark.

## What To Look For

1. Oil: partial rework and disturbance
2. Acrylic: ridge-top-only catching
3. Same base ridges and dry brush
4. Material is the only variable

## Failure Signs

1. Both sides behave identically
2. Acrylic ridges smear like oil
3. Oil ridges stay fixed like acrylic
4. Dry brush deposits everywhere regardless of topography

## Related QA / Production Scenarios

- `oil-vs-acrylic-dry-brush-over-ridges`

## Review Checklist

- [ ] Oil shows some disturbance
- [ ] Acrylic shows zero disturbance
- [ ] Same base conditions
- [ ] Only material differs

## Approval Criteria

- [ ] Oil shows partial rework of old paint
- [ ] Acrylic shows clean ridge-top-only catching
- [ ] Base ridges and dry brush technique match
- [ ] The material stability difference is dramatic
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/oil_vs_acrylic_dry_brush_over_ridges.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/oil_vs_acrylic_dry_brush_over_ridges/`.
- Rejected images go to `generated/rejected/oil_vs_acrylic_dry_brush_over_ridges/` with notes.
