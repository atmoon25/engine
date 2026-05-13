# Watercolor Heavy Wash

## Reference ID

`watercolor_heavy_wash`

## Metadata

- **Family**: watercolor
- **Category**: wash
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for a heavy, saturated watercolor wash.

## Expected Visual Behavior

Saturated, concentrated pigment. Visible pooling at edges and lower areas. Characteristic edge darkening. Paper texture partially obscured by heavy pigment. Rich deep color with granulation visible.

## What To Look For

1. Saturated pigment concentration
2. Edge pooling and darkening
3. Partially obscured paper texture
4. Rich deep watercolor color

## Failure Signs

1. Looks like opaque paint, not watercolor
2. No edge darkening or pooling
3. Even flat color like a marker
4. Paper texture completely hidden

## Related QA / Production Scenarios

- `watercolor-heavy-wash`

## Review Checklist

- [ ] Saturated pigment
- [ ] Edge pooling visible
- [ ] Edge darkening present
- [ ] Rich watercolor character

## Approval Criteria

- [ ] Pigment is heavily saturated
- [ ] Pooling and edge darkening visible
- [ ] Still looks like watercolor, not gouache
- [ ] Paper texture partially but not fully obscured
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/watercolor_heavy_wash.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/watercolor_heavy_wash/`.
- Rejected images go to `generated/rejected/watercolor_heavy_wash/` with notes.
