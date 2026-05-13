# Oil High Body Height

## Reference ID

`oil_high_body_height`

## Metadata

- **Family**: oil
- **Category**: body-height
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for maximum oil body and height — extreme impasto.

## Expected Visual Behavior

Pronounced impasto ridges with strong 3D relief. Bright highlights on light-facing ridge tops. Deep shadows in valleys and troughs. Paint stands up from the canvas with obvious height. Buttery, soft paint peaks. Ridges follow stroke direction with organic natural variation. More extreme than the standard impasto bristle reference.

## What To Look For

1. Extreme 3D paint relief
2. Bright highlights on ridges
3. Deep trough shadows
4. Buttery dimensional peaks

## Failure Signs

1. No visible 3D relief
2. Highlights and shadows are fake/drawn
3. Body only increases opacity
4. Paint peaks look sharp or brittle like acrylic

## Related QA / Production Scenarios

- `oil-high-body-height`

## Review Checklist

- [ ] Extreme 3D relief
- [ ] Ridge highlights present
- [ ] Trough shadows deep
- [ ] Buttery not brittle peaks

## Approval Criteria

- [ ] Paint has dramatic 3D relief
- [ ] Lighting creates clear highlights and shadows
- [ ] Peaks are buttery and soft
- [ ] Clearly more extreme than standard impasto
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/oil_high_body_height.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/oil_high_body_height/`.
- Rejected images go to `generated/rejected/oil_high_body_height/` with notes.
