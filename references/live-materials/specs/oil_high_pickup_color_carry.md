# Oil High Pickup Color Carry

## Reference ID

`oil_high_pickup_color_carry`

## Metadata

- **Family**: oil
- **Category**: surface-interaction
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for oil pickup — old paint color carried forward by the brush.

## Expected Visual Behavior

A white brush starts on wet red paint and continues rightward. The red paint is picked up and carried forward, creating red streaks and contamination in the white trail. The contamination gradually decreases as the brush cleans itself over distance. The pickup creates a visible red-to-white gradient.

## What To Look For

1. Red paint carried into white stroke
2. Contamination streaks in white
3. Gradual cleaning over distance
4. Red-to-white gradient

## Failure Signs

1. New color remains pure throughout the stroke
2. Pickup only affects alpha/opacity
3. Old color is not visible in the brush trail
4. No contamination gradient over distance

## Related QA / Production Scenarios

- `oil-high-pickup`
- `oil-pickup-color-carry`

## Review Checklist

- [ ] Old color visible in new stroke
- [ ] Contamination streaks present
- [ ] Gradient over distance
- [ ] Brush cleans gradually

## Approval Criteria

- [ ] Pickup creates visible color contamination
- [ ] Streaks of old color in new stroke
- [ ] Contamination decreases over distance
- [ ] Not just alpha blending over old paint
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/oil_high_pickup_color_carry.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/oil_high_pickup_color_carry/`.
- Rejected images go to `generated/rejected/oil_high_pickup_color_carry/` with notes.
