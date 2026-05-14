# Oil High Load Long Stroke

## Reference ID

`oil_high_load_long_stroke`

## Metadata

- **Family**: oil
- **Category**: load
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for high-load oil paint. This proves sustained paint availability.

## Expected Visual Behavior

Long, sustained stroke with consistent paint availability from start to end. Creamy body is maintained evenly. There is minimal to no visible paint depletion. Internal paint structure remains rich and consistent. Paint looks generous and abundant.

## What To Look For

1. Consistent paint body full length
2. No visible depletion
3. Maintained creamy character
4. Rich internal structure throughout

## Failure Signs

1. Paint visibly runs out before end
2. Body visibly thins over distance
3. Looks identical to low-load version
4. No creamy feel at midpoint

## Related QA / Production Scenarios

- `oil-high-load-long-stroke`

## Review Checklist

- [ ] Consistent paint throughout
- [ ] No visible depletion
- [ ] Creamy body maintained
- [ ] Clearly different from low load

## Approval Criteria

- [ ] Paint is consistently creamy from start to end
- [ ] No visible depletion gradient
- [ ] Clearly different from low-load variant
- [ ] Long stroke has maintained body
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/oil_high_load_long_stroke.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/oil_high_load_long_stroke/`.
- Rejected images go to `generated/rejected/oil_high_load_long_stroke/` with notes.
