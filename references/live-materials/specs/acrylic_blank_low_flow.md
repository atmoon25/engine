# Acrylic Blank Low Flow

## Reference ID

`acrylic_blank_low_flow`

## Metadata

- **Family**: acrylic
- **Category**: blank-deposit
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for low-flow acrylic paint on blank canvas. This is the baseline for acrylic deposit at minimal flow.

## Expected Visual Behavior

Dry, broken, textured marks with scratchy character. Canvas grain is clearly visible through the paint. Coverage is light with controlled, slightly crisp edges. The paint deposit is broken and irregular. Distinctly more graphic and less creamy than oil low flow.

## What To Look For

1. Dry broken textured marks
2. Canvas grain visible
3. Controlled slightly crisp edges
4. Scratchy acrylic character

## Failure Signs

1. Looks like transparent marker or watercolor
2. No dry texture visible
3. Full opaque paint everywhere despite low flow
4. Indistinguishable from oil low flow

## Related QA / Production Scenarios

- `acrylic-blank-low-flow`

## Review Checklist

- [ ] Dry broken texture
- [ ] Canvas grain visible
- [ ] Controlled crisp edges
- [ ] Distinct from oil low flow

## Approval Criteria

- [ ] Paint is clearly acrylic (dry, graphic)
- [ ] Canvas texture is visible
- [ ] Edges are controlled, slightly crisp
- [ ] Visibly different from oil low flow
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/acrylic_blank_low_flow.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/acrylic_blank_low_flow/`.
- Rejected images go to `generated/rejected/acrylic_blank_low_flow/` with notes.
