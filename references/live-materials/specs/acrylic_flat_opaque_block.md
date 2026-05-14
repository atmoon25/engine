# Acrylic Flat Opaque Block

## Reference ID

`acrylic_flat_opaque_block`

## Metadata

- **Family**: acrylic
- **Category**: blank-deposit
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for medium-body acrylic block-in coverage.

## Expected Visual Behavior

Flat, even opaque coverage across the stroke. Subtle bristle texture visible within the paint film. Clean, graphic edges — controlled but not digitally perfect. Even consistent paint film with acrylic character. Paint looks deliberately placed.

## What To Look For

1. Flat even opaque coverage
2. Subtle bristle texture in film
3. Clean graphic edges
4. Consistent acrylic character

## Failure Signs

1. Looks like a solid digital rectangle
2. No bristle texture visible
3. Edges are too soft or too hard
4. Coverage is uneven or patchy

## Related QA / Production Scenarios

- `acrylic-flat-opaque-block`
- `acrylic-medium-body`

## Review Checklist

- [ ] Flat even coverage
- [ ] Bristle texture visible
- [ ] Clean graphic edges
- [ ] Consistent across stroke

## Approval Criteria

- [ ] Paint is flat and evenly opaque
- [ ] Subtle bristle texture is visible
- [ ] Edges are clean but organic
- [ ] Consistent acrylic character throughout
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/acrylic_flat_opaque_block.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/acrylic_flat_opaque_block/`.
- Rejected images go to `generated/rejected/acrylic_flat_opaque_block/` with notes.
