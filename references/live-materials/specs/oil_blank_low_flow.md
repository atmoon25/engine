# Oil Blank Low Flow

## Reference ID

`oil_blank_low_flow`

## Metadata

- **Family**: oil
- **Category**: blank-deposit
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for low-flow oil paint on blank canvas. This is the baseline for oil deposit behavior at minimal flow rates.

## Expected Visual Behavior

Thin, soft, translucent spread of oil paint. Canvas tooth and surface texture are clearly visible through the paint film. Subtle internal streak structure follows the stroke direction. Edges are soft and organic, not digitally crisp. Paint coverage is light and broken in places.

## What To Look For

1. Translucent paint film with canvas showing through
2. Soft organic edges
3. Internal streak structure along stroke
4. Surface tooth visible across the stroke

## Failure Signs

1. Paint is fully opaque like a marker fill
2. No canvas texture visible
3. Edges are too crisp (digital-looking) or too blurred
4. Paint forms a solid continuous film

## Related QA / Production Scenarios

- `oil-blank-low-flow`

## Review Checklist

- [ ] Translucent coverage
- [ ] Canvas tooth visible
- [ ] Soft edges
- [ ] Stroke direction streaks

## Approval Criteria

- [ ] Paint is visibly oil (creamy, soft)
- [ ] Canvas texture is clearly visible through paint
- [ ] Edges are organic, not digital
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/oil_blank_low_flow.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/oil_blank_low_flow/`.
- Rejected images go to `generated/rejected/oil_blank_low_flow/` with notes.
