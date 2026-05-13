# Oil vs Acrylic Over Wet Thick

## Reference ID

`oil_vs_acrylic_over_wet_thick`

## Metadata

- **Family**: comparison
- **Category**: comparison
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for oil vs acrylic interaction over wet thick paint.

## Expected Visual Behavior

Side by side: oil (left) deeply smears and picks up the base paint, creating rich ribbons and color carry. Acrylic (right) interacts but is more controlled, with less endless workability and less color displacement. Both use the same base paint, same stroke color, and same technique.

## What To Look For

1. Oil: rich smear and color carry
2. Acrylic: controlled interaction
3. Same base and stroke colors
4. Material is the only variable

## Failure Signs

1. Both sides behave identically
2. Acrylic smears as much as oil
3. Oil does not show pickup or smear
4. Different base paint colors or thickness

## Related QA / Production Scenarios

- `oil-vs-acrylic-over-wet-thick`

## Review Checklist

- [ ] Oil shows more smear/carry
- [ ] Acrylic shows more control
- [ ] Same base conditions
- [ ] Only material differs

## Approval Criteria

- [ ] Oil shows deep smear and color carry
- [ ] Acrylic shows controlled, limited interaction
- [ ] Base paint and stroke are identical
- [ ] Material difference is unambiguous
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/oil_vs_acrylic_over_wet_thick.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/oil_vs_acrylic_over_wet_thick/`.
- Rejected images go to `generated/rejected/oil_vs_acrylic_over_wet_thick/` with notes.
