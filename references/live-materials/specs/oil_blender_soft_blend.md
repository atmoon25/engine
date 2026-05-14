# Oil Blender Soft Blend

## Reference ID

`oil_blender_soft_blend`

## Metadata

- **Family**: oil
- **Category**: surface-interaction
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for an oil blender brush — moving paint without adding new color.

## Expected Visual Behavior

Two adjacent blocks of wet oil paint (red and blue) with a clean blender brush dragged across their boundary. The boundary is softened and blended. Colors merge at the contact zone creating violet transitions. Paint is physically moved and redistributed. No new color is added — the blender works with existing paint only.

## What To Look For

1. Boundary softened, not just blurred
2. Violet mixing at contact zone
3. Paint physically redistributed
4. No new color present

## Failure Signs

1. Blender adds visible new color
2. Effect is just Gaussian blur
3. No paint movement, only edge softening
4. Blender behaves identically to a paint brush

## Related QA / Production Scenarios

- `oil-blender-soft-blend`

## Review Checklist

- [ ] Boundary softened
- [ ] Colors physically merged
- [ ] No new color added
- [ ] Paint redistribution visible

## Approval Criteria

- [ ] Red-blue boundary is genuinely blended
- [ ] Physical paint movement visible
- [ ] No new pigment added by blender
- [ ] Violet mixing is organic, not gradient tool
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/oil_blender_soft_blend.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/oil_blender_soft_blend/`.
- Rejected images go to `generated/rejected/oil_blender_soft_blend/` with notes.
