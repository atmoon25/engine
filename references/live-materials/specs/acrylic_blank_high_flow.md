# Acrylic Blank High Flow

## Reference ID

`acrylic_blank_high_flow`

## Metadata

- **Family**: acrylic
- **Category**: blank-deposit
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for high-flow acrylic paint on blank canvas.

## Expected Visual Behavior

Fast, opaque, confident coverage. Direct controlled stroke with clean, slightly crisp edges. Canvas texture is visible but less broken than low flow. The paint film looks even, consistent, and graphic. Cleaner and less slippery than an oil equivalent.

## What To Look For

1. Opaque confident coverage
2. Clean slightly crisp edges
3. Even consistent paint film
4. Graphic acrylic character

## Failure Signs

1. No difference from oil high flow
2. Coverage is too transparent
3. Flow only changes opacity without material feel
4. Edges are blurry or uncontrolled

## Related QA / Production Scenarios

- `acrylic-blank-high-flow`

## Review Checklist

- [ ] Opaque coverage
- [ ] Clean crisp edges
- [ ] Even paint film
- [ ] Distinct from oil high flow

## Approval Criteria

- [ ] Paint is clearly acrylic (graphic, direct)
- [ ] Coverage is confident and opaque
- [ ] Edges are clean and controlled
- [ ] Visibly different from oil high flow
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/acrylic_blank_high_flow.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/acrylic_blank_high_flow/`.
- Rejected images go to `generated/rejected/acrylic_blank_high_flow/` with notes.
