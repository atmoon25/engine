# Oil Wet Thick Smear

## Reference ID

`oil_wet_thick_smear`

## Metadata

- **Family**: oil
- **Category**: surface-interaction
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for oil smear behavior — a brush dragged through wet thick existing paint.

## Expected Visual Behavior

A base layer of wet thick blue oil paint is visibly displaced by a yellow brush stroke dragged through it. The yellow stroke pushes blue paint aside, creating color ribbons and green mixing zones. Height deformation is visible where the new stroke disturbed the existing paint. The smear is directional and physical, not a blur effect.

## What To Look For

1. Blue paint displaced by yellow stroke
2. Color ribbons and mixing
3. Green tones at contact zone
4. Height deformation in existing paint

## Failure Signs

1. Existing paint does not move at all
2. New stroke simply paints on top
3. Smear looks like Gaussian blur
4. No height deformation visible

## Related QA / Production Scenarios

- `oil-over-wet-thick-smear`

## Review Checklist

- [ ] Paint displacement visible
- [ ] Color ribbons/mixing present
- [ ] Height deformation
- [ ] Directional smear, not blur

## Approval Criteria

- [ ] Base paint is clearly displaced, not overpainted
- [ ] Color mixing creates green tones at contact
- [ ] Smear follows stroke direction physically
- [ ] Height deformation is visible
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/oil_wet_thick_smear.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/oil_wet_thick_smear/`.
- Rejected images go to `generated/rejected/oil_wet_thick_smear/` with notes.
