# Acrylic Over Tacky Drag

## Reference ID

`acrylic_over_tacky_drag`

## Metadata

- **Family**: acrylic
- **Category**: surface-interaction
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for acrylic dragged over a tacky surface — the resistance phase.

## Expected Visual Behavior

A white brush dragged across tacky blue acrylic paint. The brush encounters visible resistance — the stroke breaks and drags irregularly. Rough streaks and torn-looking texture where paint catches and skips. Partial, uneven pickup. The surface resistance disturbs the paint deposit.

## What To Look For

1. Visible brush resistance
2. Irregular broken stroke
3. Rough torn texture
4. Uneven partial pickup

## Failure Signs

1. Tacky behaves same as wet
2. Tacky behaves same as dry
3. No rough drag or breaking visible
4. Stroke deposits cleanly with no resistance signs

## Related QA / Production Scenarios

- `acrylic-over-tacky-drag`

## Review Checklist

- [ ] Brush resistance visible
- [ ] Stroke breaks irregularly
- [ ] Rough torn texture present
- [ ] Partial uneven pickup

## Approval Criteria

- [ ] Resistance to brush is visually apparent
- [ ] Stroke is irregular and broken
- [ ] Torn/dragged texture is visible
- [ ] Clearly different from wet or dry interaction
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/acrylic_over_tacky_drag.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/acrylic_over_tacky_drag/`.
- Rejected images go to `generated/rejected/acrylic_over_tacky_drag/` with notes.
