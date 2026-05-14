# Oil Dry Brush Through Wet

## Reference ID

`oil_dry_brush_through_wet`

## Metadata

- **Family**: oil
- **Category**: surface-interaction
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for a dry oil brush dragged through wet thick paint.

## Expected Visual Behavior

A dry brush (low load, high texture) of burnt sienna dragged through wet thick blue oil paint. The dry bristles break through the wet surface, creating a skipping contact pattern. The wet blue paint is partially disturbed. Scratched or dragged texture marks are visible. The burnt sienna deposits only where bristles actually touch.

## What To Look For

1. Broken skipping contact pattern
2. Wet paint surface disturbed
3. Scratched/dragged texture marks
4. Sienna deposits only at contact points

## Failure Signs

1. Wet paint completely unaffected
2. Dry brush only lowers opacity on top
3. No texture interaction between brush and paint
4. Result looks like a simple overlay

## Related QA / Production Scenarios

- `oil-dry-brush-through-wet`

## Review Checklist

- [ ] Broken contact pattern
- [ ] Wet paint disturbed
- [ ] Texture interaction visible
- [ ] Not a simple overlay

## Approval Criteria

- [ ] Dry brush visibly breaks through wet surface
- [ ] Skipping/broken contact is clear
- [ ] Wet paint shows disturbance
- [ ] Bristle marks are directional
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/oil_dry_brush_through_wet.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/oil_dry_brush_through_wet/`.
- Rejected images go to `generated/rejected/oil_dry_brush_through_wet/` with notes.
