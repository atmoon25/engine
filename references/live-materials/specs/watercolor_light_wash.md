# Watercolor Light Wash

## Reference ID

`watercolor_light_wash`

## Metadata

- **Family**: watercolor
- **Category**: wash
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for a light watercolor wash.

## Expected Visual Behavior

Translucent, even pigment spread on watercolor paper. Paper texture and tooth are clearly visible through the wash. Edges are soft and feathered. Light pigment concentration with subtle tonal variation. Characteristic watercolor granulation visible.

## What To Look For

1. Translucent pigment spread
2. Paper texture visible through
3. Soft feathered edges
4. Watercolor granulation

## Failure Signs

1. Too opaque like gouache
2. No paper texture visible
3. Hard digital edges
4. Pigment is blotchy or uneven without intentional bloom

## Related QA / Production Scenarios

- `watercolor-light-wash`

## Review Checklist

- [ ] Translucent wash
- [ ] Paper texture visible
- [ ] Soft edges
- [ ] Natural granulation

## Approval Criteria

- [ ] Pigment is translucent and even
- [ ] Paper texture visible through wash
- [ ] Edges are soft and feathered
- [ ] Characteristic watercolor look
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/watercolor_light_wash.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/watercolor_light_wash/`.
- Rejected images go to `generated/rejected/watercolor_light_wash/` with notes.
