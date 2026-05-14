# Watercolor Bloom

## Reference ID

`watercolor_bloom`

## Metadata

- **Family**: watercolor
- **Category**: surface-interaction
- **Status**: planned
- **Canonical format**: png-1024x256 (or 1024x512 for square-ish references)

## Purpose

Establish the canonical visual target for a watercolor bloom (backrun/cauliflower).

## Expected Visual Behavior

Central lighter area where water displaced pigment. Pigment pushed outward in irregular organic cauliflower patterns. Darker pigment ring at the bloom boundary. Irregular organic edge — not circular or geometric. Characteristic branching bloom morphology.

## What To Look For

1. Light center from water displacement
2. Irregular cauliflower patterns
3. Darker pigment boundary ring
4. Organic bloom morphology

## Failure Signs

1. No cauliflower or irregular pattern
2. Bloom looks like a circular gradient
3. Too regular or digital-looking
4. No pigment concentration at boundaries

## Related QA / Production Scenarios

- `watercolor-bloom`

## Review Checklist

- [ ] Light displaced center
- [ ] Cauliflower pattern present
- [ ] Darker boundary ring
- [ ] Organic irregular shape

## Approval Criteria

- [ ] Bloom pattern is organic and irregular
- [ ] Center is lighter, boundary is darker
- [ ] Characteristic watercolor cauliflower morphology
- [ ] Not a simple radial gradient
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/watercolor_bloom.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/watercolor_bloom/`.
- Rejected images go to `generated/rejected/watercolor_bloom/` with notes.
