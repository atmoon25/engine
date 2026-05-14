# Watercolor Dry Brush

## Reference ID

`watercolor_dry_brush`

## Metadata

- **Family**: watercolor
- **Category**: load
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for watercolor dry brush technique.

## Expected Visual Behavior

Broken, skipping mark across textured watercolor paper. Paper tooth and texture prominently visible. Pigment deposited only on paper high points. Scratchy irregular texture. Brush skips across surface leaving interrupted pigment trails. Paper valleys remain white.

## What To Look For

1. Broken skipping mark
2. Paper tooth prominent
3. Pigment on high points only
4. Scratchy irregular texture

## Failure Signs

1. Continuous unbroken stroke
2. Paper texture not visible
3. Looks like diluted wash instead of dry brush
4. Pigment fills valleys evenly

## Related QA / Production Scenarios

- `watercolor-dry-brush`

## Review Checklist

- [ ] Broken skipping stroke
- [ ] Paper tooth dominance
- [ ] High-point-only pigment
- [ ] Scratchy texture character

## Approval Criteria

- [ ] Stroke is clearly broken and skipping
- [ ] Paper texture dominates the mark
- [ ] Pigment only on high points of paper
- [ ] Dry brush character, not diluted wash
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/watercolor_dry_brush.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/watercolor_dry_brush/`.
- Rejected images go to `generated/rejected/watercolor_dry_brush/` with notes.
