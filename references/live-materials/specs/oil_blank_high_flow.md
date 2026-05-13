# Oil Blank High Flow

## Reference ID

`oil_blank_high_flow`

## Metadata

- **Family**: oil
- **Category**: blank-deposit
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for high-flow oil paint on blank canvas. This defines what generous oil deposit looks like.

## Expected Visual Behavior

Rich, creamy deposit of oil paint with sustained body. Internal creamy streaks and directional structure are clearly visible. Strong coverage with visible paint mass. Edges are buttery and soft, not hard. Paint sits on the canvas with visible wetness.

## What To Look For

1. Rich creamy paint body
2. Internal directional streaks
3. Soft buttery edges
4. Strong consistent coverage

## Failure Signs

1. Looks like opaque flat fill with no internal structure
2. No difference from low flow except opacity
3. Hard digital edge boundaries
4. Paint looks dry or chalky

## Related QA / Production Scenarios

- `oil-blank-high-flow`

## Review Checklist

- [ ] Creamy body present
- [ ] Internal streaks visible
- [ ] Buttery edges
- [ ] Strong coverage

## Approval Criteria

- [ ] Paint is visibly rich and creamy
- [ ] Internal streaks show directional structure
- [ ] Edges are soft and buttery
- [ ] Clearly different from low flow variant
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/oil_blank_high_flow.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/oil_blank_high_flow/`.
- Rejected images go to `generated/rejected/oil_blank_high_flow/` with notes.
