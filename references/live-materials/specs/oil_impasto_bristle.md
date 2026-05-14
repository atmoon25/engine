# Oil Impasto Bristle

## Reference ID

`oil_impasto_bristle`

## Metadata

- **Family**: oil
- **Category**: body-height
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for oil paint with visible bristle structure and impasto relief.

## Expected Visual Behavior

Thick oil paint with visible bristle ridges and grooves running parallel to the stroke direction. Pronounced 3D relief with highlights catching on raised ridge tops and shadows in the valleys. Paint looks buttery and dimensional. Individual bristle tracks are discernible.

## What To Look For

1. Bristle ridges running along stroke direction
2. Highlights on ridge tops
3. Shadows in valleys between tracks
4. Buttery dimensional paint body

## Failure Signs

1. Paint is flat with no visible relief
2. Ridges look like drawn lines, not 3D paint
3. High body only darkens the color
4. Bristle tracks are too uniform like a texture stamp

## Related QA / Production Scenarios

- `oil-impasto-bristle`
- `oil-high-body`

## Review Checklist

- [ ] Visible 3D relief
- [ ] Bristle ridge direction matches stroke
- [ ] Highlights and shadows present
- [ ] Organic variation in ridges

## Approval Criteria

- [ ] Paint has clear 3D dimensional relief
- [ ] Ridge direction follows the stroke
- [ ] Highlights and shadows from directional light
- [ ] Ridges look organic, not stamped
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/oil_impasto_bristle.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/oil_impasto_bristle/`.
- Rejected images go to `generated/rejected/oil_impasto_bristle/` with notes.
