# Acrylic Over Dry Thin Layer

## Reference ID

`acrylic_over_dry_thin_layer`

## Metadata

- **Family**: acrylic
- **Category**: surface-interaction
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for clean acrylic layering over dry paint.

## Expected Visual Behavior

A white brush stroke over dry red acrylic paint. Clean new layer with no physical mixing or contamination. The red does not bleed into or contaminate the white. The white covers cleanly. No smear or disturbance of the dry paint.

## What To Look For

1. Clean new paint layer
2. No color contamination
3. White remains pure
4. No disturbance of dry paint

## Failure Signs

1. Dry paint smears under new stroke
2. Dry layer contaminates brush like oil
3. New stroke cannot cover cleanly
4. Old color bleeds through unexpectedly

## Related QA / Production Scenarios

- `acrylic-over-dry-thin-layer`

## Review Checklist

- [ ] Clean layering
- [ ] No color bleeding
- [ ] New paint covers fully
- [ ] No disturbance of base

## Approval Criteria

- [ ] New white paint is pure and uncontaminated
- [ ] Dry red base is undisturbed
- [ ] Clean covering with no physical mixing
- [ ] Clearly different from oil over dry
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/acrylic_over_dry_thin_layer.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/acrylic_over_dry_thin_layer/`.
- Rejected images go to `generated/rejected/acrylic_over_dry_thin_layer/` with notes.
